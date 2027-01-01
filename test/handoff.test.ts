import { request } from 'node:http'
import { expect, it } from 'vitest'
import { createHandoffs } from '../server/handoff.ts'
import { fixture } from './server-fixture.ts'
import { post } from './helpers.ts'

const served = 'https://mac.example.ts.net:5799'
const page = 'https://mac.example.ts.net:5800'

async function project() {
  const { server } = await fixture(false, {
    plans: `import { defineExtension } from '@earendil-works/pi-durable'
let allowed = true
let reads = 0
export default host => {
  host.access.allow({ origin: '${served}', verify: ({ headers }) => allowed && headers['tailscale-user-login'] === 'viewer' ? { login: 'viewer' } : undefined })
  return defineExtension({ name: 'plans' })
}
export const actions = {
  offer: ({ audience }, { host }) => host.handoff(audience, async () => { reads++; return ['</script><b>SYNTHETIC'] }),
  revoke: () => { allowed = false; return true },
  reads: () => reads,
}`,
  })
  const call = async (action: string, args: unknown = null) =>
    (await post(server, `/api/extensions/plans/actions/${action}`, { args })).data.result
  const open = (grant: string, login?: string) =>
    new Promise<{ status: number; headers: Record<string, unknown>; body: string }>(
      (resolve, reject) => {
        const req = request(
          `${server.url}/?handoff=${grant}`,
          {
            headers: {
              host: new URL(served).host,
              'x-forwarded-for': '100.64.0.2',
              'sec-fetch-site': 'same-site',
              'sec-fetch-mode': 'navigate',
              'sec-fetch-dest': 'iframe',
              ...(login && { 'tailscale-user-login': login }),
            },
          },
          (response) => {
            let body = ''
            response.on('data', (chunk) => (body += chunk))
            response.on('end', () =>
              resolve({ status: response.statusCode!, headers: response.headers, body }),
            )
          },
        )
        req.on('error', reject)
        req.end()
      },
    )
  return {
    offer: () => call('offer', { audience: page }) as Promise<{ grant: string; proof: string }>,
    revoke: () => call('revoke'),
    reads: () => call('reads'),
    open,
  }
}

it('hands a value once, to an admitted viewer and the page it was offered to', async () => {
  const { offer, open, reads } = await project()
  const { grant, proof } = await offer()
  const first = await open(grant, 'viewer')
  expect(first.status).toBe(200)
  expect(first.body).toContain(proof)
  expect(first.body).toContain(JSON.stringify(page))
  expect(first.body).not.toContain('</script><b>')
  expect(first.headers['cache-control']).toBe('no-store')
  expect(first.headers['content-security-policy']).toMatch(
    /^default-src 'none'; script-src 'nonce-[\w-]+'; sandbox allow-scripts; frame-ancestors https:\/\/mac\.example\.ts\.net:5800$/,
  )
  const again = await open(grant, 'viewer')
  expect(again).toMatchObject({ status: 404, body: '' })
  expect(again.headers['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(await reads()).toBe(1)
})

it('never lets a grant stand in for admission, nor outlive a revoked login', async () => {
  const { offer, open, reads, revoke } = await project()
  const { grant } = await offer()
  for (const login of [undefined, 'someone-else'])
    expect(await open(grant, login)).toMatchObject({ status: 403, body: 'Forbidden' })
  await revoke()
  expect(await open(grant, 'viewer')).toMatchObject({ status: 403, body: 'Forbidden' })
  expect(await reads()).toBe(0)
})

it('refuses an expired grant without reading, and an audience that is not one exact origin', async () => {
  let time = 0
  let read = false
  const handoffs = createHandoffs(() => time)
  const { grant } = handoffs.offer(page, async () => (read = true))
  time = 10_000
  let status = 0
  await handoffs.serve(
    { method: 'GET', url: `/?handoff=${grant}` } as never,
    { writeHead: (code: number) => (status = code), end: () => {} } as never,
  )
  expect([status, read]).toEqual([404, false])
  for (const audience of ['*', 'null', `${page}/`, `${page} https:`, 'https://*.ts.net', 'data:,x'])
    expect(() => handoffs.offer(audience, async () => null)).toThrow('exact HTTP origin')
})
