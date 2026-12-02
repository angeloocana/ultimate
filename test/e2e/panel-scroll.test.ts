// The kit's Switch and Checkbox render their hidden form input as a sibling of the button, absolutely positioned. With
// no positioned ancestor it was placed against the page, so the right panel's long Extensions list, scrolled out of
// its own box, made the whole document taller than the window: the app sat at the top and the page scrolled.
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { prebuiltServer, temp } from '../helpers.ts'
import { launchTestBrowser } from './browser.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((close) => close()))
})

it('keeps the page within the window while the Extensions panel scrolls its long list', async () => {
  const home = await temp('ultimate-panel-scroll-')
  const server = await prebuiltServer({
    userHome: join(home, 'user'),
    home: join(home, 'state'),
    port: 0,
  })
  cleanup.push(() => server.close())

  const { browser, close } = await launchTestBrowser()
  cleanup.push(close)
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto(server.url)
  await page.getByRole('button', { name: 'Toggle panel' }).click()
  await page.getByRole('tab', { name: 'Extensions' }).click()
  await page.getByRole('switch', { name: 'watchdog everywhere' }).waitFor({ state: 'attached' })

  const heights = await page.evaluate(() => {
    let panel = document.querySelector('[aria-label="watchdog everywhere"]')!.parentElement!
    while (getComputedStyle(panel).overflowY !== 'auto') panel = panel.parentElement!
    return {
      page: document.documentElement.scrollHeight,
      window: innerHeight,
      panelScrolls: panel.scrollHeight > panel.clientHeight,
    }
  })
  expect(heights).toEqual({ page: 900, window: 900, panelScrolls: true })
})
