import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const page = vi.hoisted(() => ({
  ask: vi.fn<(ref: unknown, args: unknown) => Promise<unknown>>(),
  visible: () => true,
}))
vi.mock('@/sdk/solid', () => ({
  api: { action: page.ask },
  usePageVisible: () => page.visible,
}))
vi.mock('../../../projects/ui.solid.tsx', async () => ({
  projectHref: (await import('../../../projects/links.web.ts')).target,
}))
import { receivePlan, usePlans } from '../../plans.web.ts'

const offer = { grant: 'g', proof: 'p' }
const todo = { id: 1, text: 'SYNTHETIC', at: 5, priority: 'high' }
const frames = () => [...document.querySelectorAll('iframe')]
const say = (source: Window | null, data: unknown) =>
  window.dispatchEvent(new MessageEvent('message', { source, data, origin: 'null' }))

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('takes a plan only from its own hidden frame with the right proof', async () => {
  const plan = receivePlan('http://127.0.0.1:4750', offer, new AbortController().signal)
  const [frame] = frames()
  expect(frame.hidden).toBe(true)
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
  expect(frame.getAttribute('src')).toBe('http://127.0.0.1:4750/?handoff=g')
  const forged = [{ ...todo, text: 'FORGED' }]
  say(window, { proof: 'p', value: forged })
  say(frame.contentWindow, { proof: 'guess', value: forged })
  say(frame.contentWindow, null)
  say(frame.contentWindow, { proof: 'p', value: [todo] })
  expect(await plan).toEqual([todo])
  expect(frames()).toEqual([])
})

it('gives up on a malformed plan, a refused frame, silence and a page that left', async () => {
  const start = (signal = new AbortController().signal) => {
    const plan = receivePlan('http://127.0.0.1:4750', offer, signal)
    return { plan, frame: frames().at(-1)! }
  }
  for (const value of [{}, [{ ...todo, priority: 'urgent' }], [{ ...todo, approved: null }]]) {
    const { plan, frame } = start()
    say(frame.contentWindow, { proof: 'p', value })
    expect(await plan).toBeUndefined()
  }
  const refused = start()
  refused.frame.dispatchEvent(new Event('load'))
  await vi.advanceTimersByTimeAsync(2_000)
  expect(await refused.plan).toBeUndefined()
  const silent = start()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(await silent.plan).toBeUndefined()
  const left = new AbortController()
  const gone = start(left.signal)
  left.abort()
  expect(await gone.plan).toBeUndefined()
  expect(frames()).toEqual([])
})

it('names each unavailable project, and drops the rows of one that stops handing its plan over', async () => {
  const project = { name: 'app', url: 'http://127.0.0.1:4750' }
  const older = { name: 'app', url: 'http://127.0.0.1:4751' }
  page.ask.mockResolvedValue([{ project, offer }, { project: older }])
  let read!: ReturnType<typeof usePlans>
  renderSolid(() => {
    read = usePlans()
    return null
  })
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(0)
    flush()
  }
  await settle()
  expect(page.ask.mock.calls[0][1]).toEqual({ audience: location.origin })
  say(frames()[0].contentWindow, { proof: 'p', value: [todo] })
  await settle()
  expect(read.plans()).toEqual([
    { project, todos: [todo] },
    { project: older, unavailable: 'no-answer' },
  ])
  const again = read.refresh()
  await settle()
  await vi.advanceTimersByTimeAsync(10_000)
  await again
  flush()
  expect(read.plans()?.[0]).toEqual({ project, unavailable: 'not-opened' })
  page.ask.mockRejectedValue(new Error('offline'))
  await read.refresh()
  flush()
  expect([read.plans(), read.failed(), read.loading()]).toEqual([[], true, false])
})
