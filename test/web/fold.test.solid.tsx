import { flush } from 'solid-js'
import { afterEach, expect, it, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from './fake-source.ts'
import { renderSolid } from './solid-dom-setup.ts'

vi.mock('../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../web/src/sdk/store.ts')
  const { createApi } = await import('../../web/src/sdk/api.ts')
  const { createReads } = await import('../../web/src/sdk/reads.ts')
  const { createUiState } = await import('../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../web/src/sdk/registry.ts')
  const { answerReadsWith } = await import('./fake-source.ts')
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

import { readFold, writeFold } from '../../web/src/app/fold-state.ts'
import { Fold } from '../../web/src/app/fold.solid.tsx'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('opens and closes a Fold when localStorage is full or blocked', () => {
  const full = {
    getItem: () => null,
    setItem: () => {
      throw new DOMException('quota', 'QuotaExceededError')
    },
    removeItem: () => {},
  }
  vi.stubGlobal('localStorage', full)
  const page = renderSolid(() => (
    <Fold always card="card-1" label="Toggle details" summary={<span>Details</span>}>
      <p data-body>Fold body</p>
    </Fold>
  ))
  const trigger = page.querySelector<HTMLButtonElement>('button[aria-label="Toggle details"]')!
  expect(page.querySelector('[data-body]')).toBeNull()
  expect(() => trigger.click()).not.toThrow()
  flush()
  expect(page.querySelector('[data-fold="open"]')).not.toBeNull()
  expect(page.querySelector('[data-body]')?.textContent).toBe('Fold body')

  expect(() => trigger.click()).not.toThrow()
  flush()
  expect(page.querySelector('[data-fold="closed"]')).not.toBeNull()
  expect(page.querySelector('[data-body]')).toBeNull()

  const blocked = {
    getItem: () => {
      throw new DOMException('denied', 'SecurityError')
    },
    setItem: () => {
      throw new DOMException('denied', 'SecurityError')
    },
    removeItem: () => {
      throw new DOMException('denied', 'SecurityError')
    },
  }
  vi.stubGlobal('localStorage', blocked)
  const pageBlocked = renderSolid(() => (
    <Fold always card="card-2" label="Toggle blocked" summary={<span>Blocked</span>}>
      <p data-body-blocked>Blocked body</p>
    </Fold>
  ))
  const blockedTrigger = pageBlocked.querySelector<HTMLButtonElement>(
    'button[aria-label="Toggle blocked"]',
  )!
  expect(() => blockedTrigger.click()).not.toThrow()
  flush()
  expect(pageBlocked.querySelector('[data-body-blocked]')?.textContent).toBe('Blocked body')
})

it('remembers fold state in memory via readFold/writeFold when localStorage is full or blocked', () => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {
      throw new DOMException('quota', 'QuotaExceededError')
    },
    removeItem: () => {},
  })
  expect(readFold('ultimate.fold.1.between:a')).toBe(false)
  writeFold('ultimate.fold.1.between:a', true)
  expect(readFold('ultimate.fold.1.between:a')).toBe(true)
  writeFold('ultimate.fold.1.between:a', false)
  expect(readFold('ultimate.fold.1.between:a')).toBe(false)
})
