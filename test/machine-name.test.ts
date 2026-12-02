import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { git } from '../lib/git.ts'
import { locate, selfAddress } from '../lib/remote.ts'
import { temp, createTestExtensionHost } from './helpers.ts'

const network = vi.hoisted(() => ({ hostname: 'my-mac' }))

vi.mock('node:os', async (original) => ({
  ...(await original<typeof import('node:os')>()),
  hostname: () => network.hostname,
  platform: () => 'darwin',
}))
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawnSync: () => ({ status: 0, stdout: 'my-mac-local\n' }),
}))

it('keeps answering locally to a stamp made before the network renamed the hostname', async () => {
  const host = createTestExtensionHost({
    userHome: await temp(),
    notice: () => {},
    projects: async () => [{ name: 'my-app', current: true }],
  })
  const { machine } = await selfAddress(host)
  expect(machine).toBe('my-mac-local')
  network.hostname = 'my-mac.local'
  expect(await locate(host, 'my-app', machine)).toEqual({ current: true })
})

it('finds a project by its key while another local checkout has a git config git cannot read', async () => {
  const broken = await temp()
  const app = await temp()
  for (const [root, url] of [
    [broken, 'git@github.com:o/broken.git'],
    [app, 'git@github.com:o/app.git'],
  ]) {
    await git(root, 'init', '-q', '-b', 'main')
    await git(root, 'remote', 'add', 'origin', url)
    await git(
      root,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'a',
    )
  }
  await appendFile(join(broken, '.git/config'), '[broken\n')
  const host = createTestExtensionHost({
    userHome: await temp(),
    notice: () => {},
    projects: async () => [
      { name: 'broken', root: broken, current: false },
      { name: 'app', root: app, current: false, running: { url: 'http://127.0.0.1:1' } },
    ],
  })
  expect(await locate(host, 'github.com/o/app')).toMatchObject({ url: 'http://127.0.0.1:1' })
})
