import { int, nullable, obj, opt, str } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import {
  defineDoc,
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  InboxDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, EntryId, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction, unwrap } from '../../lib/actions.ts'
import { isPositiveSafeInteger } from '../../lib/ids.shared.ts'
import { dueStatus, isCalendarDay, localDay } from '../../lib/calendar-day.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Standing } from '../subagents/api.ts'
import { TodosApi } from './api.ts'
import { AddAction, DoneAction, ReopenAction, TodosDoc, UpdateAction } from './refs.ts'
import type { AddTodoArgs, Todo, TodoPriority, UpdateTodoArgs } from './refs.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

export const DONE_LIMIT = 50
const TEXT_CHARS = 300
const KEY_LIMIT = 500
const KEY_CHARS = 200

export const Todos = defineDoc<{ next: number; items: Todo[] }>({
  kind: TodosDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ next: 1, items: [] }),
})
type OpenItems = Record<string, { owner: Todo['owner']; details: string }>
type OpenSnapshot = { head: EntryId | null; next: number; open: OpenItems }

const LastOpenListCommittedWithInput = defineDoc<{ snapshot?: OpenSnapshot; key?: string }>({
  kind: 'todos.seen',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})
const OldestFirstIdempotencyReceipts = defineDoc<{ keys: { key: string; todo: Todo }[] }>({
  kind: 'todos.keys',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ keys: [] }),
})
export const docs = [Todos, OldestFirstIdempotencyReceipts]

const OWNERS = ['user', 'ultimate'] as const
const PRIORITIES = ['high', 'normal', 'low'] as const satisfies readonly TodoPriority[]

type Untrusted<Args> = { [K in keyof Args]?: unknown }

function validText(value: unknown) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) throw new Error('text must be nonempty')
  if (text.length > TEXT_CHARS) throw new Error(`text must be at most ${TEXT_CHARS} characters`)
  return text
}

function validPriority(value: unknown) {
  if (value === undefined) return undefined
  const priority = PRIORITIES.find((candidate) => candidate === value)
  if (!priority) throw new Error(`priority must be ${PRIORITIES.join(', ')}`)
  return priority
}

function validConversation(value: unknown) {
  if (value === undefined) return undefined
  if (!isPositiveSafeInteger(value))
    throw new Error('conversation must be a conversation id, a positive integer such as 1234')
  return value
}

function validDue(value: unknown) {
  if (value === undefined) return undefined
  if (!isCalendarDay(value)) throw new Error('due must be a calendar date (YYYY-MM-DD)')
  return value
}

export async function add(tx: Tx, input: Untrusted<AddTodoArgs>): Promise<Todo> {
  const { key } = input
  if (key != null && (typeof key !== 'string' || !key || key.length > KEY_CHARS))
    throw new Error(`key must be a nonempty string of at most ${KEY_CHARS} characters`)
  const receipts =
    typeof key === 'string'
      ? await tx.doc(OldestFirstIdempotencyReceipts, ROOT_CONVERSATION_ID)
      : undefined
  const known = receipts?.keys.find((record) => record.key === key)
  if (known) {
    const current = (await tx.doc(Todos, ROOT_CONVERSATION_ID)).items.find(
      (item) => item.id === known.todo.id,
    )
    return copyTodoBeyondTransaction(current ?? known.todo)
  }
  const text = validText(input.text)
  const owner = OWNERS.find((candidate) => candidate === input.owner)
  if (!owner) throw new Error("owner must be 'user' or 'ultimate'")
  const priority = validPriority(input.priority)
  const due = validDue(input.due)
  const conversation = validConversation(input.conversation)
  const todo = await append(tx, { text, owner, priority, due, conversation })
  if (receipts && typeof key === 'string') {
    receipts.keys.push({ key, todo: copyTodoBeyondTransaction(todo) })
    receipts.keys.splice(0, receipts.keys.length - KEY_LIMIT)
  }
  return todo
}

type CarriedTodo = Pick<Todo, 'text' | 'owner' | 'priority' | 'due' | 'conversation'> & {
  at?: number
}

async function append(tx: Tx, item: CarriedTodo): Promise<Todo> {
  const todos = await tx.doc(Todos, ROOT_CONVERSATION_ID)
  const todo: Todo = {
    id: todos.next++,
    text: item.text,
    owner: item.owner,
    at: item.at ?? Date.now(),
    ...(item.priority === undefined ? {} : { priority: item.priority }),
    ...(item.due === undefined ? {} : { due: item.due }),
    ...(item.conversation === undefined ? {} : { conversation: item.conversation }),
  }
  todos.items.push(todo)
  return copyTodoBeyondTransaction(todo)
}

const copyTodoBeyondTransaction = (todo: Todo): Todo => ({ ...todo })

export async function update(tx: Tx, input: Untrusted<UpdateTodoArgs>) {
  const todo = (await tx.doc(Todos, ROOT_CONVERSATION_ID)).items.find(
    (item) => item.id === input.id,
  )
  if (!todo) throw new Error(`No to-do ${String(input.id)}`)
  if (todo.done !== undefined) throw new Error(`To-do ${todo.id} is already done`)
  const text = input.text === undefined ? undefined : validText(input.text)
  const priority = validPriority(input.priority)
  const due = input.due === null ? undefined : validDue(input.due)
  const conversation =
    input.conversation === null ? undefined : validConversation(input.conversation)
  if (text !== undefined) todo.text = text
  if (priority !== undefined) todo.priority = priority
  if (due !== undefined) todo.due = due
  else if (input.due === null) delete todo.due
  if (conversation !== undefined) todo.conversation = conversation
  else if (input.conversation === null) delete todo.conversation
  return copyTodoBeyondTransaction(todo)
}

export async function mark(tx: Tx, id: unknown, done: boolean) {
  const todos = await tx.doc(Todos, ROOT_CONVERSATION_ID)
  const todo = todos.items.find((item) => item.id === id)
  if (!todo) throw new Error(`No to-do ${String(id)}`)
  if (done) {
    todo.done ??= Date.now()
    const otherCompleted = todos.items.filter((item) => item.id !== id && item.done !== undefined)
    const olderCompletedTodoIds = new Set(
      otherCompleted
        .toSorted((a, b) => b.done! - a.done!)
        .slice(DONE_LIMIT - 1)
        .map((item) => item.id),
    )
    todos.items = todos.items.filter((item) => !olderCompletedTodoIds.has(item.id))
  } else delete todo.done
  return copyTodoBeyondTransaction(todo)
}

function metadata(todo: Todo, today: string) {
  const fields = []
  if (todo.priority !== undefined) fields.push(`priority: ${todo.priority}`)
  if (todo.due !== undefined) {
    const status = dueStatus(todo.due, today)
    fields.push(`due: ${todo.due}${status ? ` (${status})` : ''}`)
  }
  if (todo.conversation !== undefined) fields.push(`work: #${todo.conversation}`)
  return fields.length ? ` [${fields.join(', ')}]` : ''
}

const details = (todo: Todo, today: string) => `${metadata(todo, today)}: ${todo.text}`
const EMPTY_LIST = 'No to-dos are open.'

function listText(items: readonly Todo[], today: string) {
  const open = items.filter((item) => item.done === undefined)
  if (!open.length) return undefined
  const mine = open.filter((item) => item.owner === 'ultimate')
  const theirs = open.filter((item) => item.owner === 'user')
  const line = (todo: Todo) => `- ${todo.id}${details(todo, today)}`
  return [
    ...(mine.length ? ['Yours:', ...mine.map(line)] : []),
    ...(theirs.length ? ["The user's:", ...theirs.map(line)] : []),
  ].join('\n')
}

function changesText(previous: OpenSnapshot, open: OpenItems) {
  const lines = []
  for (const [id, item] of Object.entries(open)) {
    const before = previous.open[id]
    if (before?.owner === item.owner && before.details === item.details) continue
    const change = before ? 'Updated' : Number(id) < previous.next ? 'Reopened' : 'Added'
    lines.push(`- ${change} ${id} for ${item.owner}${item.details}`)
  }
  for (const id of Object.keys(previous.open)) {
    if (!(id in open)) lines.push(`- Closed ${id}`)
  }
  if (!lines.length) return undefined
  if (!Object.keys(open).length) lines.push(EMPTY_LIST)
  return `To-do changes:\n${lines.join('\n')}`
}

async function baselineBeforeFirstInputAfterHead(
  tx: Tx,
  conversationId: ConversationId,
  head: EntryId,
) {
  let cursor: Parameters<Tx['scanEntries']>[2]
  do {
    const page = await tx.scanEntries(
      { conversationId, minEntryId: head, order: 'ascending' },
      100,
      cursor,
    )
    for (const entry of page.items) {
      if (entry.input === true) return false
      if (entry.kind === 'todos.note' && (entry.data as { baseline?: boolean })?.baseline)
        return true
    }
    cursor = page.next
  } while (cursor !== undefined)
  return false
}

export async function noteFor(tx: Tx, conversationId: ConversationId, now: number) {
  const { items, next } = await tx.doc(Todos, ROOT_CONVERSATION_ID)
  const today = localDay(now)
  const open = Object.fromEntries(
    items
      .filter((item) => item.done === undefined)
      .map((item) => [item.id, { owner: item.owner, details: details(item, today) }] as const),
  )
  const seen = await tx.doc(LastOpenListCommittedWithInput, conversationId)
  const previous = seen.snapshot
  const marker = await tx.latestHeadMarker(conversationId)
  const head = marker?.id ?? null
  const pendingHead = (await tx.doc(InboxDoc, conversationId)).items.some(
    (item) =>
      item.mode === 'write' &&
      (item.entry.head === 'self' ||
        (typeof item.entry.head === 'number' &&
          (marker === undefined || item.entry.head >= marker.head))),
  )
  const inContext =
    previous &&
    !pendingHead &&
    (previous.head === head ||
      (head !== null && (await baselineBeforeFirstInputAfterHead(tx, conversationId, head))))
  let content: string
  if (inContext) {
    const changes = changesText(previous, open)
    if (!changes) {
      previous.head = head
      previous.next = next
      return undefined
    }
    content = changes
  } else {
    const text = listText(items, today)
    if (!text && !previous && seen.key === undefined && !pendingHead) return undefined
    content = text ? `Open to-dos (todo tool: done when finished):\n${text}` : EMPTY_LIST
  }
  seen.snapshot = { head, next, open }
  delete seen.key
  return {
    entries: [
      {
        kind: 'todos.note',
        data: { open: Object.keys(open).length, baseline: !inContext },
        model: [{ role: 'user' as const, content, timestamp: now }],
      },
    ],
  }
}

export const userActions = ['add', 'update', 'done', 'reopen']
export const actions = {
  add: implementAction(AddAction, (args, { host }) =>
    host.harness().commit((tx) => add(tx, unwrap(args)), context),
  ),
  update: implementAction(UpdateAction, (args, { host }) =>
    host.harness().commit((tx) => update(tx, unwrap(args)), context),
  ),
  done: implementAction(DoneAction, (args, { host }) =>
    host.harness().commit((tx) => mark(tx, unwrap(args).id, true), context),
  ),
  reopen: implementAction(ReopenAction, (args, { host }) =>
    host.harness().commit((tx) => mark(tx, unwrap(args).id, false), context),
  ),
}

const callerIsUltimate = (tx: Tx, id: ConversationId) =>
  tx.doc(Standing, ROOT_CONVERSATION_ID).then((doc) => doc.ultimate === id)

export default function todosExtension(host: ExtensionHost) {
  host.implement(TodosApi, {
    add: (input) => host.harness().commit((tx) => add(tx, input), context),
    listOpen: async (tx) =>
      (await tx.doc(Todos, ROOT_CONVERSATION_ID)).items
        .filter((item) => item.done === undefined)
        .map(({ text, owner, priority, due, at }) => ({ text, owner, priority, due, at })),
    addCarried: append,
  })
  return defineExtension({
    name: 'todos',
    hooks: [
      hook(GenerationTask, {
        // Pi upstream: @earendil-works/pi-durable@1.9.0 — patched transactional beforeInput hook.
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
        description: `The project's to-dos, owned by you ('ultimate') or the user ('user'): add {text, owner, priority?, due?, conversation?}, done {id}, update {id, text?, priority?, due?, conversation?} for an open one, list. text is one line of at most ${TEXT_CHARS} characters; keep detail elsewhere. Use priority 'high', 'normal' or 'low' and a local calendar due date (YYYY-MM-DD). Set conversation to the branch id that carries the work (null clears it): the Work overview reads only this link, never #ids in the text. The user manages to-dos in the Inbox; never add one for a question, which already appears there. Keep open loops here, not in codemode store. Other projects read this list with ultimate.doc('todos', 1, {project}) and ask you to add through tools.tell.`,
        parameters: obj({
          action: strEnum(['add', 'done', 'list', 'update']),
          text: opt(str({ maxLength: TEXT_CHARS })),
          owner: opt(strEnum(OWNERS)),
          priority: opt(strEnum(PRIORITIES)),
          due: opt(str({ description: 'Local calendar date (YYYY-MM-DD)' })),
          id: opt(int({ minimum: 1 })),
          conversation: opt(nullable(int({ minimum: 1 }))),
        }),
        execute: async function executeOnceWithoutReplay(args, api, ctx) {
          const result = await api.commit(async (tx) => {
            if (!(await callerIsUltimate(tx, api.conversationId)))
              throw new Error(
                'Only @ultimate keeps the to-dos; ask @ultimate to add one (message, reply: false).',
              )
            const today = localDay(Date.now())
            if (args.action === 'add') {
              const { text, owner, priority, due, conversation } = args
              const todo = await add(tx, {
                text,
                owner,
                priority,
                due,
                conversation: conversation ?? undefined,
              })
              return `Added ${todo.id} for ${todo.owner}${metadata(todo, today)}: ${todo.text}`
            }
            if (args.action === 'done') {
              const todo = await mark(tx, args.id, true)
              return `Done ${todo.id}: ${todo.text}`
            }
            if (args.action === 'update') {
              const { id, text, priority, due, conversation } = args
              const todo = await update(tx, { id, text, priority, due, conversation })
              return `Updated ${todo.id}${metadata(todo, today)}: ${todo.text}`
            }
            return (
              listText((await tx.doc(Todos, ROOT_CONVERSATION_ID)).items, today) ??
              'No open to-dos.'
            )
          }, ctx)
          return { output: [{ type: 'text', text: result }] }
        },
      }),
    ],
  })
}
