import { mkdir, mkdtemp, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { PassThrough } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, vi } from 'vitest'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import { createWeb, webFacets } from '../server/web.ts'
import type { WebBuildRequest } from '../server/web-build.ts'
import { fakeWatcher, until } from './helpers.ts'

const build = vi.hoisted(() => vi.fn<typeof import('../lib/exec.ts').exec>())
vi.mock('../lib/exec.ts', async (original) => ({
  ...(await original<typeof import('../lib/exec.ts')>()),
  exec: build,
}))

function page(web: Awaited<ReturnType<typeof createWeb>>) {
  return new Promise<string>((resolve, reject) => {
    const response = {
      writeHead: () => response,
      end: (body: string) => resolve(body),
    }
    web
      .handle({ url: '/', headers: {} } as IncomingMessage, response as unknown as ServerResponse)
      .catch(reject)
  })
}

test('repeated stale page loads get the last bundle and start a rebuild without waiting for the debounce', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ultimate-web-stale-')))
  const userHome = join(root, 'home')
  const source = join(root, 'source.ts')
  await mkdir(join(userHome, '.ultimate'), { recursive: true })
  await mkdir(join(root, 'project'))
  await writeFile(source, '')
  const ultimateRoot = fileURLToPath(new URL('..', import.meta.url)).slice(0, -1)
  const releaseRebuild = Promise.withResolvers<void>()
  let builds = 0
  build.mockImplementation(async (_command, args = []) => {
    const request = JSON.parse(args[1]) as WebBuildRequest
    const number = ++builds
    if (number === 2) await releaseRebuild.promise
    await mkdir(request.outDir, { recursive: true })
    await writeFile(join(request.outDir, 'index.html'), `<head></head>build ${number}`)
    await writeFile(request.resultFile, JSON.stringify({ inputs: [source] }))
    return { stdout: '', stderr: '' }
  })
  const watcher = fakeWatcher()
  let held = false
  const web = await createWeb({
    ultimateRoot,
    projectRoot: join(root, 'project'),
    userHome,
    home: join(root, 'state'),
    watch: watcher.watch,
    before: async () => {},
    held: () => held,
    pages: () => 0,
    changed: () => {},
    notice: (message) => expect.fail(message),
  })
  try {
    expect(await page(web)).toContain('build 1')

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    held = true
    await watcher.change(source)
    expect(await page(web)).toContain('build 1')
    expect(web.info().building).toBeUndefined()
    held = false
    expect(await page(web)).toContain('build 1')
    await vi.advanceTimersByTimeAsync(100)
    expect(await page(web)).toContain('build 1')
    expect(web.info().building).toBe(true)

    releaseRebuild.resolve()
    await web.settled()
    expect(await page(web)).toContain('build 2')
  } finally {
    vi.useRealTimers()
    releaseRebuild.resolve()
    await web.close()
  }
})

test('a page load after a trust revoke waits for the rebuild instead of serving the revoked facet', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ultimate-web-revoke-')))
  const userHome = join(root, 'home')
  const projectRoot = join(root, 'project')
  const facet = join(projectRoot, '.ultimate/extensions/my-app/web.solid.tsx')
  const trust = new ProjectTrustStore(join(userHome, '.ultimate'))
  await mkdir(join(userHome, '.ultimate'), { recursive: true })
  await mkdir(join(projectRoot, '.ultimate/extensions/my-app'), { recursive: true })
  await writeFile(facet, 'export default {}')
  trust.set(projectRoot, true)
  const ultimateRoot = fileURLToPath(new URL('..', import.meta.url)).slice(0, -1)
  const releases: (() => void)[] = []
  build.mockImplementation(async (_command, args = []) => {
    const request = JSON.parse(args[1]) as WebBuildRequest
    const facets = await webFacets(ultimateRoot, projectRoot, userHome)
    await new Promise<void>((resolve) => releases.push(resolve))
    await mkdir(request.outDir, { recursive: true })
    await writeFile(join(request.outDir, 'index.html'), `<head></head>${facets.join(' ')}`)
    await writeFile(request.resultFile, JSON.stringify({ inputs: [] }))
    return { stdout: '', stderr: '' }
  })
  const watcher = fakeWatcher()
  const web = await createWeb({
    ultimateRoot,
    projectRoot,
    userHome,
    home: join(root, 'state'),
    watch: watcher.watch,
    before: async () => {},
    held: () => false,
    pages: () => 0,
    changed: () => {},
    notice: (message) => expect.fail(message),
  })
  try {
    const first = page(web)
    await until(() => releases.length === 1)
    releases[0]()
    expect(await first).toContain(facet)

    trust.set(projectRoot, false)
    await watcher.change(join(userHome, '.ultimate/trust.json'))
    const second = page(web)
    await until(() => releases.length === 2)
    releases[1]()
    expect(await second).not.toContain(facet)
  } finally {
    for (const release of releases) release()
    await web.close()
  }
})

function status(web: Awaited<ReturnType<typeof createWeb>>, url: string) {
  return new Promise<number>((resolve, reject) => {
    const response = Object.assign(new PassThrough(), {
      writeHead: (code: number) => {
        resolve(code)
        return response
      },
    })
    response.resume()
    web
      .handle({ url, headers: {} } as IncomingMessage, response as unknown as ServerResponse)
      .catch(reject)
  })
}

// e6c3be3c: an identical rebuild deleted the bundle being served, and a replaced bundle vanished under pages still
// loading its chunks.
test('an identical rebuild keeps its bundle and a replaced bundle stays servable for ten minutes', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ultimate-web-retired-')))
  const userHome = join(root, 'home')
  const source = join(root, 'source.ts')
  const folder = join(root, 'state/web')
  await mkdir(join(userHome, '.ultimate'), { recursive: true })
  await mkdir(join(root, 'project'))
  await writeFile(source, '')
  const ultimateRoot = fileURLToPath(new URL('..', import.meta.url)).slice(0, -1)
  let content = 'a'
  build.mockImplementation(async (_command, args = []) => {
    const request = JSON.parse(args[1]) as WebBuildRequest
    await mkdir(request.outDir, { recursive: true })
    await writeFile(join(request.outDir, 'index.html'), `<head></head>build ${content}`)
    await writeFile(join(request.outDir, `chunk-${content}.js`), content)
    await writeFile(request.resultFile, JSON.stringify({ inputs: [source] }))
    return { stdout: '', stderr: '' }
  })
  const watcher = fakeWatcher()
  const web = await createWeb({
    ultimateRoot,
    projectRoot: join(root, 'project'),
    userHome,
    home: join(root, 'state'),
    watch: watcher.watch,
    before: async () => {},
    held: () => false,
    pages: () => 0,
    changed: () => {},
    notice: (message) => expect.fail(message),
  })
  const rebuild = async () => {
    await watcher.change(source)
    await page(web)
    await web.settled()
  }
  try {
    expect(await page(web)).toContain('build a')
    const first = web.info().id
    const bundles = () => readdir(folder).then((names) => names.filter((n) => !n.includes('.')))
    const served = (await stat(join(folder, first))).ino

    await rebuild()
    expect(web.info().id).toBe(first)
    expect((await stat(join(folder, first))).ino).toBe(served)
    expect(await bundles()).toEqual([first])

    content = 'b'
    await rebuild()
    expect(await page(web)).toContain('build b')
    expect(await status(web, '/chunk-a.js')).toBe(200)

    const later = Date.now() + 10 * 60_000 + 1
    vi.spyOn(Date, 'now').mockReturnValue(later)
    content = 'c'
    await rebuild()
    expect(await status(web, '/chunk-b.js')).toBe(200)
    expect(await status(web, '/chunk-a.js')).toBe(404)
  } finally {
    vi.restoreAllMocks()
    await web.close()
  }
})
