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
import { LimitsApi } from '../limits/api.ts'
import { SummaryAdmission } from '../conversations/api.ts'
import { ModelChange } from '../models/api.ts'
import { PauseApi } from './api.ts'
import { formatDuration } from '../../lib/format.shared.ts'
import { autoPlayMinutes } from './autoplay.shared.ts'
import { AutoPlayAction, PauseAction, PauseDoc, PlayAction, StateAction } from './refs.ts'
import type { PauseDocState, PauseNote, PauseState } from './refs.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { activeTasks } from '../../lib/active-tasks.ts'
import {
  Cooldowns,
  migrateCooldown,
  modelCooling,
  modelCooldowns,
  setRetryMinutes,
  wakeModelChange,
} from './cooldown.ts'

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
  'harness' | 'hold' | 'release' | 'resource' | 'onOpen' | 'implement' | 'want' | 'conversations'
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

async function state(host: Host): Promise<PauseState> {
  const doc = await read(host)
  const autoPlay = autoPlayMinutes(doc)
  return {
    paused: doc.paused,
    ...(doc.since === undefined ? {} : { since: doc.since }),
    ...(autoPlay === undefined ? {} : { autoPlay }),
    running: await activeTasks(host.harness(), host.conversations()),
  }
}

async function pause(host: Host) {
  const harness = host.harness()
  host.hold('pause')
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
      host.release('pause')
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
  host.release('pause')
  return state(host)
}

export default function pauseExtension(host: Host) {
  host.implement(PauseApi, {
    paused: () => sharedPauseFlag(host).paused,
    cooling: (model, now) => host.harness().commit((tx) => modelCooling(tx, model, now), context),
  })
  host.implement(SummaryAdmission, { cooling: modelCooling })
  host.implement(ModelChange, { changed: wakeModelChange })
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
      if (doc.paused) host.hold('pause')
      else host.release('pause')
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
}
