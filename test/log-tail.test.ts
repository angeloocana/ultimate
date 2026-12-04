import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { logTail } from '../lib/log-tail.ts'
import { temp } from './helpers.ts'

it('treats a not-yet-created log as empty, not a log with an invalid path', async () => {
  const root = await temp('ultimate-log-tail-')
  const log = join(root, 'command.log')
  expect(await logTail(log)).toBe('')

  await writeFile(log, 'started\n')
  await expect(logTail(join(log, 'nested.log'))).rejects.toMatchObject({ code: 'ENOTDIR' })
})

it('keeps only complete final lines when a bounded read starts in an earlier line', async () => {
  const log = join(await temp('ultimate-log-tail-'), 'command.log')
  await writeFile(log, `${'😀'.repeat(64)}\nnew\nok\n`)
  expect(await logTail(log, 20, 10)).toBe('new\nok')
})

it('drops incomplete UTF-8 at the beginning of a bounded log read', async () => {
  const log = join(await temp('ultimate-log-tail-'), 'command.log')
  await writeFile(log, `😀a${' '.repeat(6)}`)
  expect(await logTail(log, 1, 2)).toBe('a')
})
