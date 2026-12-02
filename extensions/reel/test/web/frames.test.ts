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

it('closes the thumbnail bitmap when drawing it fails', async () => {
  const close = vi.fn<() => void>()
  vi.stubGlobal('createImageBitmap', async () => ({ width: 4, height: 4, close }))
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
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
  const frame = {
    conversation: parseConversationId(2),
    entry: parseEntryId(1),
    image: 0,
    step: 'Screenshot',
    agent: 'worker',
    count: 1,
  }
  await expect(thumbOf(frame)).rejects.toThrow('draw failed')
  expect(close).toHaveBeenCalledOnce()
})
