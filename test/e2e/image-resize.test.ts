// Pasting an image too large to attach resizes it in the browser: the chip says how, and the conversation receives a
// WebP within 2000 px and 2 MiB.
import { join } from 'node:path'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import { afterEach, expect, it } from 'vitest'
import { maxImageBytes } from '../../shared/protocol.ts'
import { post, prebuiltServer, temp, until } from '../helpers.ts'
import { launchTestBrowser } from './browser.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((close) => close()))
})

it('resizes a pasted image over the limit and sends it', async () => {
  const home = await temp('ultimate-image-resize-')
  const server = await prebuiltServer({
    userHome: join(home, 'user'),
    home: join(home, 'state'),
    port: 0,
  })
  cleanup.push(() => server.close())
  let received: { data: string; mimeType: string } | undefined
  server.host.faux!.setResponses([
    (transcript) => {
      const last = transcript.messages.at(-1)!
      if (last.role === 'user' && Array.isArray(last.content))
        received = last.content.find((block) => block.type === 'image')
      return fauxAssistantMessage('Got it.')
    },
  ])
  const { browser, close } = await launchTestBrowser()
  cleanup.push(close)
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const { data } = await post(server, '/api/extensions/subagents/actions/standing', {
    args: { name: 'ultimate' },
  })
  await page.goto(`${server.url}/?conversation=${data.result}`)
  const composer = page.locator('#app [data-ui="composer"][data-composer-target="conversation"]')
  const editor = composer.locator(
    `textarea[data-conversation="${data.result}"]:enabled:not([readonly])`,
  )
  // A 3000×2400 PNG of noise: far over 2 MiB, as a phone photo or 5K screenshot would be.
  const png = await page.evaluateHandle(async () => {
    const canvas = new OffscreenCanvas(3000, 2400)
    const context = canvas.getContext('2d')!
    const pixels = context.createImageData(3000, 2400)
    crypto.getRandomValues(pixels.data.subarray(0, 65536))
    for (let i = 65536; i < pixels.data.length; i += 65536)
      pixels.data.copyWithin(i, ((i * 7) % 65536) & ~3, Math.min(i + 65536, pixels.data.length))
    for (let i = 3; i < pixels.data.length; i += 4) pixels.data[i] = 255
    context.putImageData(pixels, 0, 0)
    return canvas.convertToBlob({ type: 'image/png' })
  })
  // The loading composer is visible but refuses paste until the conversation snapshot arrives.
  const size = await editor.evaluate((field, blob) => {
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([blob], 'big.png', { type: 'image/png' }))
    field.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    )
    return blob.size
  }, png)
  expect(size).toBeGreaterThan(maxImageBytes)
  const note = composer.locator('[data-ui="file-chip"][title^="Resized"]')
  await note.waitFor()
  expect(await note.getAttribute('title')).toMatch(/^Resized \d+\.\d MB · 3000×2400 → 2000×1600$/)
  await editor.press('Enter')
  await until(async () => !!received)
  const image = received!
  expect(image.mimeType).toBe('image/webp')
  expect(Buffer.byteLength(image.data, 'base64')).toBeLessThanOrEqual(maxImageBytes)
})
