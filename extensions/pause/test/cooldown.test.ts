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
  GenerationTask,
  Harness,
  hook,
  MemoryStorage,
  ROOT_CONVERSATION_ID as ROOT,
} from '@earendil-works/pi-durable'
import type {
  ConversationId,
  GenerationHooks,
  ModelRef,
  Storage,
  TaskId,
} from '@earendil-works/pi-durable'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { obj } from '@earendil-works/pi-schema'
import { afterEach, expect, it } from 'vitest'
import { apis, createTestExtensionHost, openers, temp, until } from '../../../test/helpers.ts'
import type { ActionContext } from '../../../server/actions.ts'
import limitsExtension, { docs as limitsDocs } from '../../limits/server.ts'
import { PauseApi } from '../api.ts'
import { Cooldowns, wakeModelChange } from '../cooldown.ts'
import { cooldownSignal } from '../cooldown.shared.ts'
import pauseExtension, { actions, docs } from '../server.ts'

const t0 = 1_800_000_000_000
const baseDelay = 30 * 60_000
const limit =
  "Incomplete Claude Code upstream response (status 429, capture incomplete, upstream said: This request would exceed your account's rate limit. Please try again later.)"
const limited = () => fauxAssistantMessage('', { stopReason: 'error', errorMessage: limit })
const opens: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of opens.splice(0)) await close()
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

function fixture(
  aProvider = 'fixture-a',
  maxRetries = 3,
  beforeRequest?: GenerationHooks['beforeRequest'],
) {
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
    hold: () => harness.hold(),
    release: () => harness.release(),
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
      hooks: beforeRequest ? [hook(GenerationTask, { beforeRequest })] : [],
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
const cooldownSleep = async (h: Harness, id: ConversationId) =>
  (await h.inspect(context)).tasks
    .map(({ record }) => record)
    .find(
      (record) =>
        record.conversationId === id &&
        record.state.status === 'sleeping' &&
        record.state.signals?.some((signal) => signal.signal === cooldownSignal),
    )?.state
const parked = async (h: Harness, id: ConversationId) => !!(await cooldownSleep(h, id))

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

it('paces parked requests preparing again when the reset probe succeeds', async () => {
  const deadline = t0 + baseDelay
  const held = new Map<ConversationId, ReturnType<typeof Promise.withResolvers<void>>>()
  const preparing = new Set<ConversationId>()
  const f = fixture('fixture-a', 3, async (_request, api) => {
    const gate = held.get(api.conversationId)
    if (api.now() !== deadline || !gate) return
    preparing.add(api.conversationId)
    await gate.promise
  })
  const h = await f.open()
  const root = await h.root(context)
  const others = [await conversation(h, f.modelA), await conversation(h, f.modelA)]
  for (const { id } of others) held.set(id, Promise.withResolvers<void>())
  const probe = Promise.withResolvers<void>()
  f.a.setResponses([
    limited(),
    async () => {
      await probe.promise
      return fauxAssistantMessage('probe succeeded')
    },
    fauxAssistantMessage('one resumed'),
    fauxAssistantMessage('another resumed'),
  ])
  try {
    const first = await run(root, 'probe input')
    await until(async () => (await scopes(h)).length === 1)
    f.advance(t0 + 1)
    await until(() => parked(h, root.id))
    const submissions = await Promise.all(others.map((other, i) => run(other, `waiting ${i}`)))
    await until(async () =>
      (await Promise.all(others.map(({ id }) => parked(h, id)))).every(Boolean),
    )
    f.advance(deadline)
    await until(() => preparing.size === 2 && f.a.state.callCount === 2)
    probe.resolve()
    expect((await first.wait(context)).status).toBe('done')
    for (const gate of held.values()) gate.resolve()
    await until(() => !h.wake().active)
    expect(f.a.state.callCount).toBe(2)
    f.advance(deadline + 1_000)
    await until(() => f.a.state.callCount >= 3)
    await until(() => !h.wake().active)
    expect(f.a.state.callCount).toBe(3)
    f.advance(deadline + 2_000)
    expect(
      (await Promise.all(submissions.map((s) => s.wait(context)))).map((s) => s.status),
    ).toEqual(['done', 'done'])
    expect(f.a.state.callCount).toBe(4)
    for (const [i, other] of others.entries())
      expect(
        (await other.context(context)).messages.filter(({ role }) => role === 'user'),
      ).toMatchObject([{ content: `waiting ${i}` }])
  } finally {
    probe.resolve()
    for (const gate of held.values()) gate.resolve()
  }
})

it('does not postpone a due cooldown or another scope’s sleeper after a terminal non-429 probe result', async () => {
  const reset = t0 + 300_000
  const deadline = reset + 60_000
  const opusReset = t0 + 86_400_000
  const preparing = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  let held: ConversationId | undefined
  const f = fixture('claude-code', 1, async (_request, api) => {
    if (api.conversationId !== held) return
    preparing.resolve()
    await resume.promise
  })
  const h = await f.open()
  const opus = await h.root(context)
  const sonnet = await conversation(h, f.modelSonnet)
  const other = await conversation(h, f.modelSonnet)
  const account = async () =>
    (await scopes(h)).find(({ scope }) => scope === 'provider:claude-code')
  const finish = Promise.withResolvers<void>()
  f.a.setResponses([
    limitedWindows({ five_hour: reset, seven_day_opus: opusReset }),
    async () => {
      await finish.promise
      return fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'HTTP 403 forbidden' })
    },
    fauxAssistantMessage('the other input can still probe'),
  ])
  try {
    await run(opus, 'waits for the longer reset')
    await until(async () => (await scopes(h)).length === 2)
    f.advance(t0 + 1)
    await until(() => parked(h, opus.id))
    const familySleep = await cooldownSleep(h, opus.id)
    expect(familySleep).toMatchObject({ until: opusReset + 60_000 })
    const first = await run(sonnet, 'fails on probe')
    await until(() => parked(h, sonnet.id))
    f.advance(deadline)
    await until(() => f.a.state.callCount === 2)
    expect((await account())?.retryAt).toBe(deadline)
    const second = await run(other, 'waits for the probe')
    await until(() => parked(h, other.id))
    held = other.id
    finish.resolve()
    expect(await first.wait(context)).toMatchObject({ status: 'unanswered', reason: 'model_error' })
    expect(await account()).toMatchObject({ retryAt: deadline })
    expect((await account())?.probeUntil).toBeUndefined()
    expect(await cooldownSleep(h, opus.id)).toEqual(familySleep)
    await preparing.promise
    resume.resolve()
    expect((await second.wait(context)).status).toBe('done')
    expect(f.a.state.callCount).toBe(3)
  } finally {
    finish.resolve()
    resume.resolve()
  }
})

it('forgets a stopped waiter and a switched waiter even while both are preparing', async () => {
  const deadline = t0 + baseDelay
  const gates = new Map<ConversationId, ReturnType<typeof Promise.withResolvers<void>>>()
  const preparing = new Map<ConversationId, TaskId>()
  const f = fixture('fixture-a', 3, async (_request, api) => {
    const gate = gates.get(api.conversationId)
    if (api.now() !== deadline || !gate) return
    preparing.set(api.conversationId, api.taskId)
    await gate.promise
  })
  const h = await f.open()
  const root = await h.root(context)
  const stop = await conversation(h, f.modelA)
  const switchModel = await conversation(h, f.modelA)
  for (const { id } of [stop, switchModel]) gates.set(id, Promise.withResolvers<void>())
  const probe = Promise.withResolvers<void>()
  f.a.setResponses([
    limited(),
    async () => {
      await probe.promise
      return fauxAssistantMessage('probe passed')
    },
    fauxAssistantMessage('new work does not wait on the stopped input'),
  ])
  f.b.setResponses([fauxAssistantMessage('switched model answered')])
  try {
    const first = await run(root, 'probe input')
    await until(async () => (await scopes(h)).length === 1)
    f.advance(t0 + 1)
    await until(() => parked(h, root.id))
    const stopped = await run(stop, 'stop this')
    const switched = await run(switchModel, 'switch this')
    await until(async () => (await parked(h, stop.id)) && (await parked(h, switchModel.id)))
    f.advance(deadline)
    await until(() => preparing.size === 2 && f.a.state.callCount === 2)
    probe.resolve()
    expect((await first.wait(context)).status).toBe('done')
    expect(await f.service.cooling(f.modelA, deadline)).toBe(true)

    const stoppedTask = preparing.get(stop.id)!
    const aborting = h.abortTask(stoppedTask, context)
    try {
      await until(async () => !!(await h.getTask(stoppedTask, context))?.abortRequested)
      await h.commit(async (tx) => {
        await configure(tx, switchModel.id, { model: f.modelB })
        await wakeModelChange(tx, switchModel.id)
      }, context)
      expect(await f.service.cooling(f.modelA, deadline)).toBe(false)
      const after = await run(root, 'not delayed')
      expect((await after.wait(context)).status).toBe('done')
      expect(await scopes(h)).toEqual([])
    } finally {
      for (const gate of gates.values()) gate.resolve()
      await aborting
    }
    expect(await stopped.wait(context)).toMatchObject({ status: 'unanswered', reason: 'aborted' })
    expect((await switched.wait(context)).status).toBe('done')
    expect(f.a.state.callCount).toBe(3)
    expect(f.b.state.callCount).toBe(1)
  } finally {
    probe.resolve()
    for (const gate of gates.values()) gate.resolve()
  }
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
  expect(
    (await (await h.root(context)).context(context)).messages.filter(({ role }) => role === 'user'),
  ).toMatchObject([{ content: 'A original' }, { content: 'A queued' }])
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

it('lets Sonnet run after the account reset, including during a live Opus probe', async () => {
  const f = fixture('claude-code')
  const h = await f.open()
  const a = await h.root(context)
  const queued = await conversation(h, f.modelA)
  const sonnet = await conversation(h, f.modelSonnet)
  const short = t0 + 300_000
  const long = t0 + 86_400_000
  const deadline = long + 60_000
  const probing = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  f.a.setResponses([
    limitedWindows({ five_hour: short, seven_day_opus: long }),
    fauxAssistantMessage('Sonnet resumes after the account reset'),
    fauxAssistantMessage('Sonnet still runs during the separate Opus wait'),
    async () => {
      probing.resolve()
      await release.promise
      return fauxAssistantMessage('Opus probe passed')
    },
    fauxAssistantMessage('Sonnet runs while Opus probes'),
    fauxAssistantMessage('Remaining Opus request resumes'),
  ])
  const opusRun = await run(a, 'Opus')
  await until(async () => (await scopes(h)).length === 2)
  f.advance(t0 + 1)
  await until(() => parked(h, a.id))
  const queuedRun = await run(queued, 'Second Opus')
  const sonnetRun = await run(sonnet, 'Sonnet')
  await until(async () => (await parked(h, queued.id)) && (await parked(h, sonnet.id)))
  expect(
    (await scopes(h))
      .map(({ window, retryAt }) => [window, retryAt])
      .toSorted((left, right) => String(left[0]).localeCompare(String(right[0]))),
  ).toEqual([
    ['five_hour', short + 60_000],
    ['seven_day_opus', deadline],
  ])
  f.advance(short + 60_000)
  expect((await sonnetRun.wait(context)).status).toBe('done')
  expect((await opusRun.status(context)).status).toBe('placed')
  expect(await cooldownSleep(h, a.id)).toMatchObject({ until: deadline })
  expect((await scopes(h)).find(({ scope }) => scope === 'provider:claude-code')?.recovering).toBe(
    true,
  )
  expect(await f.service.cooling(f.modelSonnet, short + 60_000)).toBe(false)
  expect((await (await run(sonnet, 'Sonnet again')).wait(context)).status).toBe('done')
  expect(f.a.state.callCount).toBe(3)
  try {
    f.advance(deadline)
    await probing.promise
    await until(async () => {
      const sleeps = await Promise.all([cooldownSleep(h, a.id), cooldownSleep(h, queued.id)])
      return sleeps.some((sleep) => sleep?.status === 'sleeping' && (sleep.until ?? 0) > deadline)
    })
    expect(await f.service.cooling(f.modelSonnet, deadline)).toBe(false)
    const healthy = await run(sonnet, 'Sonnet during the Opus probe')
    await until(() => f.a.state.callCount === 5)
    expect((await healthy.wait(context)).status).toBe('done')
  } finally {
    release.resolve()
  }
  const opusResults = [opusRun.wait(context), queuedRun.wait(context)]
  expect((await Promise.race(opusResults)).status).toBe('done')
  f.advance(deadline + 1_000)
  expect((await Promise.all(opusResults)).map(({ status }) => status)).toEqual(['done', 'done'])
  expect(f.a.state.callCount).toBe(6)
  expect(await scopes(h)).toEqual([])
})

it('accounts a successful family probe even if another model reports a new provider-wide limit', async () => {
  const f = fixture('claude-code')
  const h = await f.open()
  const opus = await h.root(context)
  const queued = await conversation(h, f.modelA)
  const sonnet = await conversation(h, f.modelSonnet)
  const reset = t0 + 86_400_000
  const deadline = reset + 60_000
  const probing = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<void>()
  f.a.setResponses([
    limitedWindows({ seven_day_opus: reset }),
    async () => {
      probing.resolve()
      await reply.promise
      return fauxAssistantMessage('Opus probe passed')
    },
    limited(),
  ])
  try {
    const first = await run(opus, 'Opus first')
    await until(async () => (await scopes(h)).length === 1)
    const { scope } = (await scopes(h))[0]
    f.advance(t0 + 1)
    await until(() => parked(h, opus.id))
    f.advance(deadline)
    await probing.promise
    const waiting = await run(queued, 'Opus still queued')
    await until(() => parked(h, queued.id))
    await run(sonnet, 'Sonnet hits an account limit')
    await until(async () => (await scopes(h)).length === 2)
    reply.resolve()
    expect((await first.wait(context)).status).toBe('done')
    expect((await scopes(h)).find((candidate) => candidate.scope === scope)?.recovering).toBe(true)
    expect((await waiting.status(context)).status).toBe('placed')
    await until(async () => {
      const sleep = await cooldownSleep(h, queued.id)
      return sleep?.status === 'sleeping' && sleep.until === deadline + baseDelay
    })
  } finally {
    reply.resolve()
  }
})

it('reschedules other sleepers when a 429 probe replaces a reset with fallback backoff', async () => {
  const f = fixture('claude-code', 1)
  const h = await f.open()
  const a = await h.root(context)
  const second = await conversation(h, f.modelA)
  const reset = t0 + 86_400_000
  const reply = Promise.withResolvers<void>()
  f.a.setResponses([
    limitedWindows({ seven_day: reset }),
    async () => {
      await reply.promise
      return limited()
    },
    fauxAssistantMessage('other sleeper woke at the new deadline'),
  ])
  try {
    const tested = await run(a, 'first to probe')
    await until(async () => (await scopes(h)).length === 1)
    f.advance(t0 + 1)
    await until(() => parked(h, a.id))
    f.advance(reset + 60_000)
    await until(() => f.a.state.callCount === 2)
    const waiting = await run(second, 'another waiter')
    await until(() => parked(h, second.id))
    reply.resolve()
    expect(await tested.wait(context)).toMatchObject({
      status: 'unanswered',
      reason: 'model_error',
    })
    const deadline = reset + 60_000 + baseDelay * 2
    expect((await scopes(h))[0].retryAt).toBe(deadline)
    await until(async () => {
      const sleep = await cooldownSleep(h, second.id)
      return sleep?.status === 'sleeping' && sleep.until === deadline
    })
    f.advance(deadline)
    expect((await waiting.wait(context)).status).toBe('done')
  } finally {
    reply.resolve()
  }
})

it('leaves a cooldown in place when automatic retry is off, even after manual Play', async () => {
  const f = fixture()
  const h = await f.open()
  const a = await h.root(context)
  await f.action('autoPlay', { minutes: null })
  f.a.setResponses([limited(), fauxAssistantMessage('automatic probe')])
  const first = await run(a, 'A')
  await until(async () => (await scopes(h)).length === 1)
  f.advance(t0 + 1)
  await until(() => parked(h, a.id))
  expect((await scopes(h))[0].retryAt).toBeUndefined()
  await f.action('pause')
  f.advance(t0 + baseDelay)
  await f.action('play')
  expect((await first.status(context)).status).toBe('placed')
  expect(f.a.state.callCount).toBe(1)
  await f.action('autoPlay', { minutes: 30 })
  expect((await first.wait(context)).status).toBe('done')
  expect(f.a.state.callCount).toBe(2)
})

it.each([false, true])(
  'migrates a stored limit on open, preserving manual Pause: %s',
  async (manual) => {
    const f = fixture()
    const untilAt = t0 + 60_000
    const h = await f.open(new MemoryStorage(), (harness) =>
      harness.commit(async (tx) => {
        Object.assign(await tx.doc(docs[0], ROOT), {
          paused: true,
          since: t0,
          manual,
          limit: {
            provider: f.modelA.provider,
            model: f.modelA.modelId,
            error: limit,
            at: t0,
            conversationId: ROOT,
          },
          backoff: { [f.modelA.provider]: 2 },
          nextPlay: { at: untilAt, window: 'five_hour' },
        })
      }, context),
    )
    expect((await h.inspect(context)).scheduling).toBe(manual ? 'paused' : 'running')
    expect(await h.snapshot(docs[0], ROOT, context)).toEqual(
      manual ? { paused: true, since: t0 } : { paused: false },
    )
    expect(await scopes(h)).toMatchObject([{ retryAt: untilAt, window: 'five_hour', step: 2 }])
    if (manual) await f.action('play')
    f.a.setResponses([fauxAssistantMessage('recovered')])
    const first = await run(await h.root(context), 'held')
    await until(() => parked(h, ROOT))
    expect(f.a.state.callCount).toBe(0)
    f.advance(untilAt)
    expect((await first.wait(context)).status).toBe('done')
  },
)

it.each(['fresh', 'stale', 'other provider', 'another Claude model'])(
  'checks the saved reading in the failure transaction (%s)',
  async (reason) => {
    const f = fixture('claude-code')
    const file = join(await temp(), 'weekly.sqlite')
    let h = await f.open(await openNodeSqliteStorage(file))
    const resetsAt = t0 + 80 * 60_000
    await h.commit(async (tx) => {
      const doc = await tx.doc(limitsDocs[0], ROOT)
      doc.readings = {
        [reason === 'other provider' ? 'openai-codex' : 'claude-code']: {
          at: t0 - (reason === 'stale' ? 6 * 60_000 : 0),
          windows: [
            {
              name: reason === 'another Claude model' ? 'seven_day_sonnet' : 'seven_day',
              used: 99,
              resetsAt,
            },
          ],
        },
      }
    }, context)
    f.a.setResponses([limited(), fauxAssistantMessage('Resumed')])
    const first = await run(await h.root(context), 'go')
    await until(async () => (await scopes(h)).length === 1)
    const deadline = reason === 'fresh' ? resetsAt + 60_000 : t0 + baseDelay
    expect((await scopes(h))[0].retryAt).toBe(deadline)
    expect((await scopes(h))[0].window).toBe(reason === 'fresh' ? 'seven_day' : undefined)
    f.advance(t0 + 1)
    await until(() => parked(h, ROOT))
    await f.action('autoPlay', { minutes: null })
    expect((await scopes(h))[0].retryAt).toBeUndefined()
    await f.action('autoPlay', { minutes: reason === 'fresh' ? 15 : 30 })
    await until(() => parked(h, ROOT))
    await f.close()
    h = await f.open(await openNodeSqliteStorage(file))
    expect((await scopes(h))[0].retryAt).toBe(deadline)
    f.advance(deadline - 1)
    await until(() => !h.wake().active)
    expect(f.a.state.callCount).toBe(1)
    f.advance(deadline)
    expect((await (await h.submission(first.id, context))!.wait(context)).status).toBe('done')
  },
)

it('backs off repeated limits up to four hours, then resets after success', async () => {
  const f = fixture('fixture-a', 6)
  const h = await f.open()
  const a = await h.root(context)
  f.a.setResponses([
    ...Array.from({ length: 5 }, limited),
    fauxAssistantMessage('Resumed'),
    limited(),
    fauxAssistantMessage('Resumed again'),
  ])
  let now = t0
  const retryAfter = async (minutes: number) => {
    await until(async () => (await scopes(h))[0]?.failedAt === now)
    const deadline = now + minutes * 60_000
    expect((await scopes(h))[0].retryAt).toBe(deadline)
    f.advance(h.wake().at!)
    await until(() => parked(h, ROOT))
    now = deadline
    f.advance(now)
  }
  const first = await run(a, 'first')
  for (const minutes of [30, 60, 120, 240, 240]) await retryAfter(minutes)
  expect((await first.wait(context)).status).toBe('done')
  const next = await run(a, 'limited again')
  await retryAfter(30)
  expect((await next.wait(context)).status).toBe('done')
})

it('tells the parent which child is waiting just once across repeated limits', async () => {
  const f = fixture()
  const h = await f.open()
  const parent = await h.root(context)
  f.a.setResponses([
    fauxAssistantMessage([fauxToolCall('work', {})], { stopReason: 'toolUse' }),
    limited(),
    limited(),
    fauxAssistantMessage('child done'),
    fauxAssistantMessage('parent done'),
  ])
  const parentRun = await run(parent, 'go')
  await f.started.promise
  const tool = (await h.inspect(context)).tasks.find(({ record }) => record.kind === 'pi.tool')!
  const child = await h.createConversation(
    { ownership: { kind: 'task', taskId: tool.record.id }, agent: { model: f.modelA } },
    context,
  )
  const childRun = await run(child, 'research')
  const held = async () =>
    (await parent.context(context)).entries.filter((entry) => entry.kind === 'pause.cooldown-child')
  try {
    await until(async () => (await scopes(h)).length === 1)
    f.advance(t0 + 1)
    await until(() => parked(h, child.id))
    expect((await held())[0].data).toMatchObject({ child: child.id, provider: f.modelA.provider })
    f.advance(t0 + baseDelay)
    await until(async () => (await scopes(h))[0]?.step === 1)
    f.advance(h.wake().at!)
    await until(() => parked(h, child.id))
    expect(await held()).toHaveLength(1)
    f.advance(t0 + 3 * baseDelay)
    expect((await childRun.wait(context)).status).toBe('done')
  } finally {
    f.finish.resolve()
  }
  expect((await parentRun.wait(context)).status).toBe('done')
  expect(await held()).toHaveLength(1)
})
