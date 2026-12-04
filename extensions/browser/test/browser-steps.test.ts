import type { ToolExecutionApi } from '@earendil-works/pi-durable'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { context } from '../../../server/harness.ts'
import { createTestExtensionHost } from '../../../test/helpers.ts'
import browserExtension from '../server.ts'

function makeMockBrowser(overrides: Partial<Page>) {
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
    ...overrides,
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

function browserTool(page: Partial<Page> = {}) {
  vi.spyOn(chromium, 'launch').mockResolvedValue(makeMockBrowser(page))
  const host = createTestExtensionHost({
    home: '/tmp/ultimate-browser-steps-test',
    projectRoot: '/tmp/ultimate-browser-steps-test',
    resource: <T>(_name: string, create: () => T) => create(),
    onClose() {},
    notice() {},
    system: () => ({ process: { url: 'http://127.0.0.1:1/' } }),
  })
  return browserExtension(host).tools!.find((item) => item.name === 'browser')!
}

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
  const tool = browserTool()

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

it('gives the selector range for ambiguous matches beyond the fifth', async () => {
  const prefix = 'a'.repeat(119)
  const matches = {
    waitFor: async () => {
      throw new Error('strict mode violation')
    },
    count: async () => 7,
    nth: (index: number) => ({
      ariaSnapshot: async () => (index === 0 ? `- ${prefix}😀` : `- button "Save ${index + 1}"`),
    }),
  }
  const tool = browserTool({ locator: () => matches as unknown as ReturnType<Page['locator']> })

  const result = await tool.execute(
    { url: 'data:text/html,ok', screenshot: false, steps: [{ wait: 'button' }] },
    api,
    context,
  )

  expect(result.isError).toBe(true)
  expect(result.output?.[0]).toMatchObject({
    text: expect.stringContaining(`${prefix}: "button >> nth=0"`),
  })
  expect(result.output?.[0]).toMatchObject({
    text: expect.stringContaining('… and 2 more: "button >> nth=5" to nth=6'),
  })
})
