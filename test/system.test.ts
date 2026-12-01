import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import type { PreparedHost } from '../server/harness.ts'
import { createSystem } from '../server/system.ts'
import { temp } from './helpers.ts'

vi.mock('../lib/exec.ts', () => ({
  exec: async () => ({ stdout: '', stderr: '' }),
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
