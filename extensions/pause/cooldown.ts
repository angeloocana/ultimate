import { randomUUID } from 'node:crypto'
import { defineDoc, defineSignal, ROOT_CONVERSATION_ID as ROOT } from '@earendil-works/pi-durable'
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
import type { ModelCooldown, PauseDocState, RateLimit } from './refs.ts'

const probeLeaseMs = 120_000
const drainWindowMs = 20_000
const slotMs = 1_000
const maxBackoffMinutes = 240

type Cooldown = ModelCooldown & {
  step: number
  failedAt: number
  until: number
  probe?: { task: TaskId; until: number; requested?: true }
  drain?: { until: number; next: number }
}

export const Cooldowns = defineDoc<{ cooldowns: Record<string, Cooldown> }>({
  kind: CooldownDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ cooldowns: {} }),
})

export const ParentWaitNoted = defineDoc<{ notified?: true }>({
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

function matching(scope: string, model: ModelRef) {
  if (scope === providerScope(model.provider)) return true
  const family = model.provider === 'claude-code' ? claudeFamily(model.modelId) : undefined
  return family !== undefined && scope === familyScope(model.provider, family)
}

function current(scopes: Record<string, Cooldown>, model: ModelRef) {
  const wide = scopes[providerScope(model.provider)]
  if (wide && !wide.drain) return wide
  return (
    Object.values(scopes).find((scope) => scope !== wide && matching(scope.scope, model)) ?? wide
  )
}

function resetFor(reading: Reading | undefined, model: ModelRef, now: number) {
  if (!reading || reading.at > now || now - reading.at > 5 * 60_000) return undefined
  const applicable = reading.windows.flatMap((window) => {
    const family =
      model.provider === 'claude-code'
        ? /^seven_day_(opus|sonnet|fable|haiku)$/.exec(window.name)?.[1]
        : undefined
    if (family && family !== claudeFamily(model.modelId)) return []
    if (
      window.resetsAt === undefined ||
      window.resetsAt <= now ||
      !(window.limited || window.used >= 99)
    )
      return []
    return [{ at: window.resetsAt, name: window.name, family }]
  })
  const latest = applicable.toSorted((a, b) => b.at - a.at)[0]
  if (!latest) return undefined
  const family = applicable.every((window) => window.family === latest.family)
    ? latest.family
    : undefined
  return {
    scope: family ? familyScope(model.provider, family) : providerScope(model.provider),
    window: latest.name,
    until: latest.at + 60_000,
  }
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
    ...(before
      ? {
          provider: before.provider,
          model: before.model,
          error: before.error,
          at: before.at,
          conversationId: before.conversationId,
        }
      : limit),
    scope,
    episode: before?.episode ?? randomUUID(),
    step,
    failedAt: limit.at,
    until: retry.until,
    ...(enabled ? { retryAt: retry.until } : {}),
    ...(retry.window ? { window: retry.window } : {}),
  }
}

async function announce(tx: Tx, limit: Cooldown) {
  const ultimate = (await tx.doc(Standing, ROOT)).ultimate ?? limit.conversationId
  const { scope, episode, provider, model, error, at, conversationId } = limit
  await tx.appendEntry(ultimate, {
    kind: 'pause.cooldown',
    data: { scope, episode, provider, model, error, at, conversationId },
  })
}

async function park(tx: Tx, request: ModelRequest, scope: Cooldown, until?: number) {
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

export function modelCooldowns(
  host: Pick<ExtensionHost, 'want'>,
  pauseState: (tx: Tx) => Promise<PauseDocState>,
): ModelRequestPolicy {
  return {
    wakeOnModelChange: wakeModelChange,
    cooling: modelCooling,
    async admit(tx, request): Promise<GateSleep | undefined> {
      const scopes = (await tx.doc(Cooldowns, ROOT)).cooldowns
      let scope = current(scopes, request.model)
      const now = request.now
      while (scope?.drain && now >= scope.drain.until) {
        delete scopes[scope.scope]
        scope = current(scopes, request.model)
      }
      if (!scope) return undefined
      if (scope.drain) {
        if (now < scope.drain.next) return park(tx, request, scope, scope.drain.next)
        scope.drain.next = now + slotMs
        return undefined
      }
      const probe = scope.probe
      if (probe && (await probeIsLive(tx, probe, now, request.taskId))) {
        if (!(probe.requested && probe.task === request.taskId))
          return park(tx, request, scope, now + 5_000 + (request.taskId % 2_000))
      } else {
        if (probe) {
          delete scope.probeUntil
          delete scope.probe
        }
        if (scope.retryAt === undefined || now < scope.retryAt)
          return park(tx, request, scope, scope.retryAt)
      }
      scope.probeUntil = now + probeLeaseMs
      scope.probe = { task: request.taskId, until: scope.probeUntil }
      return undefined
    },
    async respond(tx, request, message) {
      const scopes = (await tx.doc(Cooldowns, ROOT)).cooldowns
      const existing = current(scopes, request.model)
      const probed = existing?.probe?.task === request.taskId && !existing.probe.requested
      const now = request.now
      if (message.stopReason !== 'error' || !rateLimited(message.errorMessage ?? '')) {
        if (!existing || !probed) return
        delete existing.probe
        delete existing.probeUntil
        if (['stop', 'toolUse', 'length'].includes(message.stopReason)) {
          const waiting = await waits(tx, undefined, existing.scope)
          existing.drain = {
            until: now + Math.max(drainWindowMs, slotMs * (waiting.length + 1)),
            next: now + slotMs,
          }
          existing.retryAt = now
          delete existing.window
          await wake(tx, waiting)
        } else if (existing.retryAt !== undefined) {
          existing.until = now + 60_000
          existing.retryAt = existing.until
        }
        return
      }
      if (existing && !probed && !existing.drain) return
      const usage = host.want(LimitsApi)
      const reading =
        usage?.fromResponse(message, now) ?? (await usage?.reading(request.model.provider, tx))
      const reset = resetFor(reading, request.model, now)
      const scope = existing?.scope ?? reset?.scope ?? providerScope(request.model.provider)
      const before = existing && !existing.drain ? existing : undefined
      const minutes = autoPlayMinutes(await pauseState(tx))
      const step = before ? Math.min(before.step + 1, 8) : 0
      const limit = cooldown(
        {
          provider: request.model.provider,
          model: request.model.modelId,
          error: message.errorMessage!,
          at: now,
          conversationId: request.conversationId,
        },
        scope,
        step,
        reset ?? { until: backoff(now, minutes ?? defaultAutoPlayMinutes, step) },
        minutes !== undefined,
        before,
      )
      scopes[scope] = limit
      if (!before) await announce(tx, limit)
    },
  }
}

type Wait = { task: TaskId; key: string; background: boolean }

async function waits(tx: Tx, conversationId?: ConversationId, scope?: string): Promise<Wait[]> {
  const result: Wait[] = []
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanTasks(
      { status: 'sleeping', abortRequested: false, conversationId },
      100,
      cursor,
    )
    for (const task of page.items) {
      if (task.state.status !== 'sleeping') continue
      for (const signal of task.state.signals ?? []) {
        if (signal.signal !== cooldownSignal) continue
        const waitingOn = cooldownScope(signal.key)
        if (scope === undefined || scope === waitingOn)
          result.push({ task: task.id, key: signal.key, background: task.background })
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
  await wake(tx, await waits(tx, conversationId))
}

async function probeIsLive(
  tx: Tx,
  probe: NonNullable<Cooldown['probe']>,
  now: number,
  next?: TaskId,
) {
  if (probe.until > now) return true
  if (probe.requested || probe.task === next) return false
  const task = await tx.task(probe.task)
  return task?.state.status === 'running' && !task.abortRequested
}

export async function retryLimit(tx: Tx, scope: string, episode: string, now: number) {
  const scopes = (await tx.doc(Cooldowns, ROOT)).cooldowns
  const limit = Object.hasOwn(scopes, scope) ? scopes[scope] : undefined
  if (!limit || limit.episode !== episode || limit.drain)
    throw new Error('That rate limit changed. Open the active card to try again.')
  if (limit.probe && (await probeIsLive(tx, limit.probe, now)))
    throw new Error('A request is already testing this limit. Wait for its result.')
  const next = (await waits(tx, undefined, scope)).find((waiting) => !waiting.background)
  if (!next || (await tx.signal(next.task, Wake, next.key, true)) !== 'delivered')
    throw new Error(
      'No request is waiting on this limit. Open the conversation to check its status.',
    )
  limit.probeUntil = now + probeLeaseMs
  limit.probe = { task: next.task, until: limit.probeUntil, requested: true }
}

export async function setRetryMinutes(tx: Tx, minutes: number | undefined) {
  const scopes = (await tx.doc(Cooldowns, ROOT)).cooldowns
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
  if (!Object.hasOwn(scopes, scope)) {
    const minutes = autoPlayMinutes(pause)
    const step = pause.backoff?.[pause.limit.provider] ?? 0
    const next = pause.nextPlay
    const limit = cooldown(
      pause.limit,
      scope,
      step,
      {
        until:
          next?.at ??
          backoff(pause.since ?? pause.limit.at, minutes ?? defaultAutoPlayMinutes, step),
        window: next?.window,
      },
      minutes !== undefined,
    )
    scopes[scope] = limit
    await announce(tx, limit)
  }
}

export async function modelCooling(tx: Tx, model: ModelRef, now: number) {
  const scope = current((await tx.doc(Cooldowns, ROOT)).cooldowns, model)
  return !!scope && (!scope.drain || scope.drain.until > now)
}
