import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { writeTextAtomically, writeTextAtomicallySync } from '../lib/json-file.ts'

afterEach(() => {
  vi.restoreAllMocks()
  syncBuiltinESMExports()
})

const target = join('/project/uploads', '界'.repeat(84))
const blocked = new Error('Stop after observing the temporary path')

function expectShortSibling(temporary: string) {
  expect(dirname(temporary)).toBe(dirname(target))
  expect(temporary).not.toBe(target)
  expect(Buffer.byteLength(basename(temporary))).toBeLessThanOrEqual(255)
}

it('uses a valid temporary filename for an atomic write to a 252-byte Unicode name', async () => {
  vi.spyOn(fsPromises, 'mkdir').mockResolvedValueOnce(undefined)
  const open = vi.spyOn(fsPromises, 'open').mockRejectedValueOnce(blocked)
  vi.spyOn(fsPromises, 'rm').mockResolvedValueOnce(undefined)
  syncBuiltinESMExports()

  await expect(writeTextAtomically(target, 'content', { followSymlinks: false })).rejects.toBe(
    blocked,
  )
  expectShortSibling(String(open.mock.calls[0][0]))
})

it('uses a valid temporary filename for a synchronous atomic write to a 252-byte Unicode name', () => {
  const openSync = vi.spyOn(fs, 'openSync').mockImplementationOnce(() => {
    throw blocked
  })
  syncBuiltinESMExports()

  expect(() => writeTextAtomicallySync(target, 'content')).toThrow(blocked)
  expectShortSibling(String(openSync.mock.calls[0][0]))
})
