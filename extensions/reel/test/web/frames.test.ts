import { afterEach, expect, it, vi } from 'vitest'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'

vi.mock('@/sdk/solid', () => ({
  api: {
    history: async () => ({
      entries: [{ id: 1, kind: 'pi.user', images: [{ mimeType: 'image/png', data: 'AA==' }] }],
    }),
  },
}))
vi.mock('../../../../lib/entries.shared.ts', () => ({
  imagesOf: () => [{ mimeType: 'image/png', data: 'AA==' }],
}))

afterEach(() => vi.unstubAllGlobals())

const frameAt = (entry: number) => ({
  conversation: parseConversationId(2),
  entry: parseEntryId(entry),
  image: 0,
  step: 'Screenshot',
  agent: 'worker',
  count: 1,
})

it.each(['allocate', 'draw'])('closes the thumbnail bitmap when %s fails', async (step) => {
  const close = vi.fn<() => void>()
  vi.stubGlobal('createImageBitmap', async () => ({ width: 4, height: 4, close }))
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      constructor() {
        if (step === 'allocate') throw new Error('allocate failed')
      }
      getContext() {
        return {
          drawImage() {
            throw new Error('draw failed')
          },
        }
      }
    },
  )
  const { thumbOf } = await import('../../frames.solid.tsx')
  await expect(thumbOf(frameAt(1))).rejects.toThrow(`${step} failed`)
  expect(close).toHaveBeenCalledOnce()
})

it('keeps a reloaded thumbnail when its evicted first load fails late', async () => {
  const { promise: first, reject } = Promise.withResolvers<Response>()
  const fetches = [first]
  vi.stubGlobal('fetch', () => fetches.shift() ?? new Promise(() => undefined))
  const { thumbOf } = await import('../../frames.solid.tsx')
  const evicted = thumbOf(frameAt(1000))
  for (let entry = 1001; entry <= 1120; entry++) thumbOf(frameAt(entry)).catch(() => undefined)
  const reloaded = thumbOf(frameAt(1000))
  expect(reloaded).not.toBe(evicted)
  reject(new Error('fetch failed'))
  await expect(evicted).rejects.toThrow('fetch failed')
  expect(thumbOf(frameAt(1000))).toBe(reloaded)
})
