import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import * as update from '../server.ts'
import { needsRestart } from '../../../lib/layers.ts'
import { createTestExtensionHost, removeTemp, temp } from '../../../test/helpers.ts'

it('asks for a restart after a landing that changes the core, the lockfile or a patch', () => {
  expect(needsRestart(['extensions/a.ts', 'server/main.ts'])).toBe(true)
  expect(needsRestart(['extensions/a.ts', 'pnpm-lock.yaml'])).toBe(true)
  // Landings c16450c, 983ad97 and e609be7 changed only this patch: their cards asked for no restart.
  expect(needsRestart(['patches/@earendil-works__pi-claude-code@0.1.0.patch'])).toBe(true)
  expect(needsRestart(['extensions/a.ts', 'docs/pnpm-lock.yaml.md'])).toBe(false)
})

/** The listener with a fake core: `stale` decides, restarts are counted, nothing restarted before. */
function staleLoad(initial: boolean) {
  let stale = initial
  const restarts: number[] = []
  const notices: string[] = []
  const pending: { current?: Promise<void> } = {}
  let last: number | undefined
  const listener = update.restartOnStaleLoad({
    stale: async () => stale,
    restart: async () => {
      restarts.push(1)
      return 'refused'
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
