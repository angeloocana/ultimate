import { parseConversationId } from '../../lib/ids.shared.ts'
import type { ConversationId, Cursor, SubmissionId } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import {
  defineDoc,
  defineExtension,
  LiveDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { settled } from '../../lib/errors.shared.ts'
import { isObject } from '../../lib/object.shared.ts'
import { LimitsApi } from '../limits/api.ts'
import { SummaryAdmission } from '../conversations/api.ts'
import { PauseApi } from './api.ts'
import { formatDuration } from '../../lib/format.shared.ts'
import { autoPlayMinutes } from './autoplay.shared.ts'
import {
  AutoPlayAction,
  PauseAction,
  PauseDoc,
  PlayAction,
  RetryLimitAction,
  StateAction,
} from './refs.ts'
import type { PauseDocState, PauseNote, PauseState, RunningTask } from './refs.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { hold, release } from '../../lib/harness-hold.ts'
import {
  Cooldowns,
  migrateCooldown,
  modelCooling,
  modelCooldowns,
  retryLimit,
  setRetryMinutes,
} from './cooldown.ts'

const HOLDER = 'pause'

const State = defineDoc<PauseDocState>({
  kind: PauseDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ paused: false }),
})
export const docs = [State, Cooldowns] as const

type Host = Pick<
  ExtensionHost,
  'harness' | 'resource' | 'onOpen' | 'implement' | 'want' | 'conversations'
>
const sharedPauseFlag = (host: Pick<ExtensionHost, 'resource'>) =>
  host.resource('pause.flag', () => ({ paused: false }))

const read = async (host: Host) =>
  (await host.harness().snapshot(State, ROOT_CONVERSATION_ID, context)) ?? { paused: false }

function serializePause<T>(
  host: Pick<ExtensionHost, 'resource'>,
  work: () => Promise<T>,
): Promise<T> {
  const queue = host.resource('pause.queue', () => ({
    chain: Promise.resolve() as Promise<unknown>,
  }))
  const next = queue.chain.then(work)
  queue.chain = settled(next)
  return next
}

const HELD_WAIT_PHASES: Record<string, string[]> = {
  'ultimate.subagent-reporter': ['deliver'],
  'ultimate.automation-run': ['deliver'],
  'board.delivery': ['deliver'],
  'lineage.notify': ['wait'],
}
export const passive = (record: { kind: string; state: unknown }) => {
  const phase = (record.state as { checkpoint?: { phase?: string } }).checkpoint?.phase
  return !!phase && (HELD_WAIT_PHASES[record.kind] ?? []).includes(phase)
}

async function activeTasks(host: Host): Promise<RunningTask[]> {
  const harness = host.harness()
  const { tasks } = await harness.inspect(context)
  const titles = new Map(host.conversations().map((c) => [c.id, c.label ?? c.title]))
  const tools = new Map<number, Map<number, string>>()
  const toolName = async (conversationId: ConversationId, task: number) => {
    if (!tools.has(conversationId)) {
      const live = await harness.snapshot(LiveDoc, conversationId, context)
      const slots = [...(live?.tools ?? []), ...(live?.nestedTools ?? [])]
      tools.set(
        conversationId,
        new Map(
          slots.flatMap((slot) => (slot.taskId === undefined ? [] : [[slot.taskId, slot.name]])),
        ),
      )
    }
    return tools.get(conversationId)!.get(task)
  }
  const result: RunningTask[] = []
  for (const { record, state: inspected } of tasks) {
    if (inspected.kind !== 'running' || (record.background && passive(record))) continue
    const what =
      record.kind === 'pi.generation'
        ? 'model response'
        : record.kind === 'pi.tool'
          ? ((await toolName(record.conversationId, record.id)) ?? 'tool call')
          : record.kind
    const title = titles.get(record.conversationId)
    result.push({
      task: record.id,
      conversationId: record.conversationId,
      ...(title ? { title } : {}),
      what,
      ...(record.startedAt === undefined ? {} : { startedAt: record.startedAt }),
    })
  }
  return result
}

async function state(host: Host): Promise<PauseState> {
  const doc = await read(host)
  const autoPlay = autoPlayMinutes(doc)
  return {
    paused: doc.paused,
    ...(doc.since === undefined ? {} : { since: doc.since }),
    ...(autoPlay === undefined ? {} : { autoPlay }),
    running: await activeTasks(host),
  }
}

async function pause(host: Host) {
  const harness = host.harness()
  hold(host, HOLDER)
  sharedPauseFlag(host).paused = true
  try {
    await harness.commit(async (tx) => {
      const doc = await tx.doc(State, ROOT_CONVERSATION_ID)
      if (doc.paused) return
      const runs: NonNullable<PauseDocState['runs']> = {}
      for (const status of ['pending', 'running', 'waiting', 'sleeping'] as const) {
        let cursor: Cursor | undefined
        do {
          const page = await tx.scanTasks({ kind: 'pi.generation', status }, 100, cursor)
          for (const task of page.items) {
            const run = (await tx.doc(LiveDoc, task.conversationId)).run
            if (run?.taskId === task.id)
              runs[task.conversationId] = { task: task.id, input: run.inputs[0] }
          }
          cursor = page.next
        } while (cursor)
      }
      Object.assign(doc, { paused: true, since: Date.now(), runs })
    }, context)
  } catch (error) {
    if (!(await read(host)).paused) {
      sharedPauseFlag(host).paused = false
      release(host, HOLDER)
    }
    throw error
  }
  return state(host)
}

async function recordedRunOutcome(
  host: Host,
  id: ConversationId,
  recorded: { task: number; input?: number },
) {
  const harness = host.harness()
  const run = (await harness.snapshot(LiveDoc, id, context))?.run
  if (
    run &&
    (run.taskId === recorded.task ||
      (recorded.input !== undefined && run.inputs[0] === recorded.input))
  )
    return 'continued'
  if (recorded.input === undefined) return undefined
  const recordedInputOutcome = await (
    await harness.submission(recorded.input as SubmissionId, context)
  )?.status(context)
  return recordedInputOutcome?.status === 'done' ? 'finished' : undefined
}

async function noteRunsThenRelease(host: Host) {
  const harness = host.harness()
  const doc = await read(host)
  if (doc.paused && doc.since !== undefined) {
    const until = Date.now()
    const span = formatDuration(until - doc.since)
    for (const [key, recorded] of Object.entries(doc.runs ?? {})) {
      const id = parseConversationId(Number(key))
      const how = await recordedRunOutcome(host, id, recorded)
      if (!how) continue
      const note: PauseNote = {
        since: doc.since,
        until,
        ...(how === 'finished' && { finished: true }),
      }
      const content =
        how === 'finished'
          ? `Paused for ${span} after this run's last answer.`
          : `Paused for ${span}; the run continued after Play.`
      const conversation = await harness.conversation(id, context)
      const noteOncePerPause = `pause.note:${note.since}`
      await conversation?.submit(
        {
          type: 'write',
          requestId: noteOncePerPause,
          entry: {
            kind: 'pause.note',
            data: note,
            model: [{ role: 'user', content, timestamp: note.until }],
          },
        },
        context,
      )
    }
  }
  await harness.commit(async (tx) => {
    const current = await tx.doc(State, ROOT_CONVERSATION_ID)
    current.paused = false
    delete current.since
    delete current.runs
  }, context)
  sharedPauseFlag(host).paused = false
  release(host, HOLDER)
  return state(host)
}

export default function pauseExtension(host: Host) {
  host.implement(PauseApi, {
    paused: () => sharedPauseFlag(host).paused,
    cooling: (model, now) => host.harness().commit((tx) => modelCooling(tx, model, now), context),
  })
  host.implement(SummaryAdmission, { cooling: modelCooling })
  host.want(LimitsApi)
  host.onOpen(() =>
    serializePause(host, async () => {
      const doc = await host.harness().commit(async (tx) => {
        const saved = await tx.doc(State, ROOT_CONVERSATION_ID)
        if (saved.limit) {
          await migrateCooldown(tx, saved)
          if (saved.paused && !saved.manual) {
            saved.paused = false
            delete saved.since
            delete saved.runs
          }
          delete saved.limit
          delete saved.nextPlay
          delete saved.backoff
        }
        delete saved.manual
        return { paused: saved.paused }
      }, context)
      sharedPauseFlag(host).paused = doc.paused
      if (doc.paused) hold(host, HOLDER)
      else release(host, HOLDER)
    }),
  )
  return defineExtension({
    name: 'pause',
    modelRequestPolicy: modelCooldowns(host, (tx) => tx.doc(State, ROOT_CONVERSATION_ID)),
  })
}

async function setAutoPlay(host: Host, minutes: unknown) {
  if (
    minutes !== null &&
    (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440)
  )
    throw new Error('minutes must be a whole number from 1 to 1440, or null to turn it off')
  await host.harness().commit(async (tx) => {
    const doc = await tx.doc(State, ROOT_CONVERSATION_ID)
    doc.autoPlay = minutes ?? false
    await setRetryMinutes(tx, minutes ?? undefined)
  }, context)
  return state(host)
}

export const actions = {
  state: implementAction(StateAction, (_args, { host }) => state(host)),
  pause: implementAction(PauseAction, (_args, { host }) => serializePause(host, () => pause(host))),
  play: implementAction(PlayAction, (_args, { host }) =>
    serializePause(host, () => noteRunsThenRelease(host)),
  ),
  autoPlay: implementAction(AutoPlayAction, (args, { host }) =>
    serializePause(host, () => setAutoPlay(host, (args as { minutes?: unknown } | null)?.minutes)),
  ),
  retryLimit: implementAction(RetryLimitAction, (args, { host }) => {
    if (!isObject(args) || typeof args.scope !== 'string' || typeof args.episode !== 'string')
      throw new Error('Open the rate-limit card to retry its waiting work.')
    const { scope, episode } = args
    return serializePause(host, async () => {
      await host.harness().commit(async (tx) => {
        if ((await tx.doc(State, ROOT_CONVERSATION_ID)).paused)
          throw new Error('Ultimate is paused. Press Play before retrying a rate limit.')
        await retryLimit(tx, scope, episode, Date.now())
      }, context)
      return state(host)
    })
  }),
}
export const userActions = ['pause', 'play', 'autoPlay', 'retryLimit']
