import { afterEach, expect, it, vi } from 'vitest'
import { postAction } from '../lib/remote.ts'

const target = { url: 'http://peer.test:4747', label: 'my-app on peer' }
const answer = (body: string, status = 200) =>
  vi.stubGlobal('fetch', async () => new Response(body, { status }))

afterEach(() => vi.unstubAllGlobals())

it('refuses a malformed remote URL by naming the target', async () => {
  await expect(
    postAction({ url: 'not a url', label: 'my-app on peer' }, 'x', 'y', null),
  ).rejects.toThrow('my-app on peer has an invalid URL "not a url"')
})

it('posts to the API path when the remote URL ends in a slash', async () => {
  const urls: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url)
    return new Response('{"result":1}')
  })
  await postAction({ ...target, url: 'http://peer.test:4747/' }, 'messages', 'remote', null)
  expect(urls).toEqual(['http://peer.test:4747/api/extensions/messages/actions/remote'])
})

it('returns the result of a JSON object and rejects any other answer', async () => {
  answer('{"result":7}')
  expect(await postAction(target, 'x', 'y', null)).toBe(7)
  answer('<html>proxy</html>')
  await expect(postAction(target, 'x', 'y', null)).rejects.toThrow(
    'my-app on peer answered without a JSON object: <html>proxy</html>',
  )
  answer('null')
  await expect(postAction(target, 'x', 'y', null)).rejects.toThrow('without a JSON object')
  answer('{"error":"Unknown action"}', 404)
  await expect(postAction(target, 'x', 'y', null)).rejects.toThrow('my-app on peer: Unknown action')
  answer('Bad gateway', 502)
  await expect(postAction(target, 'x', 'y', null)).rejects.toThrow('my-app on peer: Bad gateway')
})

it.each([200, 502])(
  'keeps whole characters in a non-JSON remote reply (HTTP %i)',
  async (status) => {
    const prefix = 'a'.repeat(199)
    answer(`${prefix}😀`, status)
    const lead = status === 200 ? 'my-app on peer answered without a JSON object' : 'my-app on peer'
    await expect(postAction(target, 'x', 'y', null)).rejects.toHaveProperty(
      'message',
      `${lead}: ${prefix}`,
    )
  },
)
