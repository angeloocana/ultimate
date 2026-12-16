import { randomUUID } from 'node:crypto'
import {
  AgentDoc,
  defineDoc,
  defineSignal,
  ROOT_CONVERSATION_ID as ROOT,
} from '@earendil-works/pi-durable'
import type {
  ConversationId,
  Cursor,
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
  probe?: { task: TaskId; requested?: true }
  drain?: { next: number; pending: TaskId[] }
}

type Scopes = Record<string, Cooldown>

export const Cooldowns = defineDoc<{ cooldowns: Scopes }>({
  kind: CooldownDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ cooldowns: {} }),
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

function applicable(scopes: Scopes, model: ModelRef) {
  const wide = providerScope(model.provider)
  const family = model.provider === 'claude-code' ? claudeFamily(model.modelId) : undefined
  return (family ? [wide, familyScope(model.provider, family)] : [wide]).flatMap((scope) =>
    scopes[scope] ? [scopes[scope]] : [],
  )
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
  return {
    ...(until === undefined ? {} : { until }),
    signals: [Wake.key(`${scope.scope}\n${randomUUID()}`)],
  }
}

async function probeIsLive(tx: Tx, limit: Cooldown, now: number, next?: TaskId) {
  const probe = limit.probe
  if (!probe) return false
  if ((limit.probeUntil ?? 0) > now) return true
  if (probe.requested || probe.task === next) return false
  const task = await tx.task(probe.task)
  return task?.state.status === 'running' && !task.abortRequested
}

function releaseProbe(limit: Cooldown) {
  delete limit.probe
  delete limit.probeUntil
}

function reserveProbe(limit: Cooldown, task: TaskId, now: number, requested?: true) {
  limit.probeUntil = now + probeLeaseMs
  limit.probe = { task, ...(requested ? { requested } : {}) }
}

function dropFromDrains(scopes: Scopes, request: ModelRequest, keep: Cooldown[]) {
  for (const scope of Object.values(scopes)) {
    const queue = scope.drain
    if (!queue?.pending.includes(request.taskId) || keep.some((kept) => kept.scope === scope.scope))
      continue
    queue.pending = queue.pending.filter((id) => id !== request.taskId)
  }
}

async function admit(tx: Tx, request: ModelRequest): Promise<GateSleep | undefined> {
  const scopes = (await tx.doc(Cooldowns, ROOT)).cooldowns
  const matching = applicable(scopes, request.model)
  const now = request.now
  let blocked: { limit: Cooldown; until?: number } | undefined
  for (const limit of matching) {
    if (limit.drain) continue
    const testing = await probeIsLive(tx, limit, now, request.taskId)
    if (testing && limit.probe?.requested && limit.probe.task === request.taskId) continue
    if (!testing) releaseProbe(limit)
    const until = testing ? now + 5_000 + (request.taskId % 2_000) : limit.retryAt
    if (
      (until === undefined || now < until) &&
      (!blocked || (blocked.until !== undefined && (until ?? Infinity) > blocked.until))
    )
      blocked = { limit, ...(until === undefined ? {} : { until }) }
  }
  if (blocked) {
    dropFromDrains(scopes, request, [])
    return park(tx, request, blocked.limit, blocked.until)
  }

  dropFromDrains(scopes, request, matching)
  for (const limit of matching) {
    if (!limit.drain) continue
    if (limit.drain.pending.length && !limit.drain.pending.includes(request.taskId)) {
      const records = await Promise.all(limit.drain.pending.map((id) => tx.task(id)))
      limit.drain.pending = records.flatMap((task) =>
        task && !task.abortRequested && task.state.status !== 'terminal' ? [task.id] : [],
      )
    }
    if (limit.drain.next > now) return park(tx, request, limit, limit.drain.next)
  }
  for (const limit of matching) {
    if (!limit.drain) reserveProbe(limit, request.taskId, now)
    else if (!limit.drain.pending.length) delete scopes[limit.scope]
    else {
      limit.drain.pending = limit.drain.pending.filter((id) => id !== request.taskId)
      limit.drain.next = now + slotMs
    }
  }
  return undefined
}

export function modelCooldowns(
  host: Pick<ExtensionHost, 'want'>,
  pauseState: (tx: Tx) => Promise<PauseDocState>,
): ModelRequestPolicy {
  return {
    wakeOnModelChange: wakeModelChange,
    cooling: modelCooling,
    admit,
    async respond(tx, request, message) {
      const scopes = (await tx.doc(Cooldowns, ROOT)).cooldowns
      const tested = applicable(scopes, request.model).filter(
        (limit) => limit.probe?.task === request.taskId && !limit.probe.requested,
      )
      const now = request.now
      if (message.stopReason !== 'error' || !rateLimited(message.errorMessage ?? '')) {
        if (!tested.length) return
        if (['stop', 'toolUse', 'length'].includes(message.stopReason)) {
          const waiting = await waits(tx, { provider: request.model.provider })
          const waitingModels = await Promise.all(
            waiting.map(async (wait) => ({
              ...wait,
              model: (await tx.doc(AgentDoc, wait.conversationId)).model,
            })),
          )
          for (const limit of tested) {
            releaseProbe(limit)
            const pending = waitingModels.flatMap(({ model, task }) =>
              model && applicable(scopes, model).some((scope) => scope.scope === limit.scope)
                ? [task]
                : [],
            )
            if (!pending.length) delete scopes[limit.scope]
            else {
              limit.recovering = true
              limit.drain = { pending, next: now + slotMs }
              delete limit.retryAt
              delete limit.window
            }
          }
          await wake(tx, waiting)
        } else {
          for (const limit of tested) {
            releaseProbe(limit)
            if (limit.retryAt !== undefined) {
              limit.until = now + 60_000
              limit.retryAt = limit.until
            }
          }
        }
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
      let changed = tested.length > 0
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
        changed = true
      }
      if (!changed) return
      const waiting = await waits(tx, { provider: request.model.provider })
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

type Wait = { task: TaskId; conversationId: ConversationId; key: string; background: boolean }

async function waits(
  tx: Tx,
  filter: { conversationId?: ConversationId; scope?: string; provider?: string } = {},
): Promise<Wait[]> {
  const result: Wait[] = []
  const prefix = filter.provider === undefined ? undefined : providerScope(filter.provider)
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanTasks(
      { status: 'sleeping', abortRequested: false, conversationId: filter.conversationId },
      100,
      cursor,
    )
    for (const task of page.items) {
      if (task.state.status !== 'sleeping') continue
      for (const signal of task.state.signals ?? []) {
        if (signal.signal !== cooldownSignal) continue
        const scope = cooldownScope(signal.key)
        if (filter.scope !== undefined && filter.scope !== scope) continue
        if (prefix !== undefined && scope !== prefix && !scope.startsWith(`${prefix}/`)) continue
        result.push({
          task: task.id,
          conversationId: task.conversationId,
          key: signal.key,
          background: task.background,
        })
      }
    }
    cursor = page.next
  } while (cursor)
  return result
}

async function wake(tx: Tx, waiting: Wait[]) {
  await Promise.all(waiting.map(async ({ task, key }) => tx.signal(task, Wake, key, true)))
}

export async function wakeModelChange(tx: Tx, conversationId: ConversationId) {
  await wake(tx, await waits(tx, { conversationId }))
}

export async function retryLimit(tx: Tx, scope: string, episode: string, now: number) {
  const scopes = (await tx.doc(Cooldowns, ROOT)).cooldowns
  const selected = Object.hasOwn(scopes, scope) ? scopes[scope] : undefined
  if (!selected || selected.episode !== episode || selected.drain)
    throw new Error('That rate limit changed. Open the active card to try again.')
  const next = (await waits(tx, { scope })).find((waiting) => !waiting.background)
  const model = next && (await tx.doc(AgentDoc, next.conversationId)).model
  const matching = model ? applicable(scopes, model).filter((limit) => !limit.drain) : []
  for (const limit of matching)
    if (await probeIsLive(tx, limit, now))
      throw new Error('A request is already testing this limit. Wait for its result.')
  if (
    !next ||
    !matching.some((matched) => matched.scope === scope) ||
    (await tx.signal(next.task, Wake, next.key, true)) !== 'delivered'
  )
    throw new Error(
      'No request is waiting on this limit. Open the conversation to check its status.',
    )
  for (const limit of matching) reserveProbe(limit, next.task, now, true)
}

export async function setRetryMinutes(tx: Tx, minutes: number | undefined) {
  const scopes = (await tx.doc(Cooldowns, ROOT)).cooldowns
  if (!Object.keys(scopes).length) return
  const waiting = await waits(tx)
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
  for (const limit of applicable((await tx.doc(Cooldowns, ROOT)).cooldowns, model)) {
    if (!limit.drain || limit.drain.next > now) return true
    const pending = await Promise.all(limit.drain.pending.map((id) => tx.task(id)))
    if (pending.some((task) => task && !task.abortRequested && task.state.status !== 'terminal'))
      return true
  }
  return false
}
