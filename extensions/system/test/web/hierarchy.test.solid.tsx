import type { ConversationId } from '@earendil-works/pi-durable'
import { flush } from 'solid-js'
import { afterEach, expect, it, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const server = fakeSubscriptions([])
  const pageFetch = answerReadsWith(
    async (input, init) => server.handle(input as string, init) ?? Response.json({ ok: true }),
  )
  const store = createStore({
    fetch: pageFetch,
    eventSource: (url) => new FakeSource(url),
  })
  const api = createApi(store, { fetch: pageFetch })
  return {
    api,
    store,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

import { LaneTree } from '../../hierarchy.solid.tsx'
import type { Lane } from '../../refs.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('expands folded finished lanes when localStorage is full', () => {
  const now = Date.parse('2026-10-19T12:00:00Z')
  const since = now - 30 * 60_000
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString()
  const lanes: Lane[] = [
    {
      conversation: 1 as ConversationId,
      runs: [{ start: at(25), ok: true, calls: [] }],
    },
    ...[2, 3, 4, 5].map((id) => ({
      conversation: id as ConversationId,
      parent: 1 as ConversationId,
      spawn: { call: `c${id}`, at: at(24 - id) },
      runs: [{ start: at(23 - id), end: at(15 - id), ok: true, calls: [] }],
    })),
  ]

  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {
      throw new DOMException('quota', 'QuotaExceededError')
    },
    removeItem: () => {},
  })

  const page = renderSolid(() => (
    <LaneTree
      lanes={lanes}
      links={[]}
      now={now}
      onFilter={() => {}}
      since={since}
      states={new Map()}
      window="30m"
    />
  ))

  const toggle = page.querySelector<HTMLButtonElement>(
    'button[aria-label="Finished lanes under #1"]',
  )!
  expect(page.querySelector('[data-lane="2"]')).toBeNull()
  expect(() => toggle.click()).not.toThrow()
  flush()
  expect(page.querySelector('[data-lane="2"]')).not.toBeNull()
  expect(page.querySelector('[data-lane="5"]')).not.toBeNull()
})
