import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import type { AssistantMessage, Model, Api } from '@earendil-works/pi-ai'
import {
  configure,
  createRegistry,
  defineExtension,
  defineTask,
  defineTool,
  Harness,
  MemoryStorage,
  ROOT_CONVERSATION_ID as ROOT,
} from '@earendil-works/pi-durable'
import type { ConversationId, ModelRef, Storage } from '@earendil-works/pi-durable'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { obj } from '@earendil-works/pi-schema'
import { afterEach, expect, it, vi } from 'vitest'
import { apis, createTestExtensionHost, openers, temp, until } from '../../../test/helpers.ts'
import type { ActionContext } from '../../../server/actions.ts'
import limitsExtension from '../../limits/server.ts'
import { PauseApi } from '../api.ts'
import { Cooldowns, wakeModelChange } from '../cooldown.ts'
import { cooldownSignal } from '../cooldown.shared.ts'
import pauseExtension, { actions } from '../server.ts'

const t0 = 1_800_000_000_000
const baseDelay = 30 * 60_000
const limit =
  "Incomplete Claude Code upstream response (status 429, capture incomplete, upstream said: This request would exceed your account's rate limit. Please try again later.)"
const limited = () => fauxAssistantMessage('', { stopReason: 'error', errorMessage: limit })
const opens: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of opens.splice(0)) await close()
  vi.restoreAllMocks()
})

const work = defineTask<{ result: string; at?: number }, { phase: 'run' }, string>({
  name: 'cooldown-test.work',
  version: 1,
  initial: () => ({ phase: 'run' }),
  phases: {
    run: (task, runtime, ctx) =>
      task.input.at !== undefined && task.input.at > runtime.now()
        ? runtime.sleepUntil(task.input.at, task.state.checkpoint, ctx)
        : runtime.commit(
            () => ({
              status: 'terminal',
              outcome: { status: 'completed', result: task.input.result },
            }),
            ctx,
          ),
  },
  abort: (_task, runtime, ctx) =>
    runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
})

function fixture(aProvider = 'fixture-a', maxRetries = 3) {
  const a = fauxProvider({
    provider: aProvider,
    api: 'fixture-a-api',
    models: [{ id: 'claude-opus' }, { id: 'claude-sonnet' }],
  })
  const b = fauxProvider({ provider: 'fixture-b', api: 'fixture-b-api' })
  const models = createModels()
  models.setProvider(a.provider)
  models.setProvider(b.provider)
  const registry = createRegistry()
  const services = apis()
  const lifecycle = openers()
  let harness: Harness
  let now = t0
  const host = createTestExtensionHost({
    ...services,
    harness: () => harness,
    resource: (() => {
      const map = new Map<string, unknown>()
      return (key: string, create: () => unknown) => {
        if (!map.has(key)) map.set(key, create())
        return map.get(key)
      }
    })(),
    onOpen: lifecycle.onOpen,
    conversations: () => [],
    modelRuntime: { getProviderAuthStatus: () => ({ configured: false }) },
  })
  registry.install(limitsExtension(host))
  registry.install(pauseExtension(host))
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  registry.install(
    defineExtension({
      name: 'cooldown-test',
      tasks: [work],
      tools: [
        defineTool({
          name: 'work',
          description: 'A tool independent of the model provider',
          parameters: obj({}),
          execute: async () => {
            started.resolve()
            await finish.promise
            return { output: [{ type: 'text', text: 'tool finished' }] }
          },
        }),
      ],
    }),
  )
  const model = (value: Model<Api>): ModelRef => ({
    provider: value.provider,
    modelId: value.id,
  })
  const modelA = model(a.getModel())
  const modelB = model(b.getModel())
  const close = async () => {
    await lifecycle.close()
    await harness.close(context)
  }
  return {
    a,
    b,
    modelA,
    modelB,
    modelSonnet: model(a.getModel('claude-sonnet')!),
    started,
    finish,
    async open(
      storage: Storage = new MemoryStorage(),
      beforeOpen?: (h: Harness) => Promise<unknown>,
    ) {
      harness = await Harness.open(
        storage,
        {
          models,
          registry,
          now: () => now,
          setTimer: () => () => {},
          settings: { retry: { baseDelayMs: 1, maxRetries } },
        },
        context,
      )
      opens.push(close)
      await harness.root(context, { agent: { model: modelA } })
      await beforeOpen?.(harness)
      await lifecycle.open()
      harness.resume()
      return harness
    },
    async close() {
      opens.splice(opens.indexOf(close), 1)
      await close()
    },
    advance(to: number) {
      now = to
      harness.resume()
    },
    action: (name: keyof typeof actions, args: JsonValue = null) =>
      actions[name](args, { host } as unknown as ActionContext),
    service: services.want(PauseApi)!,
  }
}

const conversation = (h: Harness, model: ModelRef) =>
  h.createConversation({ ownership: { kind: 'ownerless' }, agent: { model } }, context)
const run = (h: Awaited<ReturnType<typeof conversation>>, content: string) =>
  h.submit({ type: 'input', content }, context)
const scopes = async (h: Harness) =>
  Object.values((await h.snapshot(Cooldowns, ROOT, context))?.cooldowns ?? {})
const parked = async (h: Harness, id: ConversationId) =>
  (await h.inspect(context)).tasks.some(
    ({ record }) =>
      record.conversationId === id &&
      record.state.status === 'sleeping' &&
      record.state.signals?.some((signal) => signal.signal === cooldownSignal),
  )

it('one provider waits while the other, its tool, and independent scheduler work finish before Play', async () => {
  const f = fixture()
  const h = await f.open()
  const a = await h.root(context)
  const b = await conversation(h, f.modelB)
  f.a.setResponses([limited(), fauxAssistantMessage('A done')])
  f.b.setResponses([
    fauxAssistantMessage([fauxToolCall('work', {})], { stopReason: 'toolUse' }),
    fauxAssistantMessage('B done'),
  ])
  const other = await run(b, 'B')
  await f.started.promise
  const first = await run(a, 'A')
  await until(async () => (await scopes(h)).length === 1)
  f.advance(t0 + 1)
  await until(() => parked(h, a.id))
  const [scheduler, lander] = await h.commit(
    async (tx) =>
      Promise.all([
        tx.createTask(
          work,
          { result: 'scheduled', at: t0 + 2 },
          { conversationId: ROOT, ownership: { kind: 'conversation' } },
        ),
        tx.createTask(
          work,
          { result: 'landed' },
          { conversationId: ROOT, ownership: { kind: 'conversation' } },
        ),
      ]),
    context,
  )
  f.finish.resolve()
  f.advance(t0 + 2)
  expect((await other.wait(context)).status).toBe('done')
  expect((await h.waitForTask(scheduler, context)).state.outcome).toEqual({
    status: 'completed',
    result: 'scheduled',
  })
  expect((await h.waitForTask(lander, context)).state.outcome).toEqual({
    status: 'completed',
    result: 'landed',
  })
  expect((await first.status(context)).status).toBe('placed')
  expect(f.a.state.callCount).toBe(1)
  expect(f.b.state.callCount).toBe(2)
  expect(f.service.paused()).toBe(false)
  expect((await h.inspect(context)).scheduling).toBe('running')
  expect(
    (await a.context(context)).entries.filter((e) => e.kind === 'pause.cooldown'),
  ).toHaveLength(1)
  await f.action('pause')
  f.advance(t0 + baseDelay)
  expect(f.a.state.callCount).toBe(1)
  expect((await h.inspect(context)).scheduling).toBe('paused')
  await f.action('play')
  expect((await first.wait(context)).status).toBe('done')
  expect(f.a.state.callCount).toBe(2)
})

it('coalesces simultaneous 429s and spaces recovery even after a long manual Pause', async () => {
  const f = fixture()
  const h = await f.open()
  const targets = [
    await h.root(context),
    await conversation(h, f.modelSonnet),
    await conversation(h, f.modelA),
  ]
  const open = Promise.withResolvers<void>()
  const probing = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<void>()
  const concurrent = async () => {
    await open.promise
    return limited()
  }
  f.a.setResponses([
    concurrent,
    concurrent,
    concurrent,
    async () => {
      probing.resolve()
      await reply.promise
      return fauxAssistantMessage('probe passed')
    },
    fauxAssistantMessage('second resumed'),
    fauxAssistantMessage('third resumed'),
  ])
  const submissions = await Promise.all(targets.map((target, index) => run(target, `A ${index}`)))
  await until(() => f.a.state.callCount === 3)
  open.resolve()
  await until(async () => {
    const tasks = (await h.inspect(context)).tasks.filter(
      ({ record }) => record.kind === 'pi.generation',
    )
    return tasks.length === 3 && tasks.every(({ state }) => state.kind === 'sleeping')
  })
  expect((await scopes(h))[0].retryAt).toBe(t0 + baseDelay)
  f.advance(t0 + 1)
  await until(async () =>
    (await Promise.all(targets.map(({ id }) => parked(h, id)))).every(Boolean),
  )
  f.advance(t0 + baseDelay)
  await probing.promise
  expect(f.a.state.callCount).toBe(4)
  reply.resolve()
  expect((await Promise.race(submissions.map((request) => request.wait(context)))).status).toBe(
    'done',
  )
  await f.action('pause')
  const resumedAt = t0 + baseDelay + 86_400_000
  f.advance(resumedAt)
  await f.action('play')
  await until(() => f.a.state.callCount >= 5)
  await until(() => !h.wake().active)
  expect(f.a.state.callCount).toBe(5)
  f.advance(resumedAt + 1_000)
  expect(
    (await Promise.all(submissions.map((request) => request.wait(context)))).map(
      (entry) => entry.status,
    ),
  ).toEqual(['done', 'done', 'done'])
  expect(f.a.state.callCount).toBe(6)
})

it('reopens the same scoped wait, wakes only a deliberate switch and never sends after Stop', async () => {
  const f = fixture()
  const file = join(await temp(), 'cooldown.sqlite')
  let h = await f.open(await openNodeSqliteStorage(file))
  const a = await h.root(context)
  const other = await conversation(h, f.modelA)
  f.a.setResponses([limited()])
  const submission = await run(a, 'A original')
  await until(async () => (await scopes(h)).length > 0)
  f.advance(t0 + 1)
  await until(() => parked(h, a.id))
  const stopped = await run(other, 'A stop')
  await until(() => parked(h, other.id))
  const queued = await run(a, 'A queued')
  await f.close()
  h = await f.open(await openNodeSqliteStorage(file))
  expect((await scopes(h))[0].retryAt).toBe(t0 + baseDelay)
  expect(await parked(h, a.id)).toBe(true)
  expect(await parked(h, other.id)).toBe(true)
  expect(f.a.state.callCount).toBe(1)
  f.b.setResponses([
    fauxAssistantMessage('original answered'),
    fauxAssistantMessage('queued answered'),
  ])
  await h.commit(async (tx) => {
    await configure(tx, a.id, { model: f.modelB })
    await wakeModelChange(tx, a.id)
  }, context)
  const settled = await (await h.submission(submission.id, context))!.wait(context)
  const followUp = await (await h.submission(queued.id, context))!.wait(context)
  expect([settled.status, followUp.status]).toEqual(['done', 'done'])
  expect(f.b.state.callCount).toBe(2)
  expect(await parked(h, other.id)).toBe(true)
  const held = (await h.conversation(other.id, context))!
  await held.abort(context)
  expect(await (await h.submission(stopped.id, context))!.wait(context)).toMatchObject({
    status: 'unanswered',
    reason: 'aborted',
  })
  f.advance(t0 + baseDelay)
  await h.waitForIdle(context)
  expect(f.a.state.callCount).toBe(1)
})

function limitedWindows(windows: Record<string, number>) {
  return {
    ...limited(),
    diagnostics: [
      {
        type: 'claude-code.rate-limit',
        details: {
          unifiedWindows: Object.fromEntries(
            Object.entries(windows).map(([name, reset]) => [
              name,
              {
                status: 'rejected',
                utilization: 1,
                resetsAt: reset / 1_000,
              },
            ]),
          ),
        },
      },
    ],
  } as unknown as AssistantMessage
}

it('lets Sonnet run at the account reset while an independent Opus limit still holds', async () => {
  const f = fixture('claude-code')
  const h = await f.open()
  const a = await h.root(context)
  const sonnet = await conversation(h, f.modelSonnet)
  const short = t0 + 300_000
  const long = t0 + 86_400_000
  f.a.setResponses([
    limitedWindows({ five_hour: short, seven_day_opus: long }),
    fauxAssistantMessage('Sonnet resumes after the account reset'),
  ])
  const opusRun = await run(a, 'Opus')
  await until(async () => (await scopes(h)).length === 2)
  f.advance(t0 + 1)
  await until(() => parked(h, a.id))
  const sonnetRun = await run(sonnet, 'Sonnet')
  await until(() => parked(h, sonnet.id))
  expect(
    (await scopes(h))
      .map(({ window, retryAt }) => [window, retryAt])
      .toSorted((left, right) => String(left[0]).localeCompare(String(right[0]))),
  ).toEqual([
    ['five_hour', short + 60_000],
    ['seven_day_opus', long + 60_000],
  ])
  f.advance(short + 60_000)
  expect((await sonnetRun.wait(context)).status).toBe('done')
  expect((await opusRun.status(context)).status).toBe('placed')
  await until(() => parked(h, a.id))
  expect(f.a.state.callCount).toBe(2)
})

it('accounts a successful family probe even if another model reports a new provider-wide limit', async () => {
  const f = fixture('claude-code')
  const h = await f.open()
  const opus = await h.root(context)
  const queued = await conversation(h, f.modelA)
  const sonnet = await conversation(h, f.modelSonnet)
  await f.action('autoPlay', { minutes: null })
  const probing = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<void>()
  f.a.setResponses([
    limitedWindows({ seven_day_opus: t0 + 86_400_000 }),
    async () => {
      probing.resolve()
      await reply.promise
      return fauxAssistantMessage('Opus probe passed')
    },
    limited(),
  ])
  const first = await run(opus, 'Opus first')
  await until(async () => (await scopes(h)).length === 1)
  const { scope, episode } = (await scopes(h))[0]
  f.advance(t0 + 1)
  await until(() => parked(h, opus.id))
  const waiting = await run(queued, 'Opus still queued')
  await until(() => parked(h, queued.id))
  vi.spyOn(Date, 'now').mockReturnValue(t0 + 1)
  await f.action('retryLimit', { scope, episode })
  await probing.promise
  await run(sonnet, 'Sonnet hits an account limit')
  await until(async () => (await scopes(h)).length === 2)
  reply.resolve()
  expect((await first.wait(context)).status).toBe('done')
  const family = (await scopes(h)).find((candidate) => candidate.scope === scope)
  expect(family?.probeUntil).toBeUndefined()
  expect(family === undefined || family.recovering).toBe(true)
  expect((await waiting.status(context)).status).toBe('placed')
})

it('reschedules other sleepers when a failed manual probe replaces a far-away deadline', async () => {
  const f = fixture('claude-code', 1)
  const h = await f.open()
  const a = await h.root(context)
  const second = await conversation(h, f.modelA)
  f.a.setResponses([
    limitedWindows({ seven_day: t0 + 86_400_000 }),
    limited(),
    fauxAssistantMessage('other sleeper woke at the new deadline'),
  ])
  const tested = await run(a, 'first to probe')
  await until(async () => (await scopes(h)).length === 1)
  const { scope, episode } = (await scopes(h))[0]
  f.advance(t0 + 1)
  await until(() => parked(h, a.id))
  const waiting = await run(second, 'another waiter')
  await until(() => parked(h, second.id))
  vi.spyOn(Date, 'now').mockReturnValue(t0 + 1)
  await f.action('retryLimit', { scope, episode })
  expect(await tested.wait(context)).toMatchObject({ status: 'unanswered', reason: 'model_error' })
  const deadline = t0 + 1 + baseDelay * 2
  expect((await scopes(h))[0].retryAt).toBe(deadline)
  await until(async () =>
    (await h.inspect(context)).tasks.some(
      ({ record }) =>
        record.conversationId === second.id &&
        record.state.status === 'sleeping' &&
        record.state.until === deadline,
    ),
  )
  f.advance(deadline)
  expect((await waiting.wait(context)).status).toBe('done')
})

it('uses the scoped retry when auto retry is off without waking unrelated waits during manual Pause', async () => {
  const f = fixture()
  const h = await f.open()
  const a = await h.root(context)
  await f.action('autoPlay', { minutes: null })
  f.a.setResponses([limited(), fauxAssistantMessage('manual probe')])
  const first = await run(a, 'A')
  await until(async () => (await scopes(h)).length === 1)
  f.advance(t0 + 1)
  await until(() => parked(h, a.id))
  const { scope, episode, retryAt } = (await scopes(h))[0]
  expect(retryAt).toBeUndefined()
  await f.action('pause')
  const args = { scope, episode }
  await expect(f.action('retryLimit', args)).rejects.toThrow('Press Play')
  await f.action('play')
  vi.spyOn(Date, 'now').mockReturnValue(t0 + 1)
  await f.action('retryLimit', args)
  expect((await first.wait(context)).status).toBe('done')
  expect(f.a.state.callCount).toBe(2)
})
