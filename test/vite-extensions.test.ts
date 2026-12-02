import { mkdir, readFile, realpath, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import type { ResolvedConfig } from 'vite-plus'
import { expect, test } from 'vitest'
import { extensionModules } from '../server/vite-extensions.ts'
import { temp } from './helpers.ts'

async function fixture() {
  const root = await realpath(await temp())
  const ultimateRoot = join(root, 'ultimate')
  const projectRoot = join(root, 'project')
  const userHome = join(root, 'home')
  const cacheDir = join(root, 'cache')
  const index = join(ultimateRoot, 'web/src/index.css')
  const sources = join(cacheDir, 'extension-sources.css')
  await mkdir(join(ultimateRoot, 'web/src'), { recursive: true })
  await writeFile(index, '@import "tailwindcss";\n')
  await mkdir(projectRoot)

  const { configResolved, load } = extensionModules(ultimateRoot, projectRoot, userHome)
  if (typeof configResolved !== 'function' || typeof load !== 'function') {
    throw new Error('Expected Vite CSS hooks')
  }
  await configResolved.call(
    {} as ThisParameterType<typeof configResolved>,
    {
      cacheDir,
    } as ResolvedConfig,
  )
  return {
    root,
    projectRoot,
    userHome,
    sources,
    loadCss: () => load.call({} as ThisParameterType<typeof load>, index),
  }
}

test('scans a linked user extension without scanning its tests or an untrusted project', async () => {
  const { root, projectRoot, userHome, sources, loadCss } = await fixture()
  const target = join(root, 'linked extension')
  const userExtensions = join(userHome, '.ultimate/extensions')
  const projectExtensions = join(projectRoot, '.ultimate/extensions')
  await mkdir(join(target, 'test'), { recursive: true })
  await mkdir(userExtensions, { recursive: true })
  await symlink(target, join(userExtensions, 'linked'), 'dir')
  await mkdir(join(projectExtensions, 'untrusted'), { recursive: true })

  await loadCss()
  const css = await readFile(sources, 'utf8')
  expect(css).toContain(`@source ${JSON.stringify(target)};`)
  expect(css).toContain(`@source not ${JSON.stringify(join(target, 'test'))};`)
  expect(css).not.toContain(projectExtensions)
})

test('refreshes the Tailwind import when an extension root appears, not on unchanged loads', async () => {
  const { projectRoot, userHome, sources, loadCss } = await fixture()
  new ProjectTrustStore(join(userHome, '.ultimate')).set(projectRoot, true)
  const projectExtensions = join(projectRoot, '.ultimate/extensions')
  const projectSource = `@source ${JSON.stringify(projectExtensions)};`

  expect(await loadCss()).toContain(`@import ${JSON.stringify(sources)};`)
  expect(await readFile(sources, 'utf8')).not.toContain(projectSource)

  await mkdir(join(projectExtensions, 'new-extension'), { recursive: true })
  await loadCss()
  expect(await readFile(sources, 'utf8')).toContain(projectSource)

  const old = new Date('2000-01-01T00:00:00Z')
  await utimes(sources, old, old)
  await loadCss()
  expect((await stat(sources)).mtimeMs).toBe(old.getTime())
})
