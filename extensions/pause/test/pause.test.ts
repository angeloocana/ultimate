import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { obj } from '@earendil-works/pi-schema'
import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
  fauxProvider,
} from '@earendil-works/pi-ai/providers/faux'
import {
  defineExtension,
  defineTask,
  defineTool,
  GenerationTask,
  hook,
  LiveDoc,
} from '@earendil-works/pi-durable'
import type { ConversationId, Harness } from '@earendil-works/pi-durable'
import { afterEach, expect, it } from 'vitest'
import { prepareHarness } from '../../../server/harness.ts'
import type { OpenHost } from '../../../server/harness.ts'
import type { ActionContext } from '../../../server/actions.ts'
import pauseExtension, { actions, passive, userActions } from '../server.ts'
import { PauseApi } from '../api.ts'
import {
  apis,
  openers,
  removeTemp,
  temp,
  until,
  createTestExtensionHost,
} from '../../../test/helpers.ts'
import { hold, release } from '../../../lib/harness-hold.ts'

const hosts: OpenHost[] = []
const homes: string[] = []
afterEach(async () => {
  // removeTemps() after close captured the next test's home when close outlived the hook.
  const closing = hosts.splice(0)
  const taken = homes.splice(0)
  for (const host of closing) await host.close()
  for (const home of taken) await removeTemp(home)
})

/** A background task that executes until `released`, as a summary streaming a model response does. */
const streamTask = (released: Promise<void>) =>
  defineTask<null, { phase: 'stream' }, null>({
    name: 'pause-test.stream',
    version: 1,
    initial: () => ({ phase: 'stream' }),
    phases: {
      stream: async (_task, runtime, ctx) => {
        await released
        await runtime.commit(
          () => ({ status: 'terminal', outcome: { status: 'completed', result: null } }),
          ctx,
        )
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })

/** A faux harness with the pause extension and a `work` tool that runs until the test releases it, as bash would. */
async function fixture(home?: string) {
  if (home === undefined) {
    home = await temp('ultimate-pause-')
    homes.push(home)
  }
  const prepared = await prepareHarness({
    ultimateRoot: home,
    userHome: home,
    home,
    faux: fauxProvider(),
  })
  let finish: (() => void) | undefined
  let finished = 0
  const background = Promise.withResolvers<void>()
  prepared.registry.install(
    defineExtension({
      name: 'pause-test',
      tasks: [streamTask(background.promise)],
      tools: [
        defineTool({
          name: 'work',
          description: 'Work until released',
          parameters: obj({}),
          execute: async () => {
            await new Promise<void>((resolve) => {
              finish = resolve
            })
            finished++
            return { output: [{ type: 'text', text: 'worked' }] }
          },
        }),
      ],
    }),
  )
  let opened: OpenHost | undefined
  const services = apis()
  const lifecycle = openers()
  const host = createTestExtensionHost({
    ...services,
    harness: () => opened!.harness,
    resource: (() => {
      const resources = new Map<string, unknown>()
      return (key: string, create: () => unknown) => {
        if (!resources.has(key)) resources.set(key, create())
        return resources.get(key)
      }
    })(),
    onOpen: lifecycle.onOpen,
    conversations: () => [],
    modelRuntime: prepared.modelRuntime,
  })
  prepared.registry.install(pauseExtension(host))
  /** Open as the server does: the openers settle first, then scheduling resumes. */
  const open = async () => {
    await lifecycle.close()
    opened = await prepared.open(false)
    hosts.push(opened)
    await lifecycle.open()
    opened.harness.resume()
    return opened
  }
  const action = (name: keyof typeof actions) =>
    actions[name](null, { host } as unknown as ActionContext)
  return {
    home,
    host,
    prepared,
    open,
    action,
    setAutoPlay: (minutes: number | null) =>
      actions.autoPlay({ minutes }, { host } as unknown as ActionContext),
    paused: () => services.want(PauseApi)!.paused(),
    get opened() {
      return opened!
    },
    get finish() {
      return finish
    },
    finished: () => finished,
    background,
    stream: streamTask(background.promise),
    async close() {
      const current = opened!
      await current.close()
      // afterEach may have taken the host while close was pending.
      const index = hosts.indexOf(current)
      if (index !== -1) hosts.splice(index, 1)
    },
  }
}

const generations = async (harness: Harness) =>
  (await harness.inspect(context)).tasks.filter(({ record }) => record.kind === 'pi.generation')

it('lets a running tool finish, starts no generation after it while paused, and continues on play', async () => {
  const f = await fixture()
  let responses = 0
  f.prepared.faux!.setResponses([
    () => {
      responses++
      return fauxAssistantMessage([fauxToolCall('work', {})], { stopReason: 'toolUse' })
    },
    () => {
      responses++
      return fauxAssistantMessage([fauxText('done')])
    },
  ])
  const { root, harness } = await f.open()
  const submission = await root.submit({ type: 'input', content: 'go' }, context)
  await until(() => f.finish !== undefined)

  const pausing = await f.action('pause')
  expect(pausing.paused).toBe(true)
  expect(pausing.running.map((task) => task.what)).toEqual(['work'])
  expect(f.paused()).toBe(true)
  expect((await harness.inspect(context)).scheduling).toBe('paused')

  // The tool finishes on its own; the generation that waited for it stays pending instead of asking for the next response.
  f.finish!()
  await until(async () => (await f.action('state')).running.length === 0)
  expect(f.finished()).toBe(1)
  expect(responses).toBe(1)
  // Its tool ended, so the generation could take its next step; held, it stays pending.
  const [generation] = await generations(harness)
  expect(generation.state.kind).toBe('pending')
  // A submit or wait asks Pi to resume scheduling; the hold wins.
  await root.submit({ type: 'input', content: 'queued meanwhile' }, context)
  harness.resume()
  await Promise.resolve()
  expect((await harness.inspect(context)).scheduling).toBe('paused')
  expect(responses).toBe(1)

  const played = await f.action('play')
  expect(played.paused).toBe(false)
  expect(f.paused()).toBe(false)
  await submission.wait(context)
  expect(responses).toBeGreaterThanOrEqual(2)
  const notes = (await root.context(context)).entries.filter((entry) => entry.kind === 'pause.note')
  expect(notes).toHaveLength(1)
  expect(notes[0].model?.[0]?.content).toMatch(
    /^Paused for \d+(ms|\.\ds); the run continued after Play\.$/,
  )
})

it('keeps a chapter switch’s hold when the user plays during it', async () => {
  const f = await fixture()
  const { harness } = await f.open()
  await f.action('pause')
  hold(f.host, 'chapter switch')
  await f.action('play')
  expect((await harness.inspect(context)).scheduling).toBe('paused')
  release(f.host, 'chapter switch')
  expect((await harness.inspect(context)).scheduling).toBe('running')
})

it('reopens paused: nothing starts until play', async () => {
  const f = await fixture()
  let responses = 0
  f.prepared.faux!.setResponses([
    () => {
      responses++
      return fauxAssistantMessage([fauxText('answer')])
    },
  ])
  await f.open()
  await f.action('pause')
  await f.close()

  const reopened = await f.open()
  expect(f.paused()).toBe(true)
  expect((await reopened.harness.inspect(context)).scheduling).toBe('paused')
  const submission = await reopened.root.submit({ type: 'input', content: 'hello' }, context)
  await new Promise((resolve) => setImmediate(resolve))
  expect(responses).toBe(0)
  const [generation] = await generations(reopened.harness)
  expect(generation.record.state.status).toBe('pending')
  expect(generation.state.kind).toBe('pending')

  await f.action('play')
  await submission.wait(context)
  expect(responses).toBe(1)
  // Idle when paused: no note.
  const entries = (await reopened.root.context(context)).entries
  expect(entries.some((entry) => entry.kind === 'pause.note')).toBe(false)
})

it('leaves a note only on runs that were mid-turn, once, and none on idle conversations', async () => {
  const f = await fixture()
  f.prepared.faux!.setResponses([
    () => fauxAssistantMessage([fauxToolCall('work', {})], { stopReason: 'toolUse' }),
    () => fauxAssistantMessage([fauxText('done')]),
  ])
  const { root, harness } = await f.open()
  const idle = await harness.createConversation({ ownership: { kind: 'ownerless' } }, context)
  const submission = await root.submit({ type: 'input', content: 'go' }, context)
  await until(() => f.finish !== undefined)
  await f.action('pause')
  f.finish!()
  await until(async () => (await f.action('state')).running.length === 0)
  await f.action('play')
  // A second Play finds nothing paused and leaves nothing.
  await f.action('play')
  await submission.wait(context)
  const notes = async (id: ConversationId) =>
    (await (await harness.conversation(id, context))!.context(context)).entries.filter(
      (entry) => entry.kind === 'pause.note',
    )
  expect(await notes(root.id)).toHaveLength(1)
  expect(await notes(idle.id)).toEqual([])
  expect((await harness.snapshot(LiveDoc, root.id, context))?.run).toBeUndefined()
})

it('serializes overlapping pause and play: the doc and the scheduler always agree', async () => {
  const f = await fixture()
  const { harness } = await f.open()
  const agree = async () => {
    const doc = (await f.action('state')).paused
    expect((await harness.inspect(context)).scheduling).toBe(doc ? 'paused' : 'running')
    expect(f.paused()).toBe(doc)
    return doc
  }
  await Promise.all([f.action('pause'), f.action('play')])
  expect(await agree()).toBe(false)
  await Promise.all([f.action('play'), f.action('pause')])
  expect(await agree()).toBe(true)
  await Promise.all([f.action('pause'), f.action('play'), f.action('pause'), f.action('play')])
  expect(await agree()).toBe(false)
})

it('leaves no note on a run that started after the paused one was stopped', async () => {
  const f = await fixture()
  f.prepared.faux!.setResponses([
    () => fauxAssistantMessage([fauxToolCall('work', {})], { stopReason: 'toolUse' }),
    () => fauxAssistantMessage([fauxText('B done')]),
  ])
  const { root } = await f.open()
  await root.submit({ type: 'input', content: 'A' }, context)
  await until(() => f.finish !== undefined)
  await f.action('pause')
  // Stop A while paused: abort handlers run under the hold.
  const stopping = root.abort(context)
  f.finish!()
  await stopping
  const b = await root.submit({ type: 'input', content: 'B' }, context)
  await f.action('play')
  await b.wait(context)
  const entries = (await root.context(context)).entries
  expect(entries.filter((entry) => entry.kind === 'pause.note')).toEqual([])
})

it('notes a run whose last answer arrived while the pause drained', async () => {
  const f = await fixture()
  const answer = Promise.withResolvers<void>()
  let asked = false
  f.prepared.faux!.setResponses([
    async () => {
      asked = true
      await answer.promise
      return fauxAssistantMessage([fauxText('final answer')])
    },
  ])
  const { root, harness } = await f.open()
  const submission = await root.submit({ type: 'input', content: 'go' }, context)
  await until(() => asked)
  const pausing = await f.action('pause')
  expect(pausing.running.map((task) => task.what)).toEqual(['model response'])
  answer.resolve()
  await submission.wait(context)
  expect((await harness.snapshot(LiveDoc, root.id, context))?.run).toBeUndefined()
  await f.action('play')
  const notes = (await root.context(context)).entries.filter((entry) => entry.kind === 'pause.note')
  expect(notes).toHaveLength(1)
  expect(notes[0].data).toMatchObject({ finished: true })
  expect(notes[0].model?.[0]?.content).toMatch(
    /^Paused for \d+(ms|\.\ds) after this run's last answer\.$/,
  )
})

it('leaves no note when the run handed over during the drain and its successor was stopped', async () => {
  const f = await fixture()
  // The first answer continues the run: its generation completes and hands the run to a successor, while paused.
  let continued = false
  f.prepared.registry.install(
    defineExtension({
      name: 'pause-handover',
      hooks: [
        hook(GenerationTask, {
          onYield: () => {
            if (continued) return undefined
            continued = true
            return { kind: 'continue', continue: 'keep going' }
          },
        }),
      ],
    }),
  )
  const answer = Promise.withResolvers<void>()
  let asked = false
  f.prepared.faux!.setResponses([
    async () => {
      asked = true
      await answer.promise
      return fauxAssistantMessage([fauxText('first answer')])
    },
    () => fauxAssistantMessage([fauxText('B done')]),
  ])
  const { root, harness } = await f.open()
  const a = await root.submit({ type: 'input', content: 'A' }, context)
  await until(() => asked)
  await f.action('pause')
  const recorded = (await f.action('state')).running[0].task
  answer.resolve()
  // The recorded generation completed by handing over; the successor is held.
  await until(
    async () => (await harness.getTask(recorded as never, context))?.state.status === 'terminal',
  )
  expect(continued).toBe(true)
  await root.abort(context)
  expect((await a.wait(context)).status).toBe('unanswered')
  const b = await root.submit({ type: 'input', content: 'B' }, context)
  await f.action('play')
  await b.wait(context)
  const entries = (await root.context(context)).entries
  expect(entries.filter((entry) => entry.kind === 'pause.note')).toEqual([])
})

it('keeps Pause, Play and the play-by-itself setting from agents, and checks the minutes', async () => {
  expect(userActions).toEqual(expect.arrayContaining(['pause', 'play', 'autoPlay']))
  const f = await fixture()
  await f.open()
  await expect(f.setAutoPlay(0)).rejects.toThrow('minutes must be a whole number')
  expect((await f.setAutoPlay(null)).autoPlay).toBeUndefined()
})

/** A task record as `running()` reads it: it decides by task kind and checkpoint phase only. */
const at = (kind: string, phase: string) => ({ kind, state: { checkpoint: { phase } } })

it('treats message deliveries as passive waiters', () => {
  expect(passive(at('board.delivery', 'deliver'))).toBe(true)
  expect(passive(at('ultimate.subagent-reporter', 'deliver'))).toBe(true)
  expect(passive(at('conversations.summary', 'generate'))).toBe(false)
})

it('stays Pausing… while a background task executes, not for passive waiters', async () => {
  const f = await fixture()
  const { root, harness } = await f.open()
  await harness.commit(
    (tx) =>
      tx.createTask(f.stream, null, {
        conversationId: root.id,
        ownership: { kind: 'conversation' },
        background: true,
      }),
    context,
  )
  await until(async () =>
    (await harness.inspect(context)).tasks.some(
      ({ record, state }) => record.kind === 'pause-test.stream' && state.kind === 'running',
    ),
  )
  const pausing = await f.action('pause')
  expect(pausing.running.map((task) => task.what)).toEqual(['pause-test.stream'])
  f.background.resolve()
  await until(async () => (await f.action('state')).running.length === 0)
})
