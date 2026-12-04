import { EventEmitter, getEventListeners, once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { expect, it, vi } from 'vitest'
import { spawnGroup } from '../../../lib/process-group.ts'
import { createTestExtensionHost, temp } from '../../../test/helpers.ts'
import instance from '../server.ts'

vi.mock('../../../lib/git.ts', async (original) => ({
  ...(await original<typeof import('../../../lib/git.ts')>()),
  isolatable: async () => ({ reason: 'No repository' }),
}))
vi.mock('../../../lib/process-group.ts', async (original) => ({
  ...(await original<typeof import('../../../lib/process-group.ts')>()),
  spawnGroup: vi.fn<typeof spawnGroup>(),
}))

async function fixture() {
  const home = await temp('ultimate-preview-start-')
  const userHome = join(home, 'user')
  await mkdir(userHome)
  const extension = instance(
    createTestExtensionHost({
      home,
      userHome,
      ultimateRoot: home,
      projectRoot: join(home, 'project'),
      system: () => ({ process: { url: 'http://127.0.0.1:4747' } }),
      need: () => ({ get: async () => ({ path: join(home, 'project'), state: 'ready' }) }),
      want: () => undefined,
      implement: () => {},
      resource: (_key, create) => create(),
      onClose: () => {},
      onOpen: () => {},
    }),
  )
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null as number | null,
    signalCode: null,
  })
  const tool = extension.tools![0]
  return { child, home, tool }
}

it.each(['ready', 'error', 'exit', 'abort', 'already aborted'] as const)(
  'leaves no startup abort listener when the preview is %s',
  async (outcome) => {
    const { child, home, tool } = await fixture()
    const controller = new AbortController()
    vi.mocked(spawnGroup).mockImplementation(() => {
      if (outcome === 'already aborted') controller.abort(new Error('Start cancelled'))
      return { child } as unknown as ReturnType<typeof spawnGroup>
    })
    const url = 'http://127.0.0.1:40000'
    const output = () => {
      if (outcome === 'ready') child.stdout.write(`Ultimate: ${url}\n`)
      if (outcome === 'error') child.emit('error', new Error('Could not start'))
      if (outcome === 'exit') {
        child.stderr.once('end', () => child.emit('close', 1))
        child.exitCode = 1
        child.emit('exit', 1)
        child.stdout.end(`Ultimate: ${url}\n`)
        child.stderr.end(Buffer.from('😀').subarray(0, 2))
      }
      if (outcome === 'abort') controller.abort(new Error('Start cancelled'))
    }
    const result = await tool.execute(
      { action: 'start', home: join(home, 'preview'), model: null },
      { conversationId: 1, output } as never,
      { ...BACKGROUND_CONTEXT, abortSignal: controller.signal },
    )

    expect(JSON.stringify(result.output)).toContain(
      outcome === 'ready'
        ? url
        : outcome === 'error' || outcome === 'exit'
          ? 'Instance did not become ready'
          : 'Start cancelled',
    )
    expect(JSON.stringify(result.output).includes('�')).toBe(outcome === 'exit')
    expect(getEventListeners(controller.signal, 'abort')).toEqual([])
  },
)

it('decodes each preview stream across chunks and flushes both at EOF', async () => {
  const { child, home, tool } = await fixture()
  vi.mocked(spawnGroup).mockReturnValue({ child } as unknown as ReturnType<typeof spawnGroup>)
  const ready = () => child.stdout.write('Ultimate: http://127.0.0.1:40000\n')
  const api = { conversationId: 1, output: ready } as never
  const start = await tool.execute(
    { action: 'start', home: join(home, 'preview'), model: null },
    api,
    BACKGROUND_CONTEXT,
  )
  const { id } = JSON.parse((start.output![0] as { text: string }).text)
  const emoji = Buffer.from('😀')
  const other = Buffer.from('🚀')
  child.stdout.write(emoji.subarray(0, 2))
  child.stderr.write(other.subarray(0, 2))
  child.stderr.write(other.subarray(2))
  child.stdout.write(emoji.subarray(2))
  const stdoutEnded = once(child.stdout, 'end')
  const stderrEnded = once(child.stderr, 'end')
  child.stdout.end(emoji.subarray(0, 2))
  child.stderr.end(other.subarray(0, 2))
  await stdoutEnded
  await stderrEnded
  const logs = await tool.execute({ action: 'logs', id }, api, BACKGROUND_CONTEXT)
  expect(logs.output).toEqual([
    { type: 'text', text: JSON.stringify('Ultimate: http://127.0.0.1:40000\n🚀😀��') },
  ])
})

it('clips preview log tails without leaving a detached surrogate', async () => {
  const { child, home, tool } = await fixture()
  vi.mocked(spawnGroup).mockReturnValue({ child } as unknown as ReturnType<typeof spawnGroup>)
  const api = {
    conversationId: 1,
    output: () => child.stdout.write('Ultimate: http://127.0.0.1:40000\n'),
  } as never
  const start = await tool.execute(
    { action: 'start', home: join(home, 'preview'), model: null },
    api,
    BACKGROUND_CONTEXT,
  )
  const { id } = JSON.parse((start.output![0] as { text: string }).text)
  const tail = 'x'.repeat(99999)
  child.stdout.write('😀' + tail)
  const logs = await tool.execute({ action: 'logs', id }, api, BACKGROUND_CONTEXT)
  expect((logs.output![0] as { text: string }).text).toBe(JSON.stringify(tail))
})
