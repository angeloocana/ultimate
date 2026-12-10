import { afterEach, expect, it, vi } from 'vitest'
import type { Line } from '../../narration.web.ts'
import { speaker } from '../../speaker.web.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const landed = { key: 'landed:1', sound: 'landed' as const, subject: 'Shared Reading-Width Layout' }

// #572100: a landing that changes the UI reloads every page onto the new bundle while its line was being fetched,
// so the line was never said.
it('says a line cut off by a bundle switch after the switch, and only then', async () => {
  vi.useFakeTimers()
  const session = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => void session.set(key, value),
    removeItem: (key: string) => void session.delete(key),
  })
  const before = speaker(() => new Promise<void>(() => {}))
  before.add([landed])
  await vi.advanceTimersByTimeAsync(1500)

  const said: Line[] = []
  const say = async (line: Line) => void said.push(line)
  speaker(say).resume(true)
  await vi.advanceTimersByTimeAsync(1500)
  expect(said).toEqual([{ sound: 'landed', text: 'Landed: Shared Reading-Width Layout.' }])

  // Said once: neither another switch nor an ordinary reload says it again.
  speaker(say).resume(true)
  speaker(say).resume(false)
  await vi.advanceTimersByTimeAsync(1500)
  expect(said).toHaveLength(1)

  // An ordinary reload drops what was left unsaid instead of catching up.
  speaker(() => new Promise<void>(() => {})).add([landed])
  await vi.advanceTimersByTimeAsync(1500)
  speaker(say).resume(false)
  speaker(say).resume(true)
  await vi.advanceTimersByTimeAsync(1500)
  expect(said).toHaveLength(1)
})

it.each(['corrupt', 'full'])('says new lines when the narrator store is %s', async (mode) => {
  vi.useFakeTimers()
  let stored = mode === 'corrupt' ? '{' : null
  vi.stubGlobal('sessionStorage', {
    getItem: () => stored,
    setItem: (_key: string, value: string) => {
      if (mode === 'full') throw new DOMException('quota', 'QuotaExceededError')
      stored = value
    },
    removeItem: () => {
      stored = null
    },
  })
  const say = vi.fn<(line: Line) => Promise<void>>(async () => {})
  const narrator = speaker(say)
  narrator.resume(true)
  narrator.add([landed])
  await vi.advanceTimersByTimeAsync(1500)
  expect(say).toHaveBeenCalledExactlyOnceWith({
    sound: 'landed',
    text: 'Landed: Shared Reading-Width Layout.',
  })
})
