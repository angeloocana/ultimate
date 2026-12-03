import fsPromises, { mkdir, readdir, readFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { KEPT_MS } from '../limits.shared.ts'
import { actions, sweep } from '../server.ts'
import type { ActionContext } from '../../../server/actions.ts'
import {
  splitAttachments,
  splitTrailingAttachments,
  withAttachments,
} from '../../../lib/attachments.shared.ts'
import { removeTemp, temp } from '../../../test/helpers.ts'

const cleanup: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  syncBuiltinESMExports()
  for (const root of cleanup.splice(0)) await removeTemp(root)
})

async function context() {
  const home = await temp()
  cleanup.push(home)
  return { host: { home }, signal: new AbortController().signal } as unknown as ActionContext
}

it('stores an uploaded file under the home by its bare name and returns its path', async () => {
  const ctx = await context()
  const raw = Buffer.from([0x00, 0x89, 0x50, 0x4e, 0x47, 0xff])
  const { path } = await actions.upload(
    { name: '../../etc/re`port.pdf', data: raw.toString('base64') },
    ctx,
  )
  expect(dirname(dirname(path))).toBe(join(ctx.host.home, 'attachments'))
  expect(path.endsWith('/report.pdf')).toBe(true)
  expect(await readdir(dirname(path))).toEqual(['report.pdf'])
  expect(await readFile(path)).toEqual(raw)
})

it.each([
  ['a'.repeat(199) + '🙂.txt', 'a'.repeat(199) + '🙂'],
  ['🙂'.repeat(70) + '.txt', '🙂'.repeat(63)],
])('returns a usable path for a long Unicode name', async (name, expected) => {
  const { path } = await actions.upload({ name, data: 'YQ==' }, await context())
  expect(basename(path)).toBe(expected)
  expect(await readdir(dirname(path))).toEqual([basename(path)])
  expect(await readFile(path, 'utf8')).toBe('a')
})

it('removes the upload folder and partial file when writing fails', async () => {
  const ctx = await context()
  const diskFull = Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
  const actualWriteFile = fsPromises.writeFile
  vi.spyOn(fsPromises, 'writeFile').mockImplementationOnce(async (file, _data, options) => {
    await actualWriteFile(file, 'partial', options)
    throw diskFull
  })
  const actualOpen = fsPromises.open
  vi.spyOn(fsPromises, 'open').mockImplementationOnce(async (...args) => {
    const handle = await actualOpen(...args)
    const originalWrite = handle.writeFile.bind(handle)
    handle.writeFile = async () => {
      await originalWrite('partial')
      throw diskFull
    }
    return handle
  })
  syncBuiltinESMExports()
  await expect(
    actions.upload({ name: 'report.pdf', data: Buffer.from('hello').toString('base64') }, ctx),
  ).rejects.toThrow('ENOSPC')
  expect(await readdir(join(ctx.host.home, 'attachments'))).toEqual([])
})

it('refuses a file over 8 MB', async () => {
  const data = Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64')
  await expect(actions.upload({ name: 'big.zip', data }, await context())).rejects.toThrow(
    'Files up to 8 MB attach',
  )
})

it('removes uploads older than 30 days and keeps newer ones', async () => {
  const { host } = await context()
  const now = Date.now()
  const old = `${now - KEPT_MS - 1}-aaaa`
  const fresh = `${now - 1000}-bbbb`
  for (const name of [old, fresh])
    await mkdir(join(host.home, 'attachments', name), { recursive: true })
  await sweep(host.home, now)
  expect(await readdir(join(host.home, 'attachments'))).toEqual([fresh])
})

it('references files in the prompt as lines the transcript reads back as chips', () => {
  const file = {
    name: 'report.pdf',
    size: '1.2 MB',
    mimeType: 'application/pdf',
    path: '/h/attachments/1-a/report.pdf',
  }
  const text = withAttachments('Summarise this', [file])
  expect(text).toBe(
    'Summarise this\n\nAttached file: `report.pdf` (1.2 MB, application/pdf) at `/h/attachments/1-a/report.pdf`',
  )
  expect(splitAttachments(text)).toEqual({ text: 'Summarise this', files: [file] })
  // A merged steer carries one input's lines in the middle.
  expect(splitAttachments(`${text}\nand also this`).files).toEqual([file])
})

it.each([{ split: splitAttachments }, { split: splitTrailingAttachments }])(
  '$split.name round-trips backticks in file references',
  ({ split }) => {
    const file = {
      name: 'my`notes.txt',
      size: '4 B',
      mimeType: 'text/plain',
      path: '/h/my``notes.txt',
    }
    expect(split(withAttachments('Summarise this', [file]))).toEqual({
      text: 'Summarise this',
      files: [file],
    })
  },
)

it('round-trips a filename with a newline in a single attachment line', () => {
  const file = {
    name: 'draft\nnotes.txt',
    size: '4 B',
    mimeType: 'text/plain',
    path: '/h/attachments/1-a/draftnotes.txt',
  }
  const text = withAttachments('Summarise this', [file])
  const expected = { text: 'Summarise this', files: [file] }
  expect([splitAttachments(text), splitTrailingAttachments(text)]).toEqual([expected, expected])
  expect(text.split('\n')).toHaveLength(3)
})
