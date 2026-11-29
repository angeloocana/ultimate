import type { ToolExecutionApi } from '@earendil-works/pi-durable'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { context } from '../../../server/harness.ts'
import { createTestExtensionHost } from '../../../test/helpers.ts'
import browserExtension from '../server.ts'

function makeMockBrowser() {
  const page = {
    setDefaultTimeout() {},
    setDefaultNavigationTimeout() {},
    on() {},
    addInitScript: async () => {},
    goto: async () => null,
    waitForFunction: async () => ({}),
    evaluate: async (fn: (arg?: unknown) => unknown, arg?: unknown) =>
      arg === undefined ? undefined : fn(arg),
    title: async () => 'Mock',
    url: () => 'data:text/html,ok',
  } as unknown as Page
  const browserRef: { current?: Browser } = {}
  const mockContext = {
    on() {},
    newPage: async () => page,
    close: async () => {},
    browser: () => browserRef.current!,
  } as unknown as BrowserContext
  const browser = {
    newBrowserCDPSession: async () => ({
      send: async () => ({ processInfo: [] }),
      detach: async () => {},
    }),
    once() {},
    newContext: async () => mockContext,
    close: async () => {},
    isConnected: () => true,
  } as unknown as Browser
  browserRef.current = browser
  return browser
}

const api = { output() {}, watchDoc: async () => undefined } as unknown as ToolExecutionApi

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.stubEnv('ULTIMATE_CHROMIUM', process.execPath)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// An until on an event that never came held a browser call for 3 minutes; without timeoutMs it defaults to 10 s.
it('applies the 10 s default timeoutMs to until steps and forwards explicit timeoutMs', async () => {
  const until = vi
    .fn<
      (
        condition: unknown,
        options: { conversation?: number; timeoutMs?: number },
      ) => Promise<unknown>
    >()
    .mockResolvedValue({ ok: true })
  vi.stubGlobal('window', { ultimate: { until } })
  vi.spyOn(chromium, 'launch').mockResolvedValue(makeMockBrowser())

  const host = createTestExtensionHost({
    home: '/tmp/ultimate-browser-until-test',
    projectRoot: '/tmp/ultimate-browser-until-test',
    resource: <T>(_name: string, create: () => T) => create(),
    onClose() {},
    notice() {},
    system: () => ({ process: { url: 'http://127.0.0.1:1/' } }),
  })
  const tool = browserExtension(host).tools!.find((item) => item.name === 'browser')!

  const result = await tool.execute(
    {
      url: 'data:text/html,ok',
      screenshot: false,
      steps: [
        { until: { event: 'workspaces.landed' } },
        { until: { event: 'workspaces.landed' }, timeoutMs: 250 },
      ],
    },
    api,
    context,
  )
  expect(result.isError).toBeFalsy()
  expect(until).toHaveBeenNthCalledWith(
    1,
    { event: 'workspaces.landed' },
    { conversation: undefined, timeoutMs: 10_000 },
  )
  expect(until).toHaveBeenNthCalledWith(
    2,
    { event: 'workspaces.landed' },
    { conversation: undefined, timeoutMs: 250 },
  )
})
