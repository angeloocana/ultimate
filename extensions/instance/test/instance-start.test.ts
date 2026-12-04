import { EventEmitter, getEventListeners } from 'node:events'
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

it.each(['ready', 'error', 'exit', 'abort', 'already aborted'] as const)(
  'leaves no startup abort listener when the preview is %s',
  async (outcome) => {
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
    const controller = new AbortController()
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough() })
    vi.mocked(spawnGroup).mockImplementation(() => {
      if (outcome === 'already aborted') controller.abort(new Error('Start cancelled'))
      return { child } as unknown as ReturnType<typeof spawnGroup>
    })
    const url = 'http://127.0.0.1:40000'
    const output = () => {
      if (outcome === 'ready') child.stdout.write(`Ultimate: ${url}\n`)
      if (outcome === 'error') child.emit('error', new Error('Could not start'))
      if (outcome === 'exit') child.emit('exit', 1)
      if (outcome === 'abort') controller.abort(new Error('Start cancelled'))
    }
    const result = await extension.tools![0].execute(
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
    expect(getEventListeners(controller.signal, 'abort')).toEqual([])
  },
)
