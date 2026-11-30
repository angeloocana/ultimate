import { afterEach, expect, it, vi } from 'vitest'
import { thumbnail } from '../../web/src/components/image-resize.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('closes the thumbnail bitmap if the canvas constructor throws', async () => {
  const close = vi.fn<() => void>()
  const failure = new Error('Canvas allocation failed')
  vi.stubGlobal('createImageBitmap', async () => ({ width: 304, height: 112, close }))
  vi.stubGlobal('OffscreenCanvas', function OffscreenCanvas() {
    throw failure
  })

  await expect(thumbnail(new Blob())).rejects.toBe(failure)
  expect(close).toHaveBeenCalledTimes(1)
})
