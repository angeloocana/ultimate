import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import { expect, it } from 'vitest'
import { extensionSettings } from '../lib/extension-settings.ts'
import { temp } from './helpers.ts'

async function fixture(trusted: boolean) {
  const userHome = await temp('ultimate-extension-settings-')
  const projectRoot = join(userHome, 'project')
  await mkdir(join(projectRoot, '.ultimate'), { recursive: true })
  await mkdir(join(userHome, '.ultimate'))
  new ProjectTrustStore(join(userHome, '.ultimate')).set(projectRoot, trusted)
  const write = (where: 'user' | 'project', content: unknown) =>
    writeFile(
      join(where === 'user' ? userHome : projectRoot, '.ultimate/settings.json'),
      typeof content === 'string' ? content : JSON.stringify(content),
    )
  return { userHome, projectRoot, write, read: () => extensionSettings(projectRoot, userHome) }
}

it('layers the project over the user and skips an untrusted project', async () => {
  const trusted = await fixture(true)
  await trusted.write('user', { extensions: { enable: ['a', 'b'] } })
  await trusted.write('project', { extensions: { disable: ['b'], enable: ['c'] } })
  const settings = await trusted.read()
  expect(Object.fromEntries(settings.overrides)).toEqual({ a: true, b: false, c: true })
  expect(Object.fromEntries(settings.layers)).toEqual({ a: 'user', b: 'project', c: 'project' })
  expect(settings.notices).toEqual([])

  const untrusted = await fixture(false)
  await untrusted.write('user', { extensions: { enable: ['a'] } })
  await untrusted.write('project', { extensions: { enable: ['c'] } })
  const skipped = await untrusted.read()
  expect(Object.fromEntries(skipped.overrides)).toEqual({ a: true })
  expect(skipped.contents[1]).toBeNull()
})

it('reports each malformed shape', async () => {
  const { write, read } = await fixture(true)
  for (const [content, notice] of [
    ['[]', 'Settings must be a JSON object'],
    [{ extensions: [] }, 'extensions must be an object'],
    [{ extensions: { enable: ['a', 1] } }, 'extensions.enable must be an array of names'],
    [{ extensions: { disable: 'a' } }, 'extensions.disable must be an array of names'],
  ] as const) {
    await write('user', content)
    expect((await read()).notices).toEqual([expect.stringContaining(notice)])
  }
})

it('keeps the last valid layer of a malformed file and drops it once the file is removed', async () => {
  const { userHome, write, read } = await fixture(true)
  await write('user', { extensions: { enable: ['kept'] } })
  expect(Object.fromEntries((await read()).overrides)).toEqual({ kept: true })

  await write('user', '{ not json')
  const malformed = await read()
  expect(Object.fromEntries(malformed.overrides)).toEqual({ kept: true })
  expect(malformed.notices).toHaveLength(1)

  await rm(join(userHome, '.ultimate/settings.json'))
  const removed = await read()
  expect(removed.overrides.size).toBe(0)
  expect(removed.notices).toEqual([])
})
