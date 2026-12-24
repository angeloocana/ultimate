import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { beforeAll, expect, it, vi } from 'vitest'
import { context } from '../../server/harness.ts'
import { extensionGraph } from '../../scripts/deps.ts'
import { defaultOff } from '../../shared/extension-api.ts'
import { fauxServer, removeTemp, temp } from '../helpers.ts'
import { linkServerSource } from '../server-source.ts'

// Each case boots its own server on its own home; a few at a time keep the machine responsive.
vi.setConfig({ maxConcurrency: 6 })

const graph = extensionGraph(resolve('extensions'))
const optional = [...graph].filter(([, entry]) => !entry.core).map(([name]) => name)
const defaultOn = optional.filter((name) => !defaultOff.includes(name))
const core = [...graph].filter(([, entry]) => entry.core).map(([name]) => name)
const enabledByDefault = [...core, ...defaultOn].toSorted()

let source: string
beforeAll(async () => {
  source = await linkServerSource(await temp('ultimate-disable-each-source-'), [...graph.keys()])
})

/** A faux server on the built-ins with `disable` in the user's settings, and what it reports. */
async function boot(disable: readonly string[]) {
  const home = await temp('ultimate-disable-each-')
  await mkdir(join(home, 'project'))
  await mkdir(join(home, '.ultimate'))
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { disable } }),
  )
  const server = await fauxServer({
    ultimateRoot: source,
    projectRoot: join(home, 'project'),
    userHome: home,
    home: join(home, 'state'),
  })
  try {
    const info = server.extensions.info()
    const agent = await server.root.agent(context)
    expect(info.flatMap((entry) => (entry.server?.error ? [entry.name] : []))).toEqual([])
    expect(server.extensions.catalogue().missing).toEqual([])
    return {
      enabled: info.filter((entry) => entry.enabled).map((entry) => entry.name),
      diagnostics: server.system.current().extensionDiagnostics,
      tools: agent.tools.map((tool) => tool.name),
    }
  } finally {
    await server.close()
    await removeTemp(home)
  }
}

it('knows optional extensions and the core tier', () => {
  expect(optional.length).toBeGreaterThan(10)
  expect(core).toEqual(expect.arrayContaining(['conversations', 'subagents', 'workspaces']))
})

/**
 * What turning each required built-in off keeps off with it, in the order reported: each default-on built-in that
 * declares `requires`, with the requirement of its own that is off.
 */
const keptOff: Record<string, [name: string, requires: string][]> = {
  dictation: [['side-chat', 'dictation']],
  inbox: [['work', 'inbox']],
  'page-agent': [['side-chat', 'page-agent']],
  questions: [
    ['inbox', 'questions'],
    ['work', 'inbox'],
  ],
  'read-aloud': [['side-chat', 'read-aloud']],
  system: [['ui', 'system']],
}

it.concurrent.each(defaultOn)('boots cleanly with %s disabled', async (name) => {
  const state = await boot([name])
  const kept = keptOff[name] ?? []
  const off = [name, ...kept.map(([other]) => other)]
  expect(state.enabled.toSorted()).toEqual(enabledByDefault.filter((entry) => !off.includes(entry)))
  expect(state.diagnostics).toEqual(
    kept.map(([other, requires]) => `${other} stays off: it requires ${requires}, which is off`),
  )
  expect(state.tools).toContain('bash')
})

it.concurrent('boots cleanly with all default-off extensions explicitly disabled', async () => {
  const state = await boot(defaultOff)
  expect(state.enabled.toSorted()).toEqual(enabledByDefault)
  expect(state.diagnostics).toEqual([])
  expect(state.tools).toContain('bash')
})

it.concurrent('keeps every core-tier extension enabled when settings disable them all', async () => {
  const state = await boot(core)
  expect(state.enabled).toEqual(expect.arrayContaining(core))
  expect(state.diagnostics.toSorted()).toEqual(
    core
      .map((name) => `${name} is core and stays enabled; extensions.disable ignores it`)
      .toSorted(),
  )
  expect(state.tools).toEqual(expect.arrayContaining(['bash', 'subagent']))
})
