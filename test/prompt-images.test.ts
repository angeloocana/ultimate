import { expect, it } from 'vitest'
import { maxImageBytes, maxImages } from '../shared/protocol.ts'
import { promptImages } from '../lib/prompt-images.ts'

const png = Buffer.from('png').toString('base64')
const rejects = (value: unknown) => {
  try {
    promptImages(value)
  } catch (error) {
    return { status: (error as { status: number }).status, message: (error as Error).message }
  }
  throw new Error('Expected a rejection')
}

it('turns valid images into image content and treats a missing list as none', () => {
  expect(promptImages(undefined)).toEqual([])
  expect(promptImages([{ data: png, mimeType: 'image/png', extra: 1 }])).toEqual([
    { type: 'image', data: png, mimeType: 'image/png' },
  ])
})

it('rejects a malformed list, entry, type or data', () => {
  expect(rejects('x')).toEqual({ status: 400, message: 'Expected images array' })
  expect(
    rejects(Array.from({ length: maxImages + 1 }, () => ({ data: png, mimeType: 'image/png' }))),
  ).toEqual({
    status: 413,
    message: `At most ${maxImages} images`,
  })
  for (const entry of [null, 'x', []])
    expect(rejects([entry])).toEqual({ status: 400, message: 'Invalid image' })
  for (const entry of [
    { data: png, mimeType: 'image/svg+xml' },
    { data: '', mimeType: 'image/png' },
    { data: 'abc', mimeType: 'image/png' },
    { data: 'ab!=', mimeType: 'image/png' },
  ])
    expect(rejects([entry])).toEqual({
      status: 400,
      message: 'Expected supported image MIME type and base64 data',
    })
})

it('rejects an image over the limit and base64 that does not round-trip', () => {
  const big = Buffer.alloc(maxImageBytes + 1).toString('base64')
  expect(rejects([{ data: big, mimeType: 'image/png' }])).toEqual({
    status: 413,
    message: 'Image exceeds 2 MiB',
  })
  expect(rejects([{ data: 'QR==', mimeType: 'image/png' }])).toEqual({
    status: 400,
    message: 'Invalid image base64 data',
  })
})
