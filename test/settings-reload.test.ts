import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import { fauxServer, linkDependencies, temp, until } from './helpers.ts'

const servers: Awaited<ReturnType<typeof fauxServer>>[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
  Reflect.deleteProperty(globalThis, 'testSettingsLoads')
})

const source = `
import { defineExtension } from '@earendil-works/pi-durable'
export const reloadOnSettings = true
import { readFileSync } from 'node:fs'
export default (host) => {
  if (JSON.parse(readFileSync(host.userHome + '/.ultimate/settings.json', 'utf8')).broken)
    throw new Error('broken settings')
  globalThis.testSettingsLoads = (globalThis.testSettingsLoads ?? 0) + 1
  return defineExtension({ name: 'counted' })
}
export const actions = {
  reload: (_, { host }) => host.reloadExtensions(),
  trust: (_, { host }) => host.setProjectDecision(false),
}`

// One settings write reaches the loader several times (the root watcher's "appeared", Vite's change, a late FSEvents
// echo); each reinstalled every reloadOnSettings extension, so tailscale tore its Serve mapping down twice.
it('reinstalls a reloadOnSettings extension once per settings change, and on every forced reload', async () => {
  const root = await temp('ultimate-settings-reload-')
  await linkDependencies(root)
  await mkdir(join(root, 'web'))
  await writeFile(join(root, 'package.json'), '{"type":"module"}\n')
  await writeFile(
    join(root, 'vite.config.ts'),
    "export default { root: 'web', optimizeDeps: { noDiscovery: true }, server: { watch: { useFsEvents: false, usePolling: false } } }",
  )
  await mkdir(join(root, 'extensions/counted'), { recursive: true })
  await writeFile(join(root, 'extensions/counted/server.ts'), source)
  const home = await temp()
  const settings = join(home, '.ultimate/settings.json')
  await mkdir(join(home, '.ultimate'))
  await writeFile(settings, '{}')
  const server = await fauxServer({ ultimateRoot: root, home, userHome: home })
  servers.push(server)
  const loads = () => (globalThis as { testSettingsLoads?: number }).testSettingsLoads ?? 0
  const reload = () =>
    server.extensions.invoke('counted', 'reload', null, new AbortController().signal)
  expect(loads()).toBe(1)

  await writeFile(settings, '{"touched":1}')
  server.vite.watcher.emit('change', settings)
  server.vite.watcher.emit('change', settings)
  await until(() => loads() === 2)
  await reload()
  expect(loads()).toBe(3)
  await writeFile(settings, '{"touched":2}')
  server.vite.watcher.emit('change', settings)
  await until(() => loads() === 4)
  server.vite.watcher.emit('change', settings)
  await reload()
  expect(loads()).toBe(5)
  await server.extensions.invoke('counted', 'trust', null, new AbortController().signal)
  expect(loads()).toBe(6)

  // Trust without a project settings file leaves the settings contents alone, yet residents follow it.
  new ProjectTrustStore(join(home, '.ultimate')).set(root, true)
  server.vite.watcher.emit('change', join(home, '.ultimate/trust.json'))
  await until(() => loads() === 7)

  // A failed install keeps the old facet; restoring the settings it was installed with reinstalls it.
  const info = () => server.extensions.info().find((entry) => entry.name === 'counted')!
  await writeFile(settings, '{"broken":true}')
  server.vite.watcher.emit('change', settings)
  await until(() => info().server?.error !== undefined)
  await writeFile(settings, '{"touched":2}')
  server.vite.watcher.emit('change', settings)
  await until(() => loads() === 8)
  expect(info().server?.error).toBeUndefined()
})
