import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { familiesView } from '../families.ts'
import { temp } from '../../../test/helpers.ts'

it('reports a malformed user settings.json through host.notice and errors without duplicating the path', async () => {
  const userHome = await temp('ultimate-families-bad-settings-')
  const projectRoot = join(userHome, 'project')
  const ultimateRoot = join(userHome, 'ultimate')
  await mkdir(projectRoot, { recursive: true })
  await mkdir(join(ultimateRoot, 'agents'), { recursive: true })
  const resources = new Map<string, unknown>()
  const notices: string[] = []
  const host = {
    userHome,
    projectRoot,
    ultimateRoot,
    projectSettings: async () => ({}),
    settings: {
      getDefaultProvider: () => undefined,
      getDefaultModel: () => undefined,
      getDefaultThinkingLevel: () => 'medium',
    },
    modelRuntime: { getAvailableSnapshot: () => [] },
    notice: (message: string) => notices.push(message),
    resource: <T>(key: string, create: () => T) => {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key) as T
    },
  } as unknown as ExtensionHost

  expect((await familiesView(host)).errors).toEqual([])
  expect(notices).toEqual([])

  const file = join(userHome, '.ultimate/settings.json')
  await mkdir(join(userHome, '.ultimate'), { recursive: true })
  await writeFile(file, '{broken')

  const view = await familiesView(host)
  await familiesView(host)
  expect(view.errors).toEqual([expect.stringContaining(file)])
  expect(view.errors[0].indexOf(file)).toBe(view.errors[0].lastIndexOf(file))
  expect(notices).toEqual([expect.stringContaining(file)])
})
