import { readFileSync, symlinkSync } from 'node:fs'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import { chapterFiles, CHAPTERS_FILE, FIRST_CHAPTER, PENDING_CHAPTER } from '../lib/chapters.ts'
import { backUpChaptersBeforeSwap } from '../server/swap-backup.ts'
import { temp } from './helpers.ts'

function storage(database: string) {
  const db = new DatabaseSync(database)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t (n INTEGER)')
  for (let n = 1; n <= 3; n++) db.prepare('INSERT INTO t VALUES (?)').run(n)
  return db
}

async function backUp(home: string) {
  await backUpChaptersBeforeSwap(home)
  const [name] = await readdir(join(home, 'backups'))
  const copy = join(home, 'backups', name)
  using db = new DatabaseSync(copy, { readOnly: true })
  return {
    copy,
    rows: db
      .prepare('SELECT n FROM t ORDER BY n')
      .all()
      .map((row) => row.n),
  }
}

it('backs up a closed chapter as a copy of its database file', async () => {
  const home = await temp('ultimate-swap-backup-')
  const database = join(home, 'state.sqlite')
  storage(database).close()

  const { copy, rows } = await backUp(home)
  expect(rows).toEqual([1, 2, 3])
  expect(readFileSync(copy).equals(readFileSync(database))).toBe(true)
})

it('backs up commits that are still in the write-ahead log', async () => {
  const home = await temp('ultimate-swap-backup-')
  const open = storage(join(home, 'state.sqlite'))
  try {
    const { rows } = await backUp(home)
    expect(rows).toEqual([1, 2, 3])
  } finally {
    open.close()
  }
})

it('backs up write-ahead commits of a database reached through a symlink', async () => {
  const home = await temp('ultimate-swap-backup-')
  const open = storage(join(home, 'target.sqlite'))
  symlinkSync(join(home, 'target.sqlite'), join(home, 'state.sqlite'))
  try {
    const { rows } = await backUp(home)
    expect(rows).toEqual([1, 2, 3])
  } finally {
    open.close()
  }
})

it('backs up the active and pending chapter readably, keeps the newest two and replaces an unfinished copy', async () => {
  const home = await temp('ultimate-swap-backup-')
  for (const [chapter, value] of [
    [FIRST_CHAPTER, 'first'],
    ['next', 'second'],
  ]) {
    const { dir, database } = chapterFiles(home, chapter)
    await mkdir(dir, { recursive: true })
    const db = new DatabaseSync(database)
    db.exec(`CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('${value}')`)
    db.close()
  }
  await writeFile(
    join(home, CHAPTERS_FILE),
    JSON.stringify({
      active: FIRST_CHAPTER,
      chapters: [{ name: FIRST_CHAPTER }, { name: 'next' }],
    }),
  )
  await writeFile(join(home, PENDING_CHAPTER), JSON.stringify({ to: 'next' }))
  const backups = join(home, 'backups')
  await mkdir(backups)
  await writeFile(join(backups, `pre-swap-${FIRST_CHAPTER}-unfinished.sqlite`), 'torn')
  const now = vi.spyOn(Date, 'now')
  try {
    for (const at of [1, 2, 3]) {
      now.mockReturnValue(at)
      await backUpChaptersBeforeSwap(home)
    }
  } finally {
    now.mockRestore()
  }
  expect((await readdir(backups)).toSorted()).toEqual([
    'pre-swap-next-2.sqlite',
    'pre-swap-next-3.sqlite',
    `pre-swap-${FIRST_CHAPTER}-2.sqlite`,
    `pre-swap-${FIRST_CHAPTER}-3.sqlite`,
  ])
  const read = (name: string) => {
    const db = new DatabaseSync(join(backups, name), { readOnly: true })
    try {
      return db.prepare('SELECT v FROM t').get()
    } finally {
      db.close()
    }
  }
  expect(read(`pre-swap-${FIRST_CHAPTER}-3.sqlite`)).toEqual({ v: 'first' })
  expect(read('pre-swap-next-3.sqlite')).toEqual({ v: 'second' })
})
