import { chromium } from 'playwright-core'
import { browserBinary } from '../../extensions/browser/server.ts'

/**
 * Launch a test-owned Chromium whose `close()` kills the browser server instead of waiting for a graceful exit.
 * Under load (or with an active service worker), `browser.close()` can hang past Vitest's 10 s `afterEach` hook
 * timeout (53787f37).
 */
export async function launchTestBrowser(options?: { ignoreDefaultArgs?: string[] }) {
  const server = await chromium.launchServer({
    executablePath: await browserBinary(),
    headless: true,
    ...options,
    // Keep the profile in the test's TMPDIR, but let Chromium put its singleton socket in the short system temp path.
    env: { ...process.env, TMPDIR: undefined },
  })
  try {
    const browser = await chromium.connect(server.wsEndpoint())
    return { browser, close: () => server.kill() }
  } catch (error) {
    await server.kill()
    throw error
  }
}
