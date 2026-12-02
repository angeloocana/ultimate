import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { afterEach, expect, it, vi } from 'vitest'
import { temp } from './helpers.ts'

const hook = vi.hoisted(() => ({
  onRead: undefined as ((path: string) => Promise<string> | undefined) | undefined,
}))

vi.mock('node:fs/promises', async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  return {
    ...actual,
    readFile: (path: Parameters<typeof actual.readFile>[0], options?: never) => {
      if (typeof path === 'string') {
        const intercepted = hook.onRead?.(path)
        if (intercepted) return intercepted
      }
      return actual.readFile(path, options)
    },
  }
})

afterEach(() => {
  hook.onRead = undefined
})

it('keeps agent discovery memo state per reader across reloads and ignores the legacy resource shape', async () => {
  const root = await temp('ultimate-agents-reload-')
  const agentPath = join(root, 'agents/good.md')
  await mkdir(join(root, 'agents'))
  await writeFile(agentPath, '---\nname: good\ndescription: disk\n---\nDo the work.\n')

  const resources = new Map<string, unknown>([[`agents.discovery:${root}`, { snapshots: 0 }]])
  const host = {
    ultimateRoot: root,
    projectRoot: root,
    userHome: root,
    modelRuntime: await ModelRuntime.create(),
    resource: <T>(key: string, create: () => T) =>
      (resources.get(key) ?? resources.set(key, create()).get(key)) as T,
  }

  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let reads = 0
  hook.onRead = (path) => {
    if (path !== agentPath) return undefined
    reads++
    if (reads === 1) {
      entered.resolve()
      return release.promise.then(() => '---\nname: good\ndescription: old reader\n---\nOld.\n')
    }
    return Promise.resolve('---\nname: good\ndescription: new reader\n---\nNew.\n')
  }

  const first = await import('../lib/agents.ts')
  const oldRead = first.agentDefinitions(host)
  await entered.promise

  vi.resetModules()
  const second = await import('../lib/agents.ts')
  expect(second.discoverAgents).not.toBe(first.discoverAgents)

  const fresh = await second.agentDefinitions(host)
  expect(fresh.definitions.map((definition) => definition.description)).toEqual(['new reader'])

  release.resolve()
  const old = await oldRead
  expect(old.definitions.map((definition) => definition.description)).toEqual(['old reader'])

  const afterOld = await second.agentDefinitions(host)
  expect(afterOld.definitions.map((definition) => definition.description)).toEqual(['new reader'])
})
