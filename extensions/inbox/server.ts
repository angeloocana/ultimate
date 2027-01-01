import { int, nullable, obj, opt, str } from '@earendil-works/pi-schema'
import { Thread } from '../conversations/api.ts'
import { queuedHeadWrites } from '../../lib/context-head.ts'
import { strEnum } from '../../lib/schema.ts'
import {
  CompactionEntry,
  defineDoc,
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type {
  ConversationId,
  EntryId,
  JsonObject,
  SubmissionId,
  Tx,
} from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import { dueStatus, isCalendarDay, localDay } from '../../lib/calendar-day.shared.ts'
import { promptImages } from '../../lib/prompt-images.ts'
import { NoticeEvent, UserInputEvent } from '../../shared/events.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Standing } from '../subagents/api.ts'
import { RunFailed } from './api.ts'
import {
  AddAction,
  DoneAction,
  FollowUpsDoc,
  FollowUpStatusAction,
  InboxDoc,
  ReopenAction,
  SubmitFollowUpAction,
  UpdateAction,
} from './refs.ts'
import type { FollowUpReceipt, Item, Priority } from './refs.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

export const DONE_LIMIT = 50
const TEXT_CHARS = 300
const KEY_CHARS = 200
export const KEY_LIMIT = 500

export const Inbox = defineDoc<{ next: number; items: Item[] }>({
  kind: InboxDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 2,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ next: 1, items: [] }),
  migrate: (value) => ({
    next: value.next as number,
    items: (value.items as JsonObject[]).map((item) => ({ kind: 'todo', ...item }) as Item),
  }),
})
const V2MigrationRecord = defineDoc<{ recorded?: true; summary?: JsonObject }>({
  kind: 'v2.migration',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})
type Told = Pick<Item, 'id' | 'text' | 'owner'> & { details?: string }
export const LastOpenListCommittedWithInput = defineDoc<{
  key?: string
  told?: Told[]
  next?: number
  head?: number
  queuedHeads?: SubmissionId[]
}>({
  kind: 'todos.seen',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})
const OldestFirstIdempotencyReceipts = defineDoc<{ keys: { key: string; item: Item }[] }>({
  kind: 'inbox.keys',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ keys: [] }),
})
export const FollowUps = defineDoc<{ items: Record<string, FollowUpReceipt> }>({
  kind: FollowUpsDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ items: {} }),
})
export const docs = [Inbox, V2MigrationRecord, OldestFirstIdempotencyReceipts, FollowUps]

const OWNERS = ['user', 'ultimate'] as const
const PRIORITIES = ['high', 'normal', 'low'] as const satisfies readonly Priority[]

const checkedText = (text: unknown): string => {
  if (typeof text !== 'string' || !text.trim()) throw new Error('text must be nonempty')
  if (text.trim().length > TEXT_CHARS)
    throw new Error(`text must be at most ${TEXT_CHARS} characters`)
  return text.trim()
}

type Plan = { approved?: Item['approved'] | null; hold?: string | null }
type UncheckedDetails = Plan & { priority?: unknown; due?: unknown; conversation?: unknown }
type Details = Plan & {
  priority?: Priority
  due?: string | null
  conversation?: ConversationId | null
}

async function checkedDetails(
  tx: Tx,
  owner: Item['owner'],
  { priority, due, conversation, approved, hold }: UncheckedDetails,
): Promise<Details> {
  if (priority !== undefined && !PRIORITIES.includes(priority as Priority))
    throw new Error(`priority must be ${PRIORITIES.join(', ')}`)
  if (due !== undefined && due !== null && !isCalendarDay(due))
    throw new Error('due must be a calendar date (YYYY-MM-DD)')
  if (
    conversation !== undefined &&
    conversation !== null &&
    !(Number.isSafeInteger(conversation) && (conversation as number) > 0)
  )
    throw new Error('conversation must be a conversation id, a positive integer such as 1234')
  if (owner !== 'ultimate' && (approved || hold != null))
    throw new Error('Record approval and holds only on @ultimate to-dos')
  if (
    approved &&
    (await tx.entry(approved.entry as EntryId))?.conversationId !== approved.conversation
  )
    throw new Error('Use the conversation and entry of the decision that approved this work')
  if (hold != null && !hold.trim())
    throw new Error('Describe what clears the hold, or use null to clear it')
  return { priority, due, conversation, approved, hold: hold?.trim() ?? hold } as Details
}

function setDetails(item: NewItem, { priority, due, conversation, approved, hold }: Details) {
  if (priority !== undefined) item.priority = priority
  if (due === null) delete item.due
  else if (due !== undefined) item.due = due
  if (conversation === null) delete item.conversation
  else if (conversation !== undefined) item.conversation = conversation
  if (approved === null) delete item.approved
  else if (approved !== undefined) item.approved = approved
  if (hold === null) delete item.hold
  else if (hold !== undefined) item.hold = hold
}

export async function add(
  tx: Tx,
  text: unknown,
  owner: unknown,
  key?: unknown,
  details: UncheckedDetails = {},
): Promise<Item> {
  if (key !== undefined && key !== null) {
    if (typeof key !== 'string' || !key || key.length > KEY_CHARS)
      throw new Error(`key must be a nonempty string of at most ${KEY_CHARS} characters`)
    const receipts = await tx.doc(OldestFirstIdempotencyReceipts, ROOT_CONVERSATION_ID)
    const known = receipts.keys.find((receipt) => receipt.key === key)
    if (known) {
      const current = (await tx.doc(Inbox, ROOT_CONVERSATION_ID)).items.find(
        (item) => item.id === known.item.id,
      )
      return copyBeyondTransaction(current ?? known.item)
    }
    const item = await add(tx, text, owner, undefined, details)
    receipts.keys.push({ key, item: copyBeyondTransaction(item) })
    receipts.keys.splice(0, receipts.keys.length - KEY_LIMIT)
    return item
  }
  const trimmed = checkedText(text)
  if (!OWNERS.includes(owner as Item['owner']))
    throw new Error("owner must be 'user' or 'ultimate'")
  const item: NewItem = { kind: 'todo', text: trimmed, owner: owner as Item['owner'] }
  setDetails(item, await checkedDetails(tx, item.owner, details))
  return append(tx, item)
}

type NewItem = Omit<Item, 'id' | 'at' | 'done'>
export async function append(tx: Tx, item: NewItem): Promise<Item> {
  const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const added: Item = { ...item, id: inbox.next++, at: Date.now() }
  inbox.items.push(added)
  return copyBeyondTransaction(added)
}

const copyBeyondTransaction = (item: Item): Item => ({
  ...item,
  ...(item.approved && { approved: { ...item.approved } }),
})

export async function notice(tx: Tx, text: string) {
  const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const shown = text.slice(0, TEXT_CHARS)
  const sameNoticeStillOpen = inbox.items.some(
    (item) => item.kind === 'notice' && item.done === undefined && item.text === shown,
  )
  if (!sameNoticeStillOpen) await append(tx, { kind: 'notice', text: shown, owner: 'user' })
}

export async function mark(tx: Tx, id: unknown) {
  const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const item = inbox.items.find((candidate) => candidate.id === id)
  if (!item) throw new Error(`No inbox item ${String(id)}`)
  item.done ??= Date.now()
  const isTodo = item.kind === 'todo'
  const olderDoneIds = new Set(
    inbox.items
      .filter(
        (candidate) =>
          candidate.id !== id &&
          candidate.done !== undefined &&
          (candidate.kind === 'todo') === isTodo,
      )
      .toSorted((a, b) => b.done! - a.done!)
      .slice(DONE_LIMIT - 1)
      .map((candidate) => candidate.id),
  )
  inbox.items = inbox.items.filter((candidate) => !olderDoneIds.has(candidate.id))
  return copyBeyondTransaction(item)
}

async function todoIn(tx: Tx, id: unknown) {
  const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const item = inbox.items.find((candidate) => candidate.id === id && candidate.kind === 'todo')
  if (!item) throw new Error(`No to-do ${String(id)}`)
  return item
}

export async function update(tx: Tx, id: unknown, text: unknown, unchecked: UncheckedDetails = {}) {
  const item = await todoIn(tx, id)
  if (item.done !== undefined)
    throw new Error(`To-do ${item.id} is already done; reopen it to change it`)
  if ([text, ...Object.values(unchecked)].every((value) => value === undefined))
    throw new Error('update needs text, priority, due, conversation, approved or hold')
  const details = await checkedDetails(tx, item.owner, unchecked)
  if (text !== undefined) {
    const next = checkedText(text)
    if (next !== item.text) delete item.approved
    item.text = next
  }
  setDetails(item, details)
  return copyBeyondTransaction(item)
}

export async function reopen(tx: Tx, id: unknown) {
  const item = await todoIn(tx, id)
  if (item.done !== undefined) delete item.approved
  delete item.done
  return copyBeyondTransaction(item)
}

const openTodos = (items: readonly Item[]) =>
  items.filter((item) => item.kind === 'todo' && item.done === undefined)

const isImportant = ({ priority, due, conversation }: Item) =>
  priority === 'high' || due !== undefined || conversation !== undefined

function detailsText({ priority, due, conversation, approved, hold }: Item, today: string) {
  const status = dueStatus(due, today)
  const parts = [
    ...(priority === undefined || priority === 'normal' ? [] : [priority]),
    ...(due === undefined ? [] : [`due ${due}${status ? ` (${status})` : ''}`]),
    ...(conversation === undefined ? [] : [`work #${conversation}`]),
    ...(approved ? [`approved #${approved.conversation}/${approved.entry}`] : []),
    ...(hold ? [`on hold: ${hold}`] : []),
  ]
  return parts.length ? ` [${parts.join(', ')}]` : ''
}

function asTold(item: Item, today: string): Told {
  const { id, text, owner } = item
  const details = detailsText(item, today)
  return { id, text, owner, ...(details ? { details } : {}) }
}

const line = (item: Told) => `- ${item.id}${item.details ?? ''}: ${item.text}`
export function listText(open: readonly Told[]) {
  const mine = open.filter((item) => item.owner === 'ultimate')
  const theirs = open.filter((item) => item.owner === 'user')
  return [
    ...(mine.length ? ['Yours:', ...mine.map(line)] : []),
    ...(theirs.length ? ["The user's:", ...theirs.map(line)] : []),
  ].join('\n')
}

function noteText(
  open: readonly Told[],
  told: readonly Told[],
  toldInThisContext: boolean,
  nextWhenTold: number | undefined,
  keptAfterCompaction: ReadonlySet<number> | undefined,
) {
  const closed = told.filter((before) => !open.some((item) => item.id === before.id))
  const done = closed.length ? [`Done: ${closed.map((item) => item.id).join(', ')}`] : []
  if (!open.length) return [...done, 'No to-dos are open.'].join('\n')
  const lineTold = new Map(told.map((item) => [item.id, line(item)]))
  const changed = open.filter((item) => lineTold.get(item.id) !== line(item))
  if (!toldInThisContext || !told.length) {
    const listed = keptAfterCompaction
      ? open.filter((item) => keptAfterCompaction.has(item.id) || changed.includes(item))
      : open
    const omitted = open.length - listed.length
    return [
      'Open to-dos (todo tool: done when finished):',
      ...(listed.length ? [listText(listed)] : []),
      ...(omitted
        ? [
            `${omitted} more open, not listed: not high priority, due or linked to a conversation. todo {action: 'list'} shows all.`,
            ...done,
          ]
        : []),
    ].join('\n')
  }
  const reopened = changed.filter(
    ({ id }) => !lineTold.has(id) && nextWhenTold !== undefined && id < nextWhenTold,
  )
  return [
    `To-dos changed (${open.length} open; those not listed here are as before):`,
    ...(changed.length ? [listText(changed)] : []),
    ...(reopened.length ? [`Reopened: ${reopened.map((item) => item.id).join(', ')}`] : []),
    ...done,
  ].join('\n')
}

export async function noteFor(tx: Tx, conversationId: ConversationId, now: number) {
  const { items, next } = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const today = localDay(now)
  const openItems = openTodos(items)
  const open = openItems.map((item) => asTold(item, today))
  const key = listText(open)
  const seen = await tx.doc(LastOpenListCommittedWithInput, conversationId)
  const seenKey = seen.key ?? ''
  if (!key && !seenKey) return undefined
  const marker = await tx.latestHeadMarker(conversationId)
  const head = marker?.id ?? 0
  const queuedWrites = (await queuedHeadWrites(tx, conversationId)).filter(
    ({ head: start }) => typeof start !== 'number' || start >= (marker?.head ?? 0),
  )
  const queuedHeads = queuedWrites.map((write) => write.id)
  const startsAfterCompaction = queuedWrites.length
    ? queuedWrites.every((write) => write.kind === CompactionEntry.kind)
    : marker?.kind === CompactionEntry.kind
  const placedWithLastNote = await Promise.all(
    (seen.queuedHeads ?? []).map(async (id) => (await tx.submission(id))?.entry),
  )
  const told = seen.told ?? []
  const toldInThisContext =
    !queuedHeads.length &&
    (seen.head === head || placedWithLastNote.some((entry) => entry === head)) &&
    listText(told) === seenKey
  if (toldInThisContext && seenKey === key) return undefined
  const keptAfterCompaction = startsAfterCompaction
    ? new Set(openItems.filter(isImportant).map((item) => item.id))
    : undefined
  const content = noteText(open, told, toldInThisContext, seen.next, keptAfterCompaction)
  Object.assign(seen, {
    key,
    told: open,
    next,
    head,
    queuedHeads,
  })
  return {
    entries: [
      {
        kind: 'todos.note',
        data: { open: open.length },
        model: [{ role: 'user' as const, content, timestamp: now }],
      },
    ],
  }
}

const field = (args: unknown, name: string) =>
  args && typeof args === 'object' ? (args as Record<string, unknown>)[name] : undefined

const detailsIn = (args: unknown): UncheckedDetails => ({
  priority: field(args, 'priority'),
  due: field(args, 'due'),
  conversation: field(args, 'conversation'),
})

export const pollActions = [FollowUpStatusAction.name]
export const actions = {
  add: implementAction(AddAction, (args, { host }) =>
    host
      .harness()
      .commit(
        (tx) =>
          add(tx, field(args, 'text'), field(args, 'owner'), field(args, 'key'), detailsIn(args)),
        context,
      ),
  ),
  update: implementAction(UpdateAction, (args, { host }) =>
    host
      .harness()
      .commit((tx) => update(tx, field(args, 'id'), field(args, 'text'), detailsIn(args)), context),
  ),
  done: implementAction(DoneAction, (args, { host }) =>
    host.harness().commit((tx) => mark(tx, field(args, 'id')), context),
  ),
  reopen: implementAction(ReopenAction, (args, { host }) =>
    host.harness().commit((tx) => reopen(tx, field(args, 'id')), context),
  ),
  submitFollowUp: implementAction(
    SubmitFollowUpAction,
    async (args, { host, conversationId, device, writer }) => {
      const item = field(args, 'item')
      const text = field(args, 'text')
      if (typeof item !== 'string' || item.length > 120 || !/^[\w-]+:[\w.-]+$/.test(item))
        throw new Error('item must be an inbox item key such as todo:12')
      if (typeof text !== 'string') throw new Error('Expected text')
      const images = promptImages(field(args, 'images'))
      if (!text.trim() && !images.length) throw new Error('Expected text or images')
      const content = images.length
        ? [...(text.trim() ? [{ type: 'text' as const, text }] : []), ...images]
        : text
      const harness = host.harness()
      const to = conversationId && (await harness.conversation(conversationId, context))
      if (!to) throw new Error('The receiving conversation is no longer available')
      const receipt = await harness.commit(async (tx) => {
        const followUps = await tx.doc(FollowUps, ROOT_CONVERSATION_ID)
        const submissionId = await to.admit(tx, {
          type: 'input',
          content,
          whenBusy: 'followUp',
          ...(writer ? { entry: { kind: 'pi.user', data: writer } } : {}),
        })
        const admitted = { to: to.id, submissionId, at: Date.now() }
        followUps.items[item] = admitted
        await host.emit(tx, UserInputEvent, {
          conversation: to.id,
          kind: 'follow-up',
          submission: submissionId,
          length: text.length,
          ...device,
        })
        return { ...admitted }
      }, context)
      harness.resume()
      return receipt
    },
  ),
  followUpStatus: implementAction(FollowUpStatusAction, async (args, { host, conversationId }) => {
    const id = field(args, 'submissionId')
    if (!Number.isSafeInteger(id)) throw new Error('Expected a submission id')
    const submission = await host
      .harness()
      .commit((tx) => tx.submission(id as SubmissionId), context)
    if (submission?.type !== 'input' || submission.conversationId !== conversationId)
      throw new Error('Unknown follow-up in this conversation')
    return {
      status:
        submission.status === 'done'
          ? 'replied'
          : submission.status === 'unanswered'
            ? 'no-reply'
            : 'pending',
    } as const
  }),
}

const callerIsUltimate = async (tx: Tx, id: ConversationId) =>
  (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate ===
  ((await tx.doc(Thread, id)).root ?? id)

export default function inboxExtension(host: ExtensionHost) {
  host.react('notices', [NoticeEvent], (tx, { data }) => notice(tx, data.message), {
    from: 'now',
  })
  host.react(
    'failures',
    [RunFailed],
    async (tx, { data }) =>
      void (await append(tx, {
        kind: 'failure',
        text: data.text.slice(0, TEXT_CHARS),
        owner: data.owner,
        conversation: data.conversation,
      })),
  )
  return defineExtension({
    name: 'inbox',
    hooks: [
      hook(GenerationTask, {
        // Pi upstream: @earendil-works/pi-durable@1.11.0 — patched transactional beforeInput hook.
        beforeInput: async function cachePreservingInputNote(_input, { tx, conversationId }) {
          return (await callerIsUltimate(tx, conversationId))
            ? noteFor(tx, conversationId, Date.now())
            : undefined
        },
      }),
    ],
    tools: [
      defineTool({
        name: 'todo',
        deferred: true,
        description: `The project's to-dos on the inbox, owned by you ('ultimate') or the user ('user'): add {text, owner, priority?, due?, conversation?}, update {id, text?, priority?, due?, conversation?} for an open one, done {id}, reopen {id}, list. text is one line of at most ${TEXT_CHARS} characters; keep detail elsewhere. conversation is the branch that carries the work: the Work overview reads only this link, never #ids in the text. On your own to-dos, set approved {conversation, entry} to the existing decision authorizing that outcome, hold to what clears a wait. null clears due, conversation, approved or hold. Changing text or reopening clears approval unless restated. Keep open loops here, not in codemode store; the user sees, edits and ticks them on the Inbox beside their open questions, so never add a to-do for a question. Other projects read the inbox with ultimate.doc('todos', 1, {project}) and ask you to add through message {to: 'project:<name>'}.`,
        parameters: obj({
          action: strEnum(['add', 'done', 'list', 'reopen', 'update']),
          text: opt(str({ maxLength: TEXT_CHARS })),
          owner: opt(strEnum(['user', 'ultimate'])),
          id: opt(int({ minimum: 1 })),
          priority: opt(strEnum(PRIORITIES)),
          due: opt(nullable(str({ description: 'Local calendar date (YYYY-MM-DD)' }))),
          conversation: opt(nullable(int({ minimum: 1 }))),
          approved: opt(
            nullable(obj({ conversation: int({ minimum: 1 }), entry: int({ minimum: 1 }) })),
          ),
          hold: opt(nullable(str({ maxLength: TEXT_CHARS }))),
        }),
        execute: async function executeOnceWithoutReplay(args, api, ctx) {
          const text = await api.commit(async (tx) => {
            if (!(await callerIsUltimate(tx, api.conversationId)))
              throw new Error(
                'Only @ultimate keeps the to-dos; ask @ultimate to add one (message, reply: false).',
              )
            const today = localDay(Date.now())
            const details = { ...detailsIn(args), approved: args.approved, hold: args.hold }
            if (args.action === 'add') {
              const todo = await add(tx, args.text, args.owner, undefined, details)
              return `Added ${todo.id} for ${todo.owner}${detailsText(todo, today)}: ${todo.text}`
            }
            if (args.action === 'done') {
              const todo = await mark(tx, args.id)
              return `Done ${todo.id}: ${todo.text}`
            }
            if (args.action === 'update') {
              const todo = await update(tx, args.id, args.text, details)
              return `Updated ${todo.id}${detailsText(todo, today)}: ${todo.text}`
            }
            if (args.action === 'reopen') {
              const todo = await reopen(tx, args.id)
              return `Reopened ${todo.id}${detailsText(todo, today)}: ${todo.text}`
            }
            return (
              listText(
                openTodos((await tx.doc(Inbox, ROOT_CONVERSATION_ID)).items).map((item) =>
                  asTold(item, today),
                ),
              ) || 'No open to-dos.'
            )
          }, ctx)
          return { output: [{ type: 'text', text }] }
        },
      }),
    ],
  })
}
