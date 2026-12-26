import { randomUUID } from 'node:crypto'
import { defineDoc, defineSignal, ROOT_CONVERSATION_ID as ROOT } from '@earendil-works/pi-durable'
import type {
  ConversationId,
  GateSleep,
  ModelRef,
  ModelRequest,
  ModelRequestPolicy,
  TaskId,
  Tx,
} from '@earendil-works/pi-durable'
import { lit } from '@earendil-works/pi-schema'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { rateLimited } from '../../lib/rate-limit.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { LimitsApi } from '../limits/api.ts'
import type { Reading } from '../limits/api.ts'
import { Standing } from '../subagents/api.ts'
import { autoPlayMinutes, defaultAutoPlayMinutes } from './autoplay.shared.ts'
import { cooldownScope, cooldownSignal } from './cooldown.shared.ts'
import { CooldownDoc } from './refs.ts'
import type { CooldownNotice, ModelCooldown, PauseDocState, RateLimit } from './refs.ts'

const probeLeaseMs = 120_000
const slotMs = 1_000
const maxBackoffMinutes = 240

type Cooldown = ModelCooldown & {
  step: number
  failedAt: number
  until: number
  probe?: TaskId
  drain?: { next: number }
}

type Scopes = Record<string, Cooldown>

type Waiter = { task: TaskId; conversationId: ConversationId; scopes: string[]; key: string }
type Waiters = Record<string, Waiter>

export const Cooldowns = defineDoc<{ cooldowns: Scopes; waiters: Waiters }>({
  kind: CooldownDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ cooldowns: {}, waiters: {} }),
})

const ParentWaitNoted = defineDoc<{ notified?: true }>({
  kind: 'pause.parent-wait-noted',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'task',
  initial: () => ({}),
})

const Wake = defineSignal({ name: cooldownSignal, version: 1, schema: lit(true) })
const providerScope = (provider: string) => `provider:${encodeURIComponent(provider)}`
const claudeFamily = (modelId: string) =>
  /(?:^|-)(opus|sonnet|fable|haiku)(?:-|$)/.exec(modelId)?.[1]
const familyScope = (provider: string, family: string) => `${providerScope(provider)}/${family}`

function modelScopes(model: ModelRef) {
  const wide = providerScope(model.provider)
  const family = model.provider === 'claude-code' ? claudeFamily(model.modelId) : undefined
  return family ? [wide, familyScope(model.provider, family)] : [wide]
}

function applicable(scopes: Scopes, model: ModelRef) {
  return modelScopes(model).flatMap((scope) => (scopes[scope] ? [scopes[scope]] : []))
}

function resetWindows(reading: Reading | undefined, model: ModelRef, now: number) {
  const windows = new Map<string, { until: number; window: string }>()
  if (reading && reading.at <= now && now - reading.at <= 5 * 60_000)
    for (const window of reading.windows) {
      const family =
        model.provider === 'claude-code'
          ? /^seven_day_(opus|sonnet|fable|haiku)$/.exec(window.name)?.[1]
          : undefined
      if (family && family !== claudeFamily(model.modelId)) continue
      if (
        window.resetsAt === undefined ||
        window.resetsAt <= now ||
        !(window.limited || window.used >= 99)
      )
        continue
      const scope = family ? familyScope(model.provider, family) : providerScope(model.provider)
      const until = window.resetsAt + 60_000
      if (until > (windows.get(scope)?.until ?? 0))
        windows.set(scope, { until, window: window.name })
    }
  return windows
}

function backoff(now: number, minutes: number, step: number) {
  return now + Math.min(Math.max(minutes, maxBackoffMinutes), minutes * 2 ** step) * 60_000
}

function cooldown(
  limit: RateLimit,
  scope: string,
  step: number,
  retry: { until: number; window?: string },
  enabled: boolean,
  before?: Cooldown,
): Cooldown {
  return {
    ...(before ? notice(before) : limit),
    scope,
    episode: before?.episode ?? randomUUID(),
    step,
    failedAt: limit.at,
    until: retry.until,
    ...(enabled ? { retryAt: retry.until } : {}),
    ...(retry.window ? { window: retry.window } : {}),
  }
}

function notice({
  scope,
  episode,
  provider,
  model,
  error,
  at,
  conversationId,
}: CooldownNotice): CooldownNotice {
  return { scope, episode, provider, model, error, at, conversationId }
}

async function park(
  tx: Tx,
  waiters: Waiters,
  request: ModelRequest,
  scope: Cooldown,
  until?: number,
): Promise<GateSleep> {
  const noted = await tx.doc(ParentWaitNoted, request.taskId)
  if (!noted.notified) {
    const child = request.conversationId
    const parent = (await tx.conversation(child))?.owner?.conversationId
    noted.notified = true
    if (parent !== undefined)
      await tx.appendEntry(parent, {
        kind: 'pause.cooldown-child',
        data: { child, provider: scope.provider, model: request.model.modelId },
      })
  }
  const key = `${scope.scope}\n${randomUUID()}`
  waiters[request.taskId] = {
    task: request.taskId,
    conversationId: request.conversationId,
    scopes: modelScopes(request.model),
    key,
  }
  return { ...(until === undefined ? {} : { until }), signals: [Wake.key(key)] }
}

type StoredTask = Awaited<ReturnType<Tx['task']>>

function stillLive(task: StoredTask): task is NonNullable<StoredTask> {
  return (
    !!task &&
    !task.abortRequested &&
    task.state.status !== 'terminal' &&
    task.state.status !== 'completing'
  )
}

async function probeIsLive(tx: Tx, limit: Cooldown, now: number, next: TaskId) {
  if (limit.probe === undefined) return false
  const task = await tx.task(limit.probe)
  return (
    stillLive(task) &&
    ((limit.probeUntil ?? 0) > now || (task.id !== next && task.state.status === 'running'))
  )
}

function releaseProbe(limit: Cooldown) {
  delete limit.probe
  delete limit.probeUntil
}

async function liveWaiters(tx: Tx, waiters: Waiters) {
  const records = await Promise.all(
    Object.values(waiters).map(async (waiter) => ({ waiter, task: await tx.task(waiter.task) })),
  )
  return records.flatMap(({ waiter, task }) => {
    if (!stillLive(task)) {
      delete waiters[waiter.task]
      return []
    }
    const sleeping =
      task.state.status === 'sleeping' &&
      !!task.state.signals?.some(
        ({ signal, key }) => signal === cooldownSignal && key === waiter.key,
      )
    return [{ ...waiter, sleeping }]
  })
}

type LiveWaiter = Awaited<ReturnType<typeof liveWaiters>>[number]

async function wake(tx: Tx, waiting: LiveWaiter[]) {
  await Promise.all(
    waiting
      .filter(({ sleeping }) => sleeping)
      .map(({ task, key }) => tx.signal(task, Wake, key, true)),
  )
}

async function hasReadyWaiter(tx: Tx, scopes: Scopes, waiting: Waiter[], now: number) {
  nextWaiter: for (const waiter of waiting) {
    for (const scope of waiter.scopes) {
      const limit = scopes[scope]
      if (!limit || limit.drain) continue
      if (
        limit.retryAt === undefined ||
        limit.retryAt > now ||
        (await probeIsLive(tx, limit, now, waiter.task))
      )
        continue nextWaiter
    }
    return true
  }
  return false
}

type Block = { limit: Cooldown; until: number | undefined }

function longestBlock(current: Block | undefined, limit: Cooldown, now: number, until?: number) {
  return (until === undefined || now < until) &&
    (!current || (until ?? Infinity) > (current.until ?? Infinity))
    ? { limit, until }
    : current
}

async function admit(tx: Tx, request: ModelRequest): Promise<GateSleep | undefined> {
  const { cooldowns: scopes, waiters } = await tx.doc(Cooldowns, ROOT)
  const matching = applicable(scopes, request.model)
  const now = request.now
  let blocked: Block | undefined
  for (const limit of matching) {
    if (limit.drain) continue
    const testing = await probeIsLive(tx, limit, now, request.taskId)
    if (!testing) releaseProbe(limit)
    blocked = longestBlock(
      blocked,
      limit,
      now,
      testing ? now + 5_000 + (request.taskId % 2_000) : limit.retryAt,
    )
  }
  const drains = matching.filter(({ drain }) => drain !== undefined)
  const waiting = blocked || drains.length ? await liveWaiters(tx, waiters) : []
  const advance: NonNullable<Cooldown['drain']>[] = []
  const finished: string[] = []
  for (const limit of drains) {
    const drain = limit.drain!
    const pending = waiting.filter((waiter) => waiter.scopes.includes(limit.scope))
    if (!pending.length) delete scopes[limit.scope]
    else if (await hasReadyWaiter(tx, scopes, pending, now)) {
      blocked = longestBlock(blocked, limit, now, drain.next)
      if (pending.some(({ task }) => task !== request.taskId)) advance.push(drain)
      else finished.push(limit.scope)
    }
  }
  if (blocked) return park(tx, waiters, request, blocked.limit, blocked.until)

  for (const drain of advance) drain.next = now + slotMs
  for (const scope of finished) delete scopes[scope]
  delete waiters[request.taskId]
  for (const limit of matching) {
    if (limit.drain) continue
    limit.probeUntil = now + probeLeaseMs
    limit.probe = request.taskId
  }
  return undefined
}

export function modelCooldowns(
  host: Pick<ExtensionHost, 'want'>,
  pauseState: (tx: Tx) => Promise<PauseDocState>,
): ModelRequestPolicy {
  return {
    wakeOnModelChange: wakeModelChange,
    admit,
    async respond(tx, request, message) {
      const { cooldowns: scopes, waiters } = await tx.doc(Cooldowns, ROOT)
      const tested = applicable(scopes, request.model).filter(
        (limit) => limit.probe === request.taskId,
      )
      const now = request.now
      if (message.stopReason !== 'error' || !rateLimited(message.errorMessage ?? '')) {
        if (!tested.length) return
        const accepted = ['stop', 'toolUse', 'length'].includes(message.stopReason)
        const waiting = await liveWaiters(tx, waiters)
        const released = new Set<string>()
        for (const limit of tested) {
          releaseProbe(limit)
          if (accepted) {
            if (waiting.some((waiter) => waiter.scopes.includes(limit.scope))) {
              limit.recovering = true
              limit.drain = { next: now + slotMs }
              delete limit.retryAt
              delete limit.window
            } else delete scopes[limit.scope]
          }
          if (accepted || (limit.retryAt !== undefined && limit.retryAt <= now))
            released.add(limit.scope)
        }
        await wake(
          tx,
          waiting.filter(({ key }) => released.has(cooldownScope(key))),
        )
        return
      }

      const usage = host.want(LimitsApi)
      const reading =
        usage?.fromResponse(message, now) ?? (await usage?.reading(request.model.provider, tx))
      const windows = resetWindows(reading, request.model, now)
      const minutes = autoPlayMinutes(await pauseState(tx))
      const candidates = windows.size
        ? [...windows.keys()]
        : [providerScope(request.model.provider)]
      const announcements: CooldownNotice[] = []
      const changed = new Set(tested.map(({ scope }) => scope))
      for (const limit of tested) releaseProbe(limit)
      for (const scope of candidates) {
        const previous = scopes[scope]
        if (previous && !previous.drain && !tested.some((limit) => limit.scope === scope)) continue
        const before = previous?.drain ? undefined : previous
        const step = before ? Math.min(before.step + 1, 8) : 0
        const next = cooldown(
          {
            provider: request.model.provider,
            model: request.model.modelId,
            error: message.errorMessage!,
            at: now,
            conversationId: request.conversationId,
          },
          scope,
          step,
          windows.get(scope) ?? { until: backoff(now, minutes ?? defaultAutoPlayMinutes, step) },
          minutes !== undefined,
          before,
        )
        scopes[scope] = next
        if (!before) announcements.push(notice(next))
        changed.add(scope)
      }
      if (!changed.size) return
      const waiting = (await liveWaiters(tx, waiters)).filter((waiter) =>
        waiter.scopes.some((scope) => changed.has(scope)),
      )
      const ultimate = announcements.length
        ? ((await tx.doc(Standing, ROOT)).ultimate ?? request.conversationId)
        : undefined
      await wake(tx, waiting)
      if (ultimate !== undefined)
        for (const data of announcements)
          await tx.appendEntry(ultimate, { kind: 'pause.cooldown', data })
    },
  }
}

export async function wakeModelChange(tx: Tx, conversationId: ConversationId) {
  const { waiters } = await tx.doc(Cooldowns, ROOT)
  const waiting = (await liveWaiters(tx, waiters)).filter(
    (waiter) => waiter.conversationId === conversationId,
  )
  for (const { task } of waiting) delete waiters[task]
  await wake(tx, waiting)
}

export async function setRetryMinutes(tx: Tx, minutes: number | undefined) {
  const { cooldowns: scopes, waiters } = await tx.doc(Cooldowns, ROOT)
  const waiting = await liveWaiters(tx, waiters)
  for (const limit of Object.values(scopes)) {
    if (limit.drain) continue
    if (minutes === undefined) delete limit.retryAt
    else {
      if (!limit.window) limit.until = backoff(limit.failedAt, minutes, limit.step)
      limit.retryAt = limit.until
    }
  }
  await wake(tx, waiting)
}

export async function migrateCooldown(tx: Tx, pause: PauseDocState) {
  if (!pause.limit) return
  const scopes = (await tx.doc(Cooldowns, ROOT)).cooldowns
  const scope = providerScope(pause.limit.provider)
  if (Object.hasOwn(scopes, scope)) return
  const minutes = autoPlayMinutes(pause)
  const step = pause.backoff?.[pause.limit.provider] ?? 0
  const next = pause.nextPlay
  const limit = cooldown(
    pause.limit,
    scope,
    step,
    {
      until:
        next?.at ?? backoff(pause.since ?? pause.limit.at, minutes ?? defaultAutoPlayMinutes, step),
      window: next?.window,
    },
    minutes !== undefined,
  )
  scopes[scope] = limit
  const ultimate = (await tx.doc(Standing, ROOT)).ultimate ?? limit.conversationId
  await tx.appendEntry(ultimate, { kind: 'pause.cooldown', data: notice(limit) })
}

export async function modelCooling(tx: Tx, model: ModelRef, now: number) {
  const { cooldowns: scopes, waiters } = await tx.doc(Cooldowns, ROOT)
  const matching = applicable(scopes, model)
  if (matching.some((limit) => !limit.drain)) return true
  if (!matching.length) return false
  const waiting = await liveWaiters(tx, waiters)
  let cooling = false
  for (const limit of matching) {
    const pending = waiting.filter((waiter) => waiter.scopes.includes(limit.scope))
    if (!pending.length) delete scopes[limit.scope]
    else if (await hasReadyWaiter(tx, scopes, pending, now)) cooling = true
  }
  return cooling
}
