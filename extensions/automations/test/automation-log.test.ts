import { mkdtemp, open, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { appendLog } from '../supervisor.ts'
import { trimLog } from '../types.shared.ts'

vi.hoisted(() => vi.resetModules())
vi.mock('node:fs/promises', { spy: true })

it('keeps the newest whole emoji when trimming a log to 256 KiB', () => {
  expect(trimLog('😀'.repeat(70000) + 'a')).toBe('😀'.repeat(65535) + 'a')
})

it('keeps the appended log intact if writing the trimmed copy fails midway', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ultimate-automation-log-'))
  const log = join(dir, 'output.log')
  const previous = 'old output\n'.repeat(2000)
  const batch = 'new output\n'
  await writeFile(log, previous)
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  const fault = new Error('No space left on device')
  vi.mocked(writeFile).mockImplementationOnce(async (path) => {
    await fs.writeFile(path, 'partial')
    throw fault
  })
  vi.mocked(open).mockImplementationOnce(async (...args) => {
    const file = await fs.open(...args)
    vi.spyOn(file, 'writeFile').mockImplementationOnce(async () => {
      await file.write('partial')
      throw fault
    })
    return file
  })

  await expect(appendLog(log, batch)).rejects.toBe(fault)
  expect(await readFile(log, 'utf8')).toBe(previous + batch)
  expect(await readdir(dir)).toEqual(['output.log'])
})
