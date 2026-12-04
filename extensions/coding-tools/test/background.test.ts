import type { ConversationId } from '@earendil-works/pi-durable'
import { readFileSync } from 'node:fs'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { spawnGroup, stopGroup } from '../../../lib/process-group.ts'
import { temp } from '../../../test/helpers.ts'
import { startBackground, stopStarted, sweepEarlierProcesses } from '../background.ts'
import type { Swept } from '../background.ts'

vi.mock('../../../lib/process-group.ts', async (original) => ({
  ...(await original<typeof import('../../../lib/process-group.ts')>()),
  spawnGroup: vi.fn<typeof spawnGroup>(),
  stopGroup: vi.fn<typeof stopGroup>(),
}))

afterEach(() => vi.restoreAllMocks())

const conversation = 7 as ConversationId
const groupDirectory = (home: string) => join(home, 'background', String(conversation))

it('stops later background groups when an earlier pid file is empty', async () => {
  const home = await temp('ultimate-background-')
  const directory = groupDirectory(home)
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'empty.pid'), '')
  const pidFile = join(directory, 'live.pid')
  await writeFile(pidFile, '4242\n')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

  await stopStarted(
    home,
    ['empty', 'live'].map((name) => ({ conversation, name })),
  )

  expect(warn).toHaveBeenCalledWith(expect.stringContaining('empty.pid'), expect.any(Error))
  expect(stopGroup).toHaveBeenCalledWith(4242, { pidFile })
})

it('sweeps and reports earlier background commands despite a corrupt pid file', async () => {
  const home = await temp('ultimate-background-')
  const directory = groupDirectory(home)
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'corrupt.pid'), 'not a pid')
  await writeFile(join(directory, 'corrupt.cmd'), 'pnpm dev')
  const announce = vi.fn<(group: Swept) => Promise<void>>(async () => {})
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

  await sweepEarlierProcesses(home, () => false, announce)

  expect(warn).toHaveBeenCalledWith(expect.stringContaining('corrupt.pid'), expect.any(Error))
  expect(announce).toHaveBeenCalledWith(
    expect.objectContaining({ conversation, pgid: null, command: 'pnpm dev' }),
  )
  expect(await readdir(directory)).toEqual([])
})

it('records the background command before its process group can start', async () => {
  const home = await temp('ultimate-background-')
  const command = 'pnpm dev'
  const failed = new Error('Could not spawn the background command')
  vi.mocked(spawnGroup).mockImplementationOnce((_program, _args, { pidFile }) => {
    expect(readFileSync(pidFile!.replace(/\.pid$/, '.cmd'), 'utf8')).toBe(command)
    throw failed
  })

  await expect(
    startBackground({ home, notice: () => {} }, conversation, home, command),
  ).rejects.toThrow(failed)
})

it('leaves no log or command file when the background command cannot spawn', async () => {
  const home = await temp('ultimate-background-')
  const error = new Error('Could not spawn the background command')
  vi.mocked(spawnGroup).mockImplementationOnce(() => {
    throw error
  })

  await expect(
    startBackground({ home, notice: () => {} }, conversation, home, 'pnpm dev'),
  ).rejects.toThrow(error)
  expect(await readdir(groupDirectory(home))).toEqual([])
})
