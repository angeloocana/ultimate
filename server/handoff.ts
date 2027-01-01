import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { JsonValue } from '@earendil-works/chord/json'

const GRANT_MS = 10_000
const script = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c')

export function createHandoffs(now = () => Date.now()) {
  const grants = new Map<
    string,
    { audience: string; proof: string; until: number; read: () => Promise<JsonValue> }
  >()
  return {
    offer(audience: string, read: () => Promise<JsonValue>) {
      const url = URL.parse(audience)
      if (url?.origin !== audience || !/^https?:\/\/[a-z0-9.-]+(:\d+)?$/.test(audience))
        throw new Error('The audience must be the exact HTTP origin of the page that receives it')
      for (const [old, { until }] of grants) if (until <= now()) grants.delete(old)
      const [grant, proof] = [randomUUID(), randomUUID()]
      grants.set(grant, { audience, proof, until: now() + GRANT_MS, read })
      return { grant, proof }
    },
    async serve(request: IncomingMessage, response: ServerResponse) {
      const url = new URL(request.url ?? '/', 'http://localhost')
      const grant = url.searchParams.get('handoff')
      if (request.method !== 'GET' || url.pathname !== '/' || grant === null) return false
      const offered = grants.get(grant)
      grants.delete(grant)
      const valid = offered && offered.until > now() ? offered : undefined
      const message = valid && { proof: valid.proof, value: await valid.read() }
      const nonce = randomUUID()
      response.writeHead(valid ? 200 : 404, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; sandbox allow-scripts; frame-ancestors ${valid?.audience ?? "'none'"}`,
      })
      response.end(
        valid &&
          `<!doctype html><script nonce="${nonce}">parent.postMessage(${script(message)}, ${script(valid.audience)})</script>`,
      )
      return true
    },
  }
}
export type Handoffs = ReturnType<typeof createHandoffs>
