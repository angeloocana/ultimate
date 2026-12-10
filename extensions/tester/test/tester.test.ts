import { createWriteStream } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import { createRegistry, defineExtension, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { createBashTool } from '@earendil-works/pi-durable/tools'
import { expect, it, vi } from 'vitest'
import { exec } from '../../../lib/exec.ts'
import { runGroup } from '../../../lib/process-group.ts'
import type { ActionContext } from '../../../server/actions.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { context } from '../../../server/harness.ts'
import { createTestExtensionHost, temp } from '../../../test/helpers.ts'
import { testCommand } from '../matcher.ts'
import type { TestResult } from '../refs.ts'
import tester, { actions } from '../server.ts'

vi.mock('node:fs', { spy: true })
vi.mock('../../../lib/exec.ts', { spy: true })
vi.mock('../../../lib/process-group.ts', async (original) => ({
  ...(await original<typeof import('../../../lib/process-group.ts')>()),
  runGroup: vi.fn<typeof runGroup>(),
}))

async function runResult(home: string, settings: Record<string, unknown> = {}) {
  const extension = tester(
    createTestExtensionHost({ home, onOpen: () => {}, projectSettings: async () => settings }),
  )
  const run = extension.tasks![0].definition.phases.run as (
    task: unknown,
    runtime: unknown,
    ctx: typeof context,
  ) => Promise<void>
  let result: TestResult | undefined
  await run(
    {
      input: { command: 'node --test', cwd: home, tree: 'original tree' },
      state: { checkpoint: { phase: 'run' } },
    },
    {
      taskId: 42,
      signal: new AbortController().signal,
      commit: async (write: () => Promise<{ checkpoint: { result: TestResult } }>) => {
        result = (await write()).checkpoint.result
      },
    },
    context,
  )
  return result
}

it('keeps whole characters in an invalid selector response and selector failure', async () => {
  const home = await temp('ultimate-tester-')
  const extension = tester(
    createTestExtensionHost({
      home,
      onOpen: () => {},
      projectSettings: async () => ({ tester: { select: 'selector' } }),
    }),
  )
  const reuse = extension.tasks![0].definition.phases.reuse as (
    task: unknown,
    runtime: unknown,
    ctx: typeof context,
  ) => Promise<void>
  const commit = vi.fn<(write: () => unknown) => Promise<unknown>>(async (write) => write())
  const pass = {
    key: 'old',
    command: 'node --test',
    node: process.version,
    prefix: '',
    commit: 'sha',
  }
  const call = () =>
    reuse(
      { input: { ...pass, key: 'new', cwd: home } },
      { signal: new AbortController().signal, snapshot: async () => ({ passes: [pass] }), commit },
      context,
    )
  const stdoutPrefix = '"' + 'a'.repeat(198)
  vi.mocked(exec).mockResolvedValueOnce({ stdout: stdoutPrefix + '😀"', stderr: '' })
  await call()
  expect.soft(await commit.mock.results.at(-1)?.value).toMatchObject({
    checkpoint: { note: expect.stringContaining(`it printed ${stdoutPrefix}, not`) },
  })
  const message = 'a'.repeat(499)
  vi.mocked(exec).mockRejectedValueOnce(new Error(message + '😀'))
  await call()
  expect.soft(await commit.mock.results.at(-1)?.value).toMatchObject({
    checkpoint: { note: `Not reused: the selector \`selector\` failed: ${message}` },
  })
})

it('keeps whole characters in a Git snapshot diagnostic', async () => {
  const home = await temp('ultimate-tester-')
  const extension = tester(
    createTestExtensionHost({ home, onOpen: () => {}, projectSettings: async () => ({}) }),
  )
  const prefix = 'a'.repeat(292)
  vi.mocked(exec).mockRejectedValueOnce(new Error(prefix + '😀'))
  const tool = extension.tools!.find(({ name }) => name === 'test')!
  await expect(
    tool.execute({ command: 'node --test' }, { env: { cwd: home } } as never, context),
  ).rejects.toThrow(`failed (Error: ${prefix}); outside a Git checkout`)
})

it('records a failing test on the last line without a newline', async () => {
  const home = await temp('ultimate-tester-')
  vi.mocked(runGroup).mockImplementationOnce(async (_program, _args, { onOutput }) => {
    onOutput('Tests running\nFA')
    onOutput('IL last.test.ts')
    return { code: 1, outOfMemory: false }
  })

  expect(await runResult(home)).toMatchObject({ failed: ['FAIL last.test.ts'] })
})

it('keeps the FAIL prefix of a long test name split across output chunks', async () => {
  const home = await temp('ultimate-tester-')
  vi.mocked(runGroup).mockImplementationOnce(async (_program, _args, { onOutput }) => {
    onOutput('FAIL ' + 'a'.repeat(1100))
    onOutput('.test.ts\n')
    return { code: 1, outOfMemory: false }
  })
  expect(await runResult(home)).toMatchObject({ failed: ['FAIL ' + 'a'.repeat(295)] })
})

it('keeps whole emoji at the failure label and output tail limits', async () => {
  const home = await temp('ultimate-tester-')
  const prefix = 'FAIL ' + 'a'.repeat(294)
  vi.mocked(runGroup).mockImplementationOnce(async (_program, _args, { onOutput }) => {
    onOutput(`${prefix}😀\n`)
    onOutput('😀'.repeat(2000) + 'a')
    return { code: 1, outOfMemory: false }
  })
  expect(await runResult(home)).toMatchObject({ failed: [prefix], tail: '😀'.repeat(1999) + 'a' })
})

it('keeps test failures but not the node --test summary heading', async () => {
  const home = await temp('ultimate-tester-')
  vi.mocked(runGroup).mockImplementationOnce(async (_program, _args, { onOutput }) => {
    onOutput('✖ a.test.mjs (2ms)\n✖ failing tests:\nFAIL b.test.ts\n')
    return { code: 1, outOfMemory: false }
  })

  expect(await runResult(home)).toMatchObject({ failed: ['✖ a.test.mjs (2ms)', 'FAIL b.test.ts'] })
})

it('reports a failed run when its log stream closes before the command exits', async () => {
  const home = await temp('ultimate-tester-')
  const log = join(home, 'tester', '42.log')
  await mkdir(log, { recursive: true })
  vi.mocked(runGroup).mockImplementationOnce(async () => {
    const out = vi.mocked(createWriteStream).mock.results.at(-1)!.value
    await new Promise<void>((done) => out.once('close', done))
    return { code: 0, outOfMemory: false }
  })

  expect(await runResult(home)).toMatchObject({
    status: 'failed',
    exitCode: 0,
    note: expect.stringContaining(`Writing the log ${log} failed: EISDIR`),
  })
})

it('reports a failed run when it cannot create the log directory', async () => {
  const home = await temp('ultimate-tester-')
  await writeFile(join(home, 'tester'), '')

  expect(await runResult(home)).toMatchObject({
    status: 'failed',
    note: expect.stringContaining(`Writing the log ${join(home, 'tester', '42.log')} failed:`),
  })
})

it('refuses a tester.idleTimeout that would stop every run at once', async () => {
  const home = await temp('ultimate-tester-')
  const calls = vi.mocked(runGroup).mock.calls.length
  for (const idleTimeout of [0, -5, 3000000, '600'])
    await expect(runResult(home, { tester: { idleTimeout } })).rejects.toThrow(
      'it must be a number of seconds above 0 and at most 2147483',
    )
  expect(vi.mocked(runGroup).mock.calls.length).toBe(calls)
})

it('matches test runners wherever they run in a command, alone only as one plain command', () => {
  const alone = (command: string) => ({ matched: command, alone: true })
  for (const command of [
    'pnpm test',
    'pnpm test:affected extensions/x',
    'pnpm -C app test',
    'pnpm -w test',
    'npm -w app test',
    'pnpm test "extensions/a b/"',
    'yarn test',
    'bun test',
    'vitest run x',
    'vp test',
    'node --test a.mjs',
    'node scripts/test.ts affected',
    'CI=1 timeout 600 pnpm test',
    'pnpm vitest run',
    'pnpm exec vitest run x.test.ts',
    'npx vitest',
    'yarn vitest run',
    'bunx vitest',
    'env -u WATCH_REPORT_DEPENDENCIES npx vitest run a.test.ts',
  ])
    expect(testCommand(command)).toEqual(alone(command))
  expect(
    testCommand('cd "/my-app/v2/web app" && env -u WATCH_REPORT_DEPENDENCIES npx vitest run x'),
  ).toEqual({
    matched: 'env -u WATCH_REPORT_DEPENDENCIES npx vitest run x',
    alone: true,
    dir: '/my-app/v2/web app',
  })
  for (const command of [
    'cd app; npm test',
    'cd $HOME && npm test',
    'cd a b && npm test',
    'CDPATH=group cd app && npm test',
  ])
    expect(testCommand(command)).toMatchObject({ matched: 'npm test', alone: false })
  expect(testCommand('cd app && timeout 60 npm run test:e2e -- a | tail')).toEqual({
    matched: 'timeout 60 npm run test:e2e -- a',
    alone: false,
  })
  for (const command of [
    'pnpm test > out.log',
    'pnpm test $(cat files)',
    'pnpm test ${x:-$(echo hi)}',
    'pnpm test; ls',
  ])
    expect(testCommand(command)?.alone).toBe(false)
  for (const command of [
    'pnpm check',
    'echo pnpm test',
    'rg "pnpm test" docs',
    'npm run build',
    'pnpm vite build',
    'node server.ts',
    'node --import tsx server.ts --test',
  ])
    expect(testCommand(command)).toBeUndefined()
})

it.each([
  'npm --workspace pkg test',
  'node --import tsx --test a.ts',
  'node --require ts-node/register --test a.test.js',
  'node -r ts-node/register --test a.test.js',
  'node --loader tsx --test a.test.ts',
  'node --experimental-loader tsx --test a.test.ts',
  'node --conditions development --test a.mjs',
  'node -C development --test a.mjs',
  'node --env-file .env.test --test a.mjs',
  'node --env-file-if-exists .env.test --test a.mjs',
  'node --test-concurrency 1 --test a.mjs',
  'node --test-name-pattern "adds a row" --test a.mjs',
  'node --test-reporter spec --test a.mjs',
  'node --test-reporter-destination stdout --test a.mjs',
  'node --test-shard 1/2 --test a.mjs',
  'node --test-skip-pattern slow --test a.mjs',
  'node --test-timeout 5000 --test a.mjs',
])('matches %s with a separate option value', (command) => {
  expect(testCommand(command)).toEqual({ matched: command, alone: true })
})

it('refuses a test command in bash, and runs it with testReason, logging the reason for the overrides action', async () => {
  const cwd = await temp('ultimate-tester-')
  const registry = createRegistry()
  const models = createModels()
  const faux = fauxProvider()
  models.setProvider(faux.provider)
  const env = new NodeExecutionEnv({ cwd })
  const host = {
    home: cwd,
    harness: () => harness,
    need: (() => ({})) as ExtensionHost['need'],
    notice: () => {},
    onOpen: () => {},
    projectRoot: cwd,
    projectSettings: async () => ({}),
  }
  const shell = createBashTool()
  registry.install(
    defineExtension({
      name: 'shell',
      tools: [
        {
          ...shell,
          execute: async (args) => ({
            output: [{ type: 'text', text: `ran ${JSON.stringify(args)}` }],
          }),
        },
      ],
    }),
  )
  registry.install(tester(host))
  const harness = await Harness.open(
    new MemoryStorage(),
    { models, registry, env: () => env },
    context,
  )
  try {
    const agent = { model: { provider: 'faux', modelId: 'faux-1' } }
    const root = await harness.root(context, { agent })
    harness.resume()
    const bash = async (args: { command: string; testReason?: string }) => {
      faux.setResponses([
        fauxAssistantMessage(fauxToolCall('bash', args), { stopReason: 'toolUse' }),
        fauxAssistantMessage('Done'),
      ])
      await (await root.submit({ type: 'input', content: 'Go' }, context)).wait(context)
      const result = (await root.entries({}, 8, undefined, context)).items
        .flatMap((entry) => entry.model ?? [])
        .find((message) => message.role === 'toolResult')!
      return {
        isError: result.isError,
        text: result.content.map((block) => (block.type === 'text' ? block.text : '')).join(''),
      }
    }
    const refused = await bash({ command: 'pnpm test extensions/x/' })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('test { command: "pnpm test extensions/x/" }')
    expect(refused.text).toContain('testReason')
    expect(await bash({ command: 'echo pnpm test' })).toEqual({
      isError: false,
      text: 'ran {"command":"echo pnpm test"}',
    })
    const compound = await bash({ command: 'pnpm test && ls' })
    expect(compound.text).toContain('Run the test command alone with the `test` tool')
    expect(compound.text).toContain('pnpm --dir app test')
    expect(compound.text).not.toContain('test { command:')
    expect((await bash({ command: 'cd app && pnpm test' })).text).toContain(
      'test { command: "cd app && pnpm test" }',
    )
    const ran = await bash({ command: 'pnpm test', testReason: 'checking the refusal' })
    expect(ran).toEqual({ isError: false, text: 'ran {"command":"pnpm test"}' })
    const rows = await actions.overrides(null, { host } as unknown as ActionContext)
    expect(rows).toEqual([
      expect.objectContaining({
        conversation: root.id,
        agent: null,
        cwd,
        command: 'pnpm test',
        reason: 'checking the refusal',
      }),
    ])
  } finally {
    await harness.close(context)
  }
})
