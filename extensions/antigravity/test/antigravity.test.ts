import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { runGroup } from '../../../lib/process-group.ts'
import { context } from '../../../server/harness.ts'
import { createTestExtensionHost, temp } from '../../../test/helpers.ts'
import type { AntigravityResult } from '../refs.ts'
import antigravity from '../server.ts'

vi.mock('../../../lib/process-group.ts', async (original) => ({
  ...(await original<typeof import('../../../lib/process-group.ts')>()),
  runGroup: vi.fn<typeof runGroup>(),
}))

async function runResult(home: string) {
  const extension = antigravity(createTestExtensionHost({ home, onOpen() {} }))
  const run = extension.tasks![0].definition.phases.run as (
    task: unknown,
    runtime: unknown,
    ctx: typeof context,
  ) => Promise<void>
  let result: AntigravityResult | undefined
  await run(
    {
      input: { task: 'Fix the README', cwd: home },
      state: { checkpoint: { phase: 'run' } },
    },
    {
      taskId: 42,
      signal: new AbortController().signal,
      memo: async (key: string) => (key === 'started' ? Date.now() : undefined),
      commit: async (write: () => { checkpoint: { result: AntigravityResult } }) => {
        result = write().checkpoint.result
      },
    },
    context,
  )
  return result
}

it('delivers agy’s answer with a log error when the log stream cannot open', async () => {
  const home = await temp('ultimate-antigravity-')
  const log = join(home, 'antigravity', '42.log')
  await mkdir(log, { recursive: true })
  vi.mocked(runGroup).mockImplementationOnce(async (_program, _args, { onOutput }) => {
    onOutput('{"event":"result","result":{"status":"SUCCESS","response":"Done"}}\n')
    return { code: 0, outOfMemory: false }
  })

  expect(await runResult(home)).toMatchObject({
    status: 'SUCCESS',
    response: 'Done',
    error: expect.stringContaining(`Writing the log ${log} failed: EISDIR`),
  })
})

it.each([
  ['cannot execute: No such file or directory', 'was not found'],
  [
    'cannot execute: Permission denied',
    'agy exited 126: /bin/sh: agy: cannot execute: Permission denied',
  ],
])('diagnoses exit 126 with stderr containing %s', async (stderr, diagnostic) => {
  const home = await temp('ultimate-antigravity-')
  vi.mocked(runGroup).mockImplementationOnce(async (_program, _args, { onStderr }) => {
    onStderr?.(`/bin/sh: agy: ${stderr}\n`)
    return { code: 126, outOfMemory: false }
  })

  expect(await runResult(home)).toMatchObject({
    status: 'failed',
    exitCode: 126,
    error: expect.stringContaining(diagnostic),
  })
})

it('reports a failed run when it cannot create the log directory', async () => {
  const home = await temp('ultimate-antigravity-')
  await writeFile(join(home, 'antigravity'), '')

  expect(await runResult(home)).toMatchObject({
    status: 'failed',
    error: expect.stringContaining(
      `Writing the log ${join(home, 'antigravity', '42.log')} failed:`,
    ),
  })
})

it('keeps a whole-character stderr tail in a failed run', async () => {
  const home = await temp('ultimate-antigravity-')
  const tail = 'a'.repeat(3999)
  vi.mocked(runGroup).mockImplementationOnce(async (_program, _args, { onStderr }) => {
    onStderr?.(`😀${tail}`)
    return { code: 1, outOfMemory: false }
  })

  expect(await runResult(home)).toMatchObject({
    status: 'failed',
    error: expect.stringContaining(`agy exited 1: ${tail}.`),
  })
})
