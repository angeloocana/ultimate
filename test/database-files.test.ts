import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { moveDatabase } from '../lib/database-files.ts'
import { temp } from './helpers.ts'

it('moves the WAL and shared-memory files alongside the database', async () => {
  const download = await temp('ultimate-database-download-')
  const source = join(download, 'snapshot.sqlite')
  const target = join(await temp('ultimate-database-restore-'), 'state.sqlite')
  await writeFile(source, 'database')
  await writeFile(`${source}-wal`, 'new transactions')
  await writeFile(`${source}-shm`, 'new index')

  await moveDatabase(source, target)

  expect(await readFile(target, 'utf8')).toBe('database')
  expect(await readFile(`${target}-wal`, 'utf8')).toBe('new transactions')
  expect(await readFile(`${target}-shm`, 'utf8')).toBe('new index')
  expect(await readdir(download)).toEqual([])
})

it('leaves no stale SQLite sidecars when installing a standalone snapshot', async () => {
  const dir = await temp('ultimate-database-restore-')
  const source = join(dir, 'snapshot.sqlite')
  const target = join(dir, 'state.sqlite')
  await writeFile(source, 'replacement database')
  await writeFile(target, 'old database')
  await writeFile(`${target}-wal`, 'old transactions')
  await writeFile(`${target}-shm`, 'old index')

  await moveDatabase(source, target)

  expect(await readFile(target, 'utf8')).toBe('replacement database')
  expect(await readdir(dir)).toEqual(['state.sqlite'])
})
