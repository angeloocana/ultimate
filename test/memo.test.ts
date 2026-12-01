import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { fileMemo } from '../lib/memo.ts'
import { removeTemp, temp } from './helpers.ts'

const dirs: string[] = []
afterEach(async () => Promise.all(dirs.splice(0).map(removeTemp)))

async function setup(extraPaths: string[] = []) {
  const dir = await temp('memo-')
  dirs.push(dir)
  const file = join(dir, 'a.md')
  await writeFile(file, 'one')
  let reads = 0
  let key = 'k'
  let duringRead: (() => Promise<void>) | undefined
  const memo = fileMemo({
    paths: async () => [file, ...extraPaths.map((path) => join(dir, path))],
    read: async () => {
      reads++
      await duringRead?.()
      return reads
    },
    key: () => key,
  })
  return {
    dir,
    file,
    memo,
    reads: () => reads,
    setKey: (next: string) => void (key = next),
    setDuringRead: (next?: () => Promise<void>) => void (duringRead = next),
  }
}

it('reuses the value while files and key are unchanged and rereads after a change', async () => {
  const f = await setup(['missing.md'])
  expect(await f.memo()).toBe(1)
  expect(await f.memo()).toBe(1)
  await writeFile(f.file, 'two!')
  expect(await f.memo()).toBe(2)
  expect(await f.memo()).toBe(2)
  f.setKey('other')
  expect(await f.memo()).toBe(3)
  await writeFile(join(f.dir, 'missing.md'), 'now here')
  expect(await f.memo()).toBe(4)
  await rm(f.file)
  expect(await f.memo()).toBe(5)
  expect(await f.memo()).toBe(5)
})

it('does not cache a value read while a file changed', async () => {
  const f = await setup()
  f.setDuringRead(() => writeFile(f.file, 'changed mid-read'))
  expect(await f.memo()).toBe(1)
  f.setDuringRead()
  expect(await f.memo()).toBe(2)
  expect(await f.memo()).toBe(2)
})

it('caches across paths that cannot be read and rereads once one appears', async () => {
  const f = await setup(['a.md/inside.md', 'bad\0path', 'later/x.md'])
  expect(await f.memo()).toBe(1)
  expect(await f.memo()).toBe(1)
  await mkdir(join(f.dir, 'later'))
  await writeFile(join(f.dir, 'later/x.md'), 'x')
  expect(await f.memo()).toBe(2)
})
