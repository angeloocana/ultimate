import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it, onTestFinished } from 'vitest'
import type { JsonValue } from '@earendil-works/chord/json'
import { createTestExtensionHost } from '../../../test/helpers.ts'
import { InboxDoc } from '../../inbox/refs.ts'
import { actions, traceSealed } from '../server.ts'

const tailnet = 'https://mac.example.ts.net:4747'
const approved = { conversation: 2, entry: 30 }
const todo = { kind: 'todo', owner: 'ultimate', at: 5 }

function project(
  items: unknown[] = [],
  listed: { name: string; url: string; root: string }[] = [],
) {
  const handed: { audience: string; read: () => Promise<JsonValue> }[] = []
  const host = createTestExtensionHost({
    projectRoot: '/synthetic/here',
    system: () => ({
      process: { url: 'http://127.0.0.1:4747' },
      access: { origins: [tailnet] },
    }),
    projects: async () => listed.map(({ url, root }) => ({ root, running: { url } })),
    invoke: async () => [
      { name: 'here', url: 'http://127.0.0.1:4747', current: true },
      ...listed.map(({ name, url }) => ({ name, url, current: false, busy: 3, tailnetPort: 4750 })),
    ],
    doc: (kind: string) => (kind === InboxDoc.kind ? {} : undefined),
    harness: () => ({ snapshot: async () => ({ next: 9, items }) }),
    handoff: (audience: string, read: () => Promise<JsonValue>) => {
      handed.push({ audience, read })
      return { grant: 'g', proof: 'p' }
    },
  })
  const ctx = { host, signal: new AbortController().signal } as never
  return {
    handed,
    ask: async (audience: string) => actions.ask({ audience }, ctx),
    offer: async (args: JsonValue) => actions.offer(args, ctx),
  }
}

it('offers only open @ultimate to-dos, with the fields a plan shows', async () => {
  const { offer, handed } = project([
    { ...todo, id: 1, text: 'Approved', approved, conversation: 77, due: '2030-01-01' },
    { ...todo, id: 2, text: 'Held', hold: 'a decision', priority: 'high' },
    { ...todo, id: 3, text: 'Done', done: 6 },
    { ...todo, id: 4, text: 'For the user', owner: 'user' },
    { ...todo, id: 5, text: 'A failed run', kind: 'failure' },
  ])
  await offer({ root: '/synthetic/here', audience: 'https://mac.example.ts.net:4750' })
  expect(await handed[0].read()).toEqual([
    { id: 1, text: 'Approved', at: 5, priority: 'normal', approved },
    { id: 2, text: 'Held', at: 5, priority: 'high', hold: 'a decision' },
  ])
  expect(traceSealed).toBe(true)
})

it('offers nothing in the name of another project or to a page of another machine', async () => {
  const { offer, handed } = project()
  await expect(offer({ root: '/synthetic/other', audience: tailnet })).rejects.toThrow(
    'Another project runs here now',
  )
  for (const audience of [
    'https://elsewhere.example.ts.net:4747',
    'http://mac.example.ts.net:4747',
    'https://evil.example',
    'http://localhost.evil.example',
  ])
    await expect(offer({ root: '/synthetic/here', audience })).rejects.toThrow('this machine')
  expect(handed).toEqual([])
})

it('asks every other project for its own page only, and keeps one that gives no grant without it', async () => {
  const asked: unknown[] = []
  const serve = async (status: number, answer: unknown) => {
    const server = createServer((request, response) => {
      let body = ''
      request.on('data', (chunk: Buffer) => (body += chunk))
      request.on('end', () => {
        asked.push(JSON.parse(body).args)
        response.writeHead(status).end(JSON.stringify(answer))
      })
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    onTestFinished(() => void server.close())
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }
  const listed = [
    {
      name: 'app',
      root: '/synthetic/a',
      url: await serve(200, { result: { grant: 'g1', proof: 'p1', todos: ['never passed on'] } }),
    },
    {
      name: 'app',
      root: '/synthetic/b',
      url: await serve(404, { error: 'Unknown action work/offer' }),
    },
    { name: 'malformed', root: '/synthetic/d', url: await serve(200, { result: { grant: 'g' } }) },
    { name: 'stopped', root: '/synthetic/c', url: 'http://127.0.0.1:1' },
  ]
  const { ask } = project([], listed)
  const row = (at: number) => ({ name: listed[at].name, url: listed[at].url, tailnetPort: 4750 })
  expect(await ask(tailnet)).toEqual([
    { project: row(0), offer: { grant: 'g1', proof: 'p1' } },
    { project: row(1) },
    { project: row(2) },
    { project: row(3) },
  ])
  expect(asked).toEqual(
    expect.arrayContaining([
      { root: '/synthetic/a', audience: tailnet },
      { root: '/synthetic/b', audience: tailnet },
    ]),
  )
  await expect(ask('http://ultimate.localhost:4747')).resolves.toHaveLength(4)
  for (const other of ['http://127.0.0.1:4748', 'https://mac.example.ts.net:4750', '*'])
    await expect(ask(other)).rejects.toThrow('a page of this server')
})
