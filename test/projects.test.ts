import type { ConversationId, TaskId } from '@earendil-works/pi-durable'
import { mkdir, readFile, rm, writeFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { attach, fauxServer, post, prepareFauxServer, sourceCopy, temp, until } from './helpers.ts'
import { projects, conversationIndex } from '../server/project.ts'
import { projectHome } from '../lib/project-paths.ts'
import { context } from '../server/harness.ts'

let ultimateRoot: string
beforeAll(async () => {
  ultimateRoot = await sourceCopy(await temp())
})

const servers: Awaited<ReturnType<typeof fauxServer>>[] = []
afterEach(async () => {
  // In parallel, like the other server tests: two closes in a row overran the 5 s hook under load.
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

it('keeps stores local while exposing projects, conversations and live URLs through the host', async () => {
  const userHome = await temp('ultimate-projects-')
  const aRoot = join(userHome, 'a')
  const bRoot = join(userHome, 'b')
  for (const root of [aRoot, bRoot]) {
    await mkdir(join(root, '.ultimate'), { recursive: true })
    // This test observes input-derived titles, not the background summary model.
    await writeFile(
      join(root, '.ultimate/settings.json'),
      JSON.stringify({
        summaryModel: 'unavailable/test',
        ...(root === bRoot ? { name: ' My App ' } : {}),
      }),
    )
  }
  const launch = async (projectRoot: string) => {
    const server = await fauxServer({
      ultimateRoot,
      projectRoot,
      userHome,
      home: projectHome(projectRoot, userHome),
    })
    servers.push(server)
    return server
  }
  const a = await launch(aRoot)
  expect(a.vite.config.cacheDir).toBe(join(a.host.home, 'vite'))
  expect(JSON.parse(await readFile(join(a.host.home, 'project.json'), 'utf8'))).toEqual({
    root: aRoot,
    name: 'a',
    openedAt: expect.any(Number),
  })
  await post(a, '/api/conversations/1/submit', { text: 'A titled conversation' })
  await a.harness.waitForIdle(context)
  const indexPath = join(a.host.home, 'conversations.json')
  await until(async () => {
    try {
      return JSON.parse(await readFile(indexPath, 'utf8'))[0]?.answerAt !== undefined
    } catch {
      return false
    }
  })
  const conversations = JSON.parse(await readFile(indexPath, 'utf8'))
  expect(conversations).toEqual([
    {
      id: 1,
      title: 'A titled conversation',
      cwd: aRoot,
      inputAt: expect.any(Number),
      answerAt: expect.any(Number),
    },
  ])
  await writeFile(
    join(a.host.home, 'ultimate.lock'),
    JSON.stringify({ pid: process.pid, port: a.port, project: aRoot }),
  )
  const b = await launch(bRoot)
  expect(b.vite.config.cacheDir).toBe(join(b.host.home, 'vite'))
  // Capture the actual ExtensionHost via an extension action, not a parallel test API.
  await mkdir(join(bRoot, '.ultimate/extensions/inventory'), { recursive: true })
  await writeFile(
    join(bRoot, '.ultimate/extensions/inventory/server.ts'),
    `export const actions = { list: async (_args, { host }) => host.projects() }; export default { name: 'inventory' }`,
  )
  await until(() =>
    b.extensions
      .info()
      .some((item) => item.name === 'inventory' && item.server?.loadedAt !== undefined),
  )
  const result = await post(b, '/api/extensions/inventory/actions/list', { args: {} })
  expect(result.status).toBe(200)
  expect(result.data.result).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        root: aRoot,
        current: false,
        conversations,
        running: { pid: process.pid, url: a.url },
      }),
      expect.objectContaining({ root: bRoot, name: 'My App', current: true }),
    ]),
  )
  const connection = await attach(b)
  expect(connection.system().project.name).toBe('My App')
  await connection.close()
  expect(b.api.conversations().some((item) => item.title === 'A titled conversation')).toBe(false)
})

it('lists unknown homes and ignores dead locks; skips unchanged index writes and excludes children', async () => {
  const userHome = await temp('ultimate-project-index-')
  const home = join(userHome, '.ultimate/projects/old-home')
  await mkdir(home, { recursive: true })
  await writeFile(join(home, 'ultimate.lock'), JSON.stringify({ pid: 2147483647, port: 4747 }))
  expect(await projects(userHome, home)).toEqual([
    { home, name: 'old-home', current: true, conversations: [] },
  ])
  const corrupt = join(userHome, '.ultimate/projects/corrupt')
  await mkdir(corrupt)
  for (const file of ['project.json', 'conversations.json', 'ultimate.lock'])
    await writeFile(join(corrupt, file), '{invalid JSON')
  expect(await projects(userHome, home)).toEqual([
    { home: corrupt, name: 'corrupt', current: false, conversations: [] },
    { home, name: 'old-home', current: true, conversations: [] },
  ])
  const index = conversationIndex(home)
  const summaries = [
    { id: 1 as ConversationId, cwd: '/a', busy: false },
    { id: 2 as ConversationId, cwd: '/a', busy: false, parentConversationId: 1 as ConversationId },
    { id: 3 as ConversationId, cwd: '/a', busy: false, ownerTaskId: 1 as TaskId },
  ]
  index.update(summaries)
  await index.flush()
  const path = join(home, 'conversations.json')
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual([{ id: 1, cwd: '/a' }])
  const before = (await stat(path)).mtimeMs
  index.update(summaries.map((item) => ({ ...item, busy: true })))
  await index.flush()
  expect((await stat(path)).mtimeMs).toBe(before)
})

it('writes the conversation index again after one write failed', async () => {
  const home = await temp('ultimate-project-index-retry-')
  const path = join(home, 'conversations.json')
  await mkdir(path)
  const index = conversationIndex(home)
  index.update([{ id: 1 as ConversationId, cwd: '/a', busy: false }])
  await expect(index.flush()).rejects.toThrow('conversations.json')
  await rm(path, { recursive: true })
  index.update([{ id: 2 as ConversationId, cwd: '/b', busy: false }])
  await index.flush()
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual([{ id: 2, cwd: '/b' }])
})

it('leaves the project registration of a running owner alone when a second process is refused its home', async () => {
  const userHome = await temp('ultimate-project-owner-')
  const home = join(userHome, 'shared-home')
  const aRoot = join(userHome, 'a')
  const bRoot = join(userHome, 'b')
  for (const root of [aRoot, bRoot]) await mkdir(root, { recursive: true })
  servers.push(await fauxServer({ ultimateRoot, projectRoot: aRoot, userHome, home }))
  const intruder = await prepareFauxServer({
    ultimateRoot,
    projectRoot: bRoot,
    userHome,
    home,
  })
  try {
    await expect(intruder.go()).rejects.toThrow('already owns this storage')
  } finally {
    await intruder.vite.watcher.close()
    await intruder.close()
  }
  expect(JSON.parse(await readFile(join(home, 'project.json'), 'utf8'))).toMatchObject({
    root: aRoot,
  })
})

it('reports malformed project.json and conversations.json through notices while leaving missing files quiet', async () => {
  const userHome = await temp('ultimate-project-corrupt-notice-')
  const root = join(userHome, 'app')
  const home = projectHome(root, userHome)
  await mkdir(join(root, '.ultimate/extensions/inventory'), { recursive: true })
  await writeFile(
    join(root, '.ultimate/extensions/inventory/server.ts'),
    `export const actions = { list: async (_args, { host }) => host.projects() }; export default { name: 'inventory' }`,
  )
  const missing = join(userHome, '.ultimate/projects/empty')
  const corrupt = join(userHome, '.ultimate/projects/corrupt')
  await mkdir(missing, { recursive: true })
  await mkdir(corrupt, { recursive: true })
  const badProject = join(corrupt, 'project.json')
  const badConversations = join(corrupt, 'conversations.json')
  await writeFile(badProject, '{not json')
  await writeFile(badConversations, '[]!')

  const server = await fauxServer({ ultimateRoot, projectRoot: root, userHome, home })
  servers.push(server)
  await until(() =>
    server.extensions
      .info()
      .some((item) => item.name === 'inventory' && item.server?.loadedAt !== undefined),
  )
  const stream = await attach(server)
  try {
    expect(
      (await post(server, '/api/extensions/inventory/actions/list', { args: {} })).status,
    ).toBe(200)
    await until(() => {
      const notices = stream.events
        .filter((event) => event.name === 'notice')
        .map((event) => (event.data as { message?: string }).message ?? '')
      return (
        notices.some((message) => message.includes(badProject)) &&
        notices.some((message) => message.includes(badConversations))
      )
    })
    const before = stream.events.filter((event) => event.name === 'notice').length
    expect(
      (await post(server, '/api/extensions/inventory/actions/list', { args: {} })).status,
    ).toBe(200)
    expect(stream.events.filter((event) => event.name === 'notice')).toHaveLength(before)
  } finally {
    await stream.close()
  }
})
