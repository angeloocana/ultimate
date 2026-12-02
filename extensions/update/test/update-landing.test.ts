import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import * as update from '../server.ts'
import { needsRestart } from '../../../lib/layers.ts'
import { createTestExtensionHost, removeTemp, temp, until } from '../../../test/helpers.ts'

it('asks for a restart after a landing that changes the core, the lockfile or a patch', () => {
  expect(needsRestart(['extensions/a.ts', 'server/main.ts'])).toBe(true)
  expect(needsRestart(['extensions/a.ts', 'pnpm-lock.yaml'])).toBe(true)
  // Landings c16450c, 983ad97 and e609be7 changed only this patch: their cards asked for no restart.
  expect(needsRestart(['patches/@earendil-works__pi-claude-code@0.1.0.patch'])).toBe(true)
  expect(needsRestart(['extensions/a.ts', 'docs/pnpm-lock.yaml.md'])).toBe(false)
})

/** The listener with a fake core: `stale` decides, restarts are counted, nothing restarted before. */
function staleLoad(initial: boolean, refusal = 'refused') {
  let stale = initial
  const restarts: number[] = []
  const notices: string[] = []
  const pending: { current?: Promise<void> } = {}
  let last: number | undefined
  const listener = update.restartOnStaleLoad({
    stale: async () => stale,
    restart: async () => {
      restarts.push(1)
      return refusal
    },
    notice: (message) => notices.push(message),
    last: { read: async () => last, write: async (at) => void (last = at) },
    pending,
  })
  return {
    listener,
    restarts,
    notices,
    pending,
    settled: () => pending.current,
  }
}

// Commit ead6ed9 changed server/ with claude-code: it hot-reloaded against the old core ("useSpawn is not a function")
// and stayed broken on every instance until someone restarted it by hand.
it('restarts once when facets fail to load while the core is stale, never while it is current', async () => {
  const stale = staleLoad(true)
  stale.listener('claude-code')
  stale.listener('mcp')
  await stale.settled()
  expect(stale.restarts).toHaveLength(1)
  expect(stale.notices[0]).toBe('Restarting: claude-code failed to load after a core change')
  stale.listener('claude-code')
  await stale.settled()
  expect(stale.restarts).toHaveLength(1)

  const current = staleLoad(false)
  current.listener('claude-code')
  await current.settled()
  expect(current.restarts).toHaveLength(0)
})

const swapRunning = 'A core swap is already in progress (started 3 s ago)'

// Commit dcc3a2ed: every core landing left "Restarting: a landing changed the core", and a second trigger's
// "A core swap is already in progress" refusal showed up as a failed restart.
it('reports a refused stale-load restart, but not a swap already in progress', async () => {
  const running = staleLoad(true, swapRunning)
  running.listener('claude-code')
  await running.settled()
  expect(running.restarts).toHaveLength(1)
  expect(running.notices).toEqual(['Restarting: claude-code failed to load after a core change'])

  const refused = staleLoad(true)
  refused.listener('claude-code')
  await refused.settled()
  expect(refused.notices).toEqual([
    'Restarting: claude-code failed to load after a core change',
    'Automatic restart failed: refused',
  ])
})

it('restarts after a core landing without a notice, reporting only a genuine refusal', async () => {
  const home = await temp('ultimate-update-landing-')
  const notices: string[] = []
  const refusals = [swapRunning, 'refused']
  const restart = vi.fn<() => Promise<string>>(async () => refusals.shift()!)
  let landed!: () => Promise<void>
  let close!: () => Promise<void>
  try {
    update.default(
      createTestExtensionHost({
        home,
        ultimateRoot: home,
        coreChanged: () => true,
        onLoadError: () => {},
        onClose: (callback) => (close = callback),
        onOpen: () => {},
        onBeforeLoad: () => {},
        react: (name, _tokens, handler) => {
          if (name === 'install-landed')
            landed = () => handler(undefined!, undefined!) as Promise<void>
        },
        resource: (_key, create) => create(),
        need: () => ({}),
        want: () => undefined,
        implement: () => {},
        restart,
        notice: (message) => void notices.push(message),
      }),
    )
    await landed()
    await until(async () => restart.mock.calls.length === 1)
    await landed()
    await until(async () => notices.some((notice) => notice.endsWith('refused')))
    expect(notices).toEqual(['Restart after landing failed: refused'])
  } finally {
    await close?.()
    await removeTemp(home)
  }
})

it('reports a corrupt restart cooldown without restarting or replacing it', async () => {
  const home = await temp('ultimate-update-cooldown-')
  const file = join(home, 'update-auto-restart.json')
  const corrupt = '{}'
  const notice = Promise.withResolvers<string>()
  const restart = vi.fn<() => Promise<string>>(async () => 'refused')
  let loadError!: (name: string, error: string) => void
  let close!: () => Promise<void>
  try {
    await writeFile(file, corrupt)
    update.default(
      createTestExtensionHost({
        home,
        coreChanged: () => true,
        onLoadError: (callback) => (loadError = callback),
        onClose: (callback) => (close = callback),
        onOpen: () => {},
        onBeforeLoad: () => {},
        react: () => {},
        resource: (_key, create) => create(),
        need: () => ({}),
        want: () => undefined,
        implement: () => {},
        restart,
        notice: notice.resolve,
      }),
    )
    loadError('claude-code', 'failed to load')
    expect(await notice.promise).toContain('update-auto-restart.json')
    expect(restart).not.toHaveBeenCalled()
    expect(await readFile(file, 'utf8')).toBe(corrupt)
  } finally {
    await close?.()
    await removeTemp(home)
  }
})
