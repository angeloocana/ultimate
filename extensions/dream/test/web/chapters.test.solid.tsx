import { flush } from 'solid-js'
import { afterEach, expect, it, vi } from 'vitest'
import type { SystemInfo } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  asleepError: Object.assign(new Error('cut off'), { status: 0 }),
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const pageFetch = answerReadsWith(async (input, init) => {
    const path = input as string
    if (path === '/api/extensions/dream/actions/chapters')
      return Response.json({
        result: {
          active: 'one',
          newest: 'one',
          number: 1,
          chapters: [{ name: 'one', number: 1 }],
        },
      })
    if (path === '/api/extensions/dream/actions/asleep') throw harness.asleepError
    if (path === '/api/extensions/dream/actions/switch')
      return new Response('reset', { status: 409 })
    return harness.server?.handle(path, init) ?? Response.json({ ok: true })
  })
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch: pageFetch,
  })
  const api = createApi(store, { fetch: pageFetch })
  return { store, api, reads: createReads(api, store), uiState: createUiState(undefined) }
})

import { store } from '../../../../web/src/sdk/client.ts'
import { SwitchVeil, fallAsleep, switchChapter, useWakeUp } from '../../chapters.solid.tsx'

harness.server = fakeSubscriptions(harness.sources)

const system = (pid: number): SystemInfo =>
  ({
    process: { pid, generation: 1 },
  }) as SystemInfo

function blockSessionStorage(mode: 'full' | 'blocked') {
  const fail = () => {
    throw new DOMException(mode, mode === 'full' ? 'QuotaExceededError' : 'SecurityError')
  }
  if (mode === 'blocked') {
    vi.stubGlobal('sessionStorage', sessionStorage)
    Object.defineProperty(globalThis, 'sessionStorage', { get: fail, configurable: true })
    return
  }
  const values = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn<Storage['setItem']>(fail),
    removeItem: (key: string) => values.delete(key),
  })
}

afterEach(async () => {
  store.stop()
  vi.unstubAllGlobals()
  await switchChapter('reset', 'reset', 0)
})

it.each(['full', 'blocked'] as const)(
  'reloads after waking from a dream when sessionStorage is %s',
  async (mode) => {
    blockSessionStorage(mode)
    const replace = vi.fn<Location['replace']>()
    vi.stubGlobal('location', { replace })
    store.start()
    const stream = harness.sources.at(-1)!
    stream.open()
    stream.send('system', system(100))

    renderSolid(() => <SwitchVeil />)
    expect(await fallAsleep('Chapter 2 · next', 'next', 100)).toBeUndefined()
    flush()
    expect(replace).not.toHaveBeenCalled()

    stream.send('system', system(200))
    flush()
    expect(replace).toHaveBeenCalledWith('/')
  },
)

it('does not throw in useWakeUp when sessionStorage is blocked', () => {
  blockSessionStorage('blocked')
  const open = vi.fn<() => Promise<void>>(async () => {})
  store.start()
  const stream = harness.sources.at(-1)!
  stream.open()

  const Probe = () => {
    useWakeUp(open)
    return null
  }
  renderSolid(() => <Probe />)
  expect(() => {
    stream.send('system', system(100))
    flush()
  }).not.toThrow()
  expect(open).not.toHaveBeenCalled()
})

it('opens @ultimate in useWakeUp even when sessionStorage.removeItem throws', () => {
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => (key === 'ultimate.dream.wake' ? '1' : null),
    setItem: () => {},
    removeItem: () => {
      throw new DOMException('denied', 'SecurityError')
    },
  })
  const open = vi.fn<() => Promise<void>>(async () => {})
  store.start()
  const stream = harness.sources.at(-1)!
  stream.open()

  const Probe = () => {
    useWakeUp(open)
    return null
  }
  renderSolid(() => <Probe />)
  expect(() => {
    stream.send('system', system(100))
    flush()
  }).not.toThrow()
  expect(open).toHaveBeenCalledOnce()
})
