import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test, vi } from 'vitest'
import { createWeb, webFacets } from '../server/web.ts'
import type { WebBuildRequest } from '../server/web-build.ts'
import * as jsonFile from '../lib/json-file.ts'
import { fakeWatcher, temp, until } from './helpers.ts'

const build = vi.hoisted(() => vi.fn<typeof import('../lib/exec.ts').exec>())
vi.mock('../lib/exec.ts', async (original) => ({
  ...(await original<typeof import('../lib/exec.ts')>()),
  exec: build,
}))

afterEach(() => {
  build.mockReset()
  vi.useRealTimers()
})

test('a settings save rebuilds the web UI only when it changes which extensions are on', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ultimate-web-settings-')))
  const userHome = join(root, 'home')
  const settingsFile = join(userHome, '.ultimate/settings.json')
  await mkdir(join(userHome, '.ultimate'), { recursive: true })
  await mkdir(join(root, 'project'))
  await writeFile(settingsFile, JSON.stringify({ fast: false }))
  const ultimateRoot = fileURLToPath(new URL('..', import.meta.url)).slice(0, -1)
  const projectRoot = join(root, 'project')
  await mkdir(join(root, 'state/web'), { recursive: true })
  await writeFile(
    join(root, 'state/web/manifest.json'),
    JSON.stringify({
      id: 'built',
      at: Date.now(),
      inputs: [],
      facets: await webFacets(ultimateRoot, projectRoot, userHome),
      trusted: false,
      broken: [],
      retired: {},
    }),
  )
  const watcher = fakeWatcher()
  const rebuildRequested = vi.fn<() => number>(() => 0)
  const web = await createWeb({
    ultimateRoot,
    projectRoot,
    userHome,
    home: join(root, 'state'),
    watch: watcher.watch,
    before: async () => {},
    held: () => false,
    pages: rebuildRequested,
    changed: () => {},
    notice: (message) => expect.fail(message),
  })
  const save = async (settings: object) => {
    await writeFile(settingsFile, JSON.stringify(settings))
    await watcher.change(settingsFile)
  }

  await save({ fast: true, model: 'other/model' })
  expect(rebuildRequested).not.toHaveBeenCalled()

  await save({ fast: true, extensions: { enable: ['sounds'] } })
  expect(rebuildRequested).toHaveBeenCalledOnce()
  await web.close()
})

test('rebuilds when the settings a build read go back to the published set before it publishes', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ultimate-web-settings-race-')))
  const userHome = join(root, 'home')
  const settingsFile = join(userHome, '.ultimate/settings.json')
  await mkdir(join(userHome, '.ultimate'), { recursive: true })
  await mkdir(join(root, 'project'))
  const ultimateRoot = fileURLToPath(new URL('..', import.meta.url)).slice(0, -1)
  const projectRoot = join(root, 'project')
  const published = {}
  const other = { extensions: { enable: ['sounds'] } }
  await writeFile(settingsFile, JSON.stringify(published))
  const publishedFacets = await webFacets(ultimateRoot, projectRoot, userHome)
  await writeFile(settingsFile, JSON.stringify(other))
  const otherFacets = await webFacets(ultimateRoot, projectRoot, userHome)
  expect(otherFacets).not.toEqual(publishedFacets)
  await writeFile(settingsFile, JSON.stringify(published))
  await mkdir(join(root, 'state/web'), { recursive: true })
  await writeFile(
    join(root, 'state/web/manifest.json'),
    JSON.stringify({
      id: 'published',
      at: Date.now(),
      inputs: [],
      facets: publishedFacets,
      trusted: false,
      broken: [],
      retired: {},
    }),
  )
  let started: (() => void) | undefined
  let finish: (() => void) | undefined
  const buildStarted = new Promise<void>((resolve) => (started = resolve))
  const buildReleased = new Promise<void>((resolve) => (finish = resolve))
  let builds = 0
  build.mockImplementation(async (_command, args = []) => {
    const request = JSON.parse(args[1]) as WebBuildRequest
    builds++
    const current = builds
    if (current === 1) {
      started!()
      await buildReleased
    }
    await mkdir(request.outDir, { recursive: true })
    await writeFile(join(request.outDir, 'index.html'), `<head></head>build ${current}`)
    await writeFile(request.resultFile, JSON.stringify({ inputs: [] }))
    return { stdout: '', stderr: '' }
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const watcher = fakeWatcher()
  const web = await createWeb({
    ultimateRoot,
    projectRoot,
    userHome,
    home: join(root, 'state'),
    watch: watcher.watch,
    before: async () => {},
    held: () => false,
    pages: () => 1,
    changed: () => {},
    notice: (message) => expect.fail(message),
  })
  const save = async (settings: object) => {
    await writeFile(settingsFile, JSON.stringify(settings))
    await watcher.change(settingsFile)
  }
  try {
    await save(other)
    await until(
      () => builds === 1,
      1000,
      () => vi.advanceTimersByTimeAsync(150),
    )
    await buildStarted
    await save(published)
    finish!()
    await until(
      () => !web.info().building,
      1000,
      () => vi.advanceTimersByTimeAsync(150),
    )
    const manifest = JSON.parse(await readFile(join(root, 'state/web/manifest.json'), 'utf8'))
    expect(manifest.facets).toEqual(publishedFacets)
  } finally {
    finish?.()
    await web.close()
  }
})

test('keeps the published bundle if the core is held during the manifest write', async () => {
  const root = await temp('ultimate-web-hold-')
  const home = join(root, 'state')
  const manifest = join(home, 'web/manifest.json')
  let held = false
  let html = '<head></head>current'
  build.mockImplementation(async (_command, args = []) => {
    const request = JSON.parse(args[1]) as WebBuildRequest
    await mkdir(request.outDir, { recursive: true })
    await writeFile(join(request.outDir, 'index.html'), html)
    await writeFile(request.resultFile, JSON.stringify({ inputs: [] }))
    return { stdout: '', stderr: '' }
  })
  const web = await createWeb({
    ultimateRoot: root,
    projectRoot: root,
    userHome: join(root, 'user'),
    home,
    watch: () => () => {},
    before: async () => {},
    held: () => held,
    pages: () => 1,
    changed: () => {},
    notice: (message) => expect.fail(message),
  })
  const write = jsonFile.writeTextAtomically
  const publish = vi.spyOn(jsonFile, 'writeTextAtomically')
  try {
    await web.rebuild()
    const current = web.info().id
    const persisted = await readFile(manifest, 'utf8')
    expect(current).toBe(JSON.parse(persisted).id)

    publish.mockImplementationOnce(async (...args) => {
      const writing = write(...args)
      held = true
      await writing
    })
    html = '<head></head>next'
    await web.rebuild()

    expect(held).toBe(true)
    expect(web.info().id).toBe(current)
    expect(await readFile(manifest, 'utf8')).toBe(persisted)
  } finally {
    publish.mockRestore()
    await web.close()
  }
})

test('launches no build child when the core hold starts before exec in buildOnce', async () => {
  const root = await temp('ultimate-web-hold-before-exec-')
  const home = join(root, 'state')
  let held = false
  build.mockImplementation(async () => {
    throw new Error('exec should not be called while held')
  })
  const web = await createWeb({
    ultimateRoot: root,
    projectRoot: root,
    userHome: join(root, 'user'),
    home,
    watch: () => () => {},
    before: async () => {},
    held: () => held,
    pages: () => 1,
    changed: () => {
      held = true
    },
    notice: (message) => expect.fail(message),
  })
  try {
    await web.rebuild()
    expect(held).toBe(true)
    expect(build).not.toHaveBeenCalled()
    expect(web.info().building).toBeUndefined()
  } finally {
    await web.close()
  }
})

test('fails the web build when web/public cannot be listed for a reason other than ENOENT', async () => {
  const root = await temp('ultimate-web-public-')
  const home = join(root, 'state')
  await mkdir(join(root, 'web'), { recursive: true })
  await writeFile(join(root, 'web/public'), 'not a directory')
  build.mockImplementation(async (_command, args = []) => {
    const request = JSON.parse(args[1]) as WebBuildRequest
    await mkdir(request.outDir, { recursive: true })
    await writeFile(join(request.outDir, 'index.html'), '<head></head>built')
    await writeFile(request.resultFile, JSON.stringify({ inputs: [] }))
    return { stdout: '', stderr: '' }
  })
  const notices: string[] = []
  const web = await createWeb({
    ultimateRoot: root,
    projectRoot: root,
    userHome: join(root, 'user'),
    home,
    watch: () => () => {},
    before: async () => {},
    held: () => false,
    pages: () => 1,
    changed: () => {},
    notice: (message) => notices.push(message),
  })
  try {
    await web.rebuild()
    expect(web.info().id).toBe('')
    expect(web.info().error).toMatch(/^The web UI did not build:.*ENOTDIR/)
    expect(notices).toEqual([expect.stringMatching(/^The web UI did not build:.*ENOTDIR/)])
    expect(await readdir(join(home, 'web'))).toEqual(['next'])

    await rm(join(root, 'web/public'))
    await web.rebuild()
    expect(web.info().id).not.toBe('')
    expect(web.info().error).toBeUndefined()
  } finally {
    await web.close()
  }
})
