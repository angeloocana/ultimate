import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import type { ConversationId } from '@earendil-works/pi-durable'

const voice = vi.hoisted(() => ({
  arrive: undefined as unknown as (providers: unknown[]) => void,
  choose: undefined as unknown as (provider: string) => void,
  spoken: [] as { provider: string; resolve: (src: string) => void }[],
}))
vi.mock('../../../speech/ui.solid.tsx', async () => {
  const { createSignal } = await import('solid-js')
  const [providers, setProviders] = createSignal<unknown[]>([])
  const [chosen, setChosen] = createSignal({ provider: 'first', id: 'a' })
  voice.arrive = (next) => setProviders(() => next)
  voice.choose = (provider) => setChosen({ provider, id: 'a' })
  return {
    SYSTEM: 'system',
    voices: {
      providers,
      known: () => providers().length > 0,
      chosen,
      speak: (_text: string, { provider }: { provider: string }) =>
        new Promise<string>((resolve) => voice.spoken.push({ provider, resolve })),
      warm: async () => ({}),
    },
  }
})
vi.mock('@/sdk/solid', async () => {
  const { createSignal } = await import('solid-js')
  return {
    api: { action: async () => ({ sections: 1, spoken: 'Hello there.' }) },
    errorMessage: String,
    ROOT: 1,
    useUiState: (_key: string, initial: unknown) => createSignal<unknown>(initial),
  }
})

let inGesture = false
const allowed = new WeakSet<HTMLMediaElement>()
const heard: string[] = []
vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (
  this: HTMLMediaElement,
) {
  if (!inGesture && !allowed.has(this))
    throw Object.assign(new Error('No gesture'), { name: 'NotAllowedError' })
  allowed.add(this)
  heard.push(this.src)
})
const gesture = (act: () => void) => {
  inGesture = true
  act()
  inGesture = false
}

const { read, stop, current } = await import('../../player.solid.tsx')
const provider = (id: string) => ({
  id,
  label: id,
  ready: true,
  slots: 3,
  voices: [{ id: 'a', label: 'a' }],
})

it('one tap on Read aloud lets the chosen voice play once its provider loads, and another provider chosen later', async () => {
  gesture(() => read(5 as ConversationId, 1, 'Hello there.'))
  expect(heard).toEqual([expect.stringMatching(/^data:audio\/wav/)])

  await vi.waitFor(() => expect(voice.spoken).toHaveLength(1))
  voice.arrive([provider('first'), provider('second')])
  flush()
  await vi.waitFor(() => expect(voice.spoken).toHaveLength(2))
  voice.spoken[1].resolve('data:first')
  await vi.waitFor(() => expect(heard).toHaveLength(2))
  expect(heard[1]).toBe('data:first')
  expect(current()).toMatchObject({ status: 'playing', blocked: false })

  voice.choose('second')
  flush()
  await vi.waitFor(() => expect(voice.spoken.at(-1)!.provider).toBe('second'))
  voice.spoken.at(-1)!.resolve('data:second')
  await vi.waitFor(() => expect(heard.at(-1)).toBe('data:second'))
  expect(current()).toMatchObject({ status: 'playing', blocked: false })
  stop()
})

it('▶ after a read that no tap started unlocks the voice it still has to load', async () => {
  heard.length = 0
  voice.spoken.length = 0
  vi.resetModules()
  const fresh = await import('../../player.solid.tsx')
  voice.arrive([provider('first')])
  voice.choose('first')
  flush()
  fresh.read(5 as ConversationId, 2, 'Hello there.')
  await vi.waitFor(() => expect(voice.spoken).toHaveLength(1))
  voice.spoken[0].resolve('data:first')
  await vi.waitFor(() => expect(fresh.current()).toMatchObject({ status: 'paused', blocked: true }))
  expect(heard).toEqual([])
  gesture(() => fresh.resume())
  expect(heard).toEqual([expect.stringMatching(/^data:audio\/wav/)])
  await vi.waitFor(() => expect(heard.at(-1)).toBe('data:first'))
  expect(fresh.current()).toMatchObject({ status: 'playing', blocked: false })
  fresh.stop()
})
