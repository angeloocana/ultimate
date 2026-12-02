import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { exec } from '../lib/exec.ts'
import type { Watch } from '../server/extensions.ts'
import type { PreparedHost } from '../server/harness.ts'
import { createSystem } from '../server/system.ts'
import { temp } from './helpers.ts'

vi.mock('../lib/exec.ts', () => ({
  exec: vi.fn<(...args: unknown[]) => Promise<{ stdout: string; stderr: string }>>(async () => ({
    stdout: '',
    stderr: '',
  })),
}))

test('treats a missing WAL as 0 bytes and reports non-ENOENT database stat errors', async () => {
  const root = await temp('ultimate-system-')
  const dbDir = join(root, 'db')
  const database = join(dbDir, 'state.sqlite')
  await mkdir(dbDir)
  await writeFile(database, 'hello')
  const host = {
    ultimateRoot: root,
    projectRoot: root,
    userHome: join(root, 'user'),
    database,
    build: () => ({ id: 'test' }),
    modelRuntime: { refresh: async () => {} },
  } as unknown as PreparedHost
  const registry = Object.assign(() => [], { diagnostics: async () => [] })
  const notices: string[] = []
  const system = await createSystem(
    host,
    () => () => {},
    'http://127.0.0.1:0',
    registry,
    () => {},
    (message) => notices.push(message),
  )
  try {
    expect(system.current().persistence).toMatchObject({
      sizeBytes: 5,
      walBytes: 0,
    })
    expect(notices).toEqual([])

    await rm(dbDir, { recursive: true, force: true })
    await writeFile(dbDir, 'not a directory')
    await system.changed()

    expect(notices).toEqual([expect.stringMatching(/^System refresh failed:.*ENOTDIR/)])
  } finally {
    await system.close()
  }
})

test('reports a failing git status once per new error and keeps the last branch', async () => {
  const root = await temp('ultimate-system-git-')
  const host = {
    ultimateRoot: root,
    projectRoot: root,
    userHome: join(root, 'user'),
    database: join(root, 'state.sqlite'),
    build: () => ({ id: 'test' }),
    modelRuntime: { refresh: async () => {} },
  } as unknown as PreparedHost
  const status = vi.mocked(exec)
  let answer: () => Promise<{ stdout: string; stderr: string }> = async () => ({
    stdout: '# branch.oid abcdef1234\n# branch.head main\n',
    stderr: '',
  })
  status.mockImplementation(async (_command, args) =>
    (args as string[])[0] === 'status' ? answer() : { stdout: '', stderr: '' },
  )
  let fileChanged = () => {}
  const watch: Watch = (attach) =>
    attach({
      add: () => {},
      on: (_event: string, handler: () => void) => (fileChanged = handler),
      off: () => {},
    } as unknown as Parameters<Parameters<Watch>[0]>[0])
  const notices: string[] = []
  vi.useFakeTimers()
  const system = await createSystem(
    host,
    watch,
    'http://127.0.0.1:0',
    Object.assign(() => [], { diagnostics: async () => [] }),
    () => {},
    (message) => notices.push(message),
  )
  const gitRefresh = async () => {
    fileChanged()
    await vi.advanceTimersByTimeAsync(2000)
    await system.changed()
  }
  try {
    const locked = Object.assign(
      new Error('Command failed: git status\nfatal: index.lock exists'),
      {
        code: 128,
      },
    )
    answer = () => Promise.reject(locked)
    await gitRefresh()
    await gitRefresh()
    expect(notices).toEqual([expect.stringMatching(/^System refresh failed:[\s\S]*index\.lock/)])
    expect(system.current().code).toMatchObject({ branch: 'main', sha: 'abcdef1' })
    answer = () => Promise.reject(new Error('fatal: bad index file'))
    await gitRefresh()
    expect(notices).toHaveLength(2)
    answer = () =>
      Promise.reject(
        new Error('fatal: not a git repository (or any of the parent directories): .git'),
      )
    await gitRefresh()
    expect(notices).toHaveLength(2)
    expect(system.current().code).toMatchObject({ branch: '', sha: '', dirty: false })
  } finally {
    vi.useRealTimers()
    await system.close()
  }
})
