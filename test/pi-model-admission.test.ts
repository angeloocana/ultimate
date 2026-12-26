import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import {
  createRegistry,
  defineDoc,
  defineSignal,
  GenerationTask,
  Harness,
  hook,
  MemoryStorage,
} from '@earendil-works/pi-durable'
import type {
  Extension,
  ModelRequest,
  ModelRequestPolicy,
  Storage,
} from '@earendil-works/pi-durable'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { str } from '@earendil-works/pi-schema'
import { expect, it } from 'vitest'
import { onCommit } from '../lib/commits.ts'
import { temp, until } from './helpers.ts'

// Pi upstream: @earendil-works/pi-durable@1.11.0 — transactional model request admission and response accounting.
const Wake = defineSignal({ name: 'model-admission.wake', version: 1, schema: str() })
const Outcomes = defineDoc<{ received: string[] }>({
  kind: 'model-admission.outcomes',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ received: [] }),
  checkpointWhen: () => true,
})
const start = 1_000
const wakeBy = 20_000
const wait = { until: wakeBy, signals: [Wake.key('resume')] }
const limited = fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'HTTP 429' })

function fixture(policy: ModelRequestPolicy, maxRetries = 0, extension?: Extension) {
  const faux = fauxProvider({ models: [{ id: 'first' }, { id: 'next', maxTokens: 4096 }] })
  const models = createModels()
  models.setProvider(faux.provider)
  const registry = createRegistry()
  registry.install({ name: 'model-admission', modelRequestPolicy: policy })
  if (extension) registry.install(extension)
  const [first, next] = faux.models.map((model) => ({
    provider: model.provider,
    modelId: model.id,
  }))
  let now = start
  return {
    faux,
    first,
    next,
    open: (storage: Storage = new MemoryStorage()) =>
      Harness.open(
        storage,
        {
          models,
          registry,
          now: () => now,
          setTimer: () => () => {},
          settings: { retry: { maxRetries }, afterFailedRun: 'continue' },
        },
        context,
      ),
    advance: (time: number) => {
      now = time
    },
  }
}

async function sleep(harness: Harness) {
  await until(() => !harness.wake().active && harness.wake().at !== undefined)
  const sleeping = (await harness.inspect(context)).tasks.find(
    ({ state }) => state.kind === 'sleeping',
  )
  if (!sleeping) throw new Error('Expected one sleeping task')
  return sleeping.record
}

it.each([0, 1])(
  'reopens a parked generation without using its %i native retries',
  async (maxRetries) => {
    const file = join(await temp(), 'state.sqlite')
    const admissions: ModelRequest[] = []
    const f = fixture(
      {
        admit(_tx, request) {
          admissions.push(request)
          return request.model.modelId === 'first' ? wait : undefined
        },
        async respond(tx, request, message) {
          expect(await tx.signal(request.taskId, Wake, message.stopReason, 'accounted')).toBe(
            'delivered',
          )
          ;(await tx.doc(Outcomes, request.conversationId)).received.push(
            message.errorMessage ?? 'accepted',
          )
        },
      },
      maxRetries,
    )
    const before = await f.open(await openNodeSqliteStorage(file))
    const root = await before.root(context, { agent: { model: f.first, extensions: [] } })
    let submissionId
    let taskId
    try {
      submissionId = (await root.submit({ type: 'input', content: 'just this input' }, context)).id
      taskId = (await sleep(before)).id
      expect(before.wake()).toEqual({ active: false, at: wakeBy })
      expect(f.faux.state.callCount).toBe(0)
      expect(admissions).toEqual([
        { taskId, conversationId: root.id, model: f.first, now: start, kind: 'generation' },
      ])
    } finally {
      await before.close(context)
    }

    const after = await f.open(await openNodeSqliteStorage(file))
    const failureCommits: string[][] = []
    const detach = onCommit(after, ({ changes }) => {
      if (
        changes.some(
          (change) =>
            change.type === 'entry' &&
            change.value.model?.some(
              (message) => message.role === 'assistant' && message.errorMessage === 'HTTP 429',
            ),
        )
      ) {
        failureCommits.push(
          changes.map((change) => (change.type === 'document' ? change.record.kind : change.type)),
        )
      }
    })
    try {
      const reopened = (await after.conversation(root.id, context))!
      const persisted = await after.getTask(taskId, context)
      expect(persisted?.state.status).toBe('sleeping')
      expect(persisted?.restarts).toBeUndefined()
      expect(f.faux.state.callCount).toBe(0)
      await reopened.configure({ model: f.next }, context)
      f.faux.setResponses([limited, fauxAssistantMessage('answer from next')])
      expect(await after.signal(taskId, Wake, 'resume', 'model changed', context)).toBe('delivered')
      if (maxRetries > 0) {
        await sleep(after)
        f.advance(after.wake().at!)
        after.resume()
      }
      const result = await (await after.submission(submissionId, context))!.wait(context)
      expect(result.status).toBe(maxRetries === 0 ? 'unanswered' : 'done')
      expect(f.faux.state.callCount).toBe(1 + maxRetries)
      expect(admissions.map(({ model }) => model.modelId)).toEqual([
        'first',
        ...Array<string>(1 + maxRetries).fill('next'),
      ])
      expect(
        (await reopened.context(context)).messages.filter(({ role }) => role === 'user'),
      ).toMatchObject([{ content: 'just this input' }])
      expect((await after.snapshot(Outcomes, root.id, context))?.received).toEqual(
        maxRetries === 0 ? ['HTTP 429'] : ['HTTP 429', 'accepted'],
      )
      expect(failureCommits).toHaveLength(1)
      expect(failureCommits[0]).toEqual(
        expect.arrayContaining(
          maxRetries === 0
            ? ['model-admission.outcomes', 'submission', 'task']
            : ['model-admission.outcomes', 'task'],
        ),
      )
    } finally {
      detach()
      await after.close(context)
    }
  },
)

it('does not admit a prepared old model if configure wins while preparation is in flight', async () => {
  const prepared = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let firstRequest = true
  const admissions: string[] = []
  const f = fixture(
    {
      admit(_tx, { model }) {
        admissions.push(model.modelId)
      },
      respond() {},
    },
    0,
    {
      name: 'request-fixture',
      hooks: [
        hook(GenerationTask, {
          async beforeRequest() {
            if (!firstRequest) return
            firstRequest = false
            prepared.resolve()
            await release.promise
          },
        }),
      ],
    },
  )
  const harness = await f.open()
  try {
    const root = await harness.root(context, { agent: { model: f.first } })
    f.faux.setResponses([(_messages, _options, _state, model) => fauxAssistantMessage(model.id)])
    const submission = await root.submit({ type: 'input', content: 'answer' }, context)
    await prepared.promise
    await root.configure({ model: f.next }, context)
    release.resolve()
    expect((await submission.wait(context)).status).toBe('done')
    expect(admissions).toEqual(['next'])
    expect((await root.context(context)).messages.at(-1)).toMatchObject({ model: 'next' })
  } finally {
    release.resolve()
    await harness.close(context)
  }
})

it('parks compaction and sends only with the new model, keeping the original input', async () => {
  const admissions: string[] = []
  const responses: string[] = []
  const f = fixture({
    admit(_tx, request) {
      admissions.push(`${request.kind}/${request.model.modelId}`)
      return request.model.modelId === 'first' ? wait : undefined
    },
    respond(_tx, request) {
      responses.push(`${request.kind}/${request.model.modelId}`)
    },
  })
  const harness = await f.open()
  try {
    const root = await harness.root(context, {
      agent: { model: f.first, extensions: [], compaction: { keepRecentTokens: 5 } },
    })
    function write(...parts: string[]) {
      return root.commit(async (tx) => {
        for (const content of parts)
          await tx.appendEntry(root.id, {
            kind: 'pi.user',
            model: [{ role: 'user', content, timestamp: start }],
          })
      }, context)
    }
    await write('original summary source', 'text to keep in the transcript')
    f.faux.setResponses([
      (request, options, _state, model) => {
        expect(JSON.stringify(request.messages)).toContain('original summary source')
        expect(JSON.stringify(request.messages)).toContain(
          'Additional focus: keep the original focus',
        )
        expect(JSON.stringify(request.messages)).not.toContain('added while asleep')
        expect(model.id).toBe('next')
        expect(options?.maxTokens).toBe(4096)
        return fauxAssistantMessage('summary')
      },
    ])
    const taskId = await root.compact('keep the original focus', context)
    expect((await sleep(harness)).id).toBe(taskId)
    expect(admissions).toEqual(['compaction/first'])
    expect(f.faux.state.callCount).toBe(0)
    await write('added while asleep')
    await root.configure({ model: f.next }, context)
    expect(await harness.signal(taskId, Wake, 'resume', 'model changed', context)).toBe('delivered')
    expect((await harness.waitForTask(taskId, context)).state.outcome.status).toBe('completed')
    expect(admissions).toEqual(['compaction/first', 'compaction/next'])
    expect(responses).toEqual(['compaction/next'])
    expect(f.faux.state.callCount).toBe(1)
    expect((await root.context(context)).head?.kind).toBe('pi.compaction')
  } finally {
    await harness.close(context)
  }
})
