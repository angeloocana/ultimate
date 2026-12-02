import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { conduct, current } from '../../conductor.web.ts'

const unlock = vi.fn<() => Promise<void>>()
const band = vi.fn<typeof import('../../engine.web.ts').band>(() => ({
  dispose: () => {},
  hit: () => {},
}))
vi.mock('../../tones.web.ts', () => ({
  engine: async () => ({ unlock, band, running: () => true }),
}))

let gestures: EventTarget
const activation = { hasBeenActive: false }
beforeEach(() => {
  gestures = new EventTarget()
  vi.stubGlobal('addEventListener', gestures.addEventListener.bind(gestures))
  vi.stubGlobal('removeEventListener', gestures.removeEventListener.bind(gestures))
  vi.stubGlobal('navigator', { userActivation: activation })
  activation.hasBeenActive = false
  unlock.mockReset().mockResolvedValue(undefined)
  band.mockClear()
})
afterEach(async () => {
  await conduct(undefined)
  vi.unstubAllGlobals()
})

it('does not unlock audio at the next gesture after sounds are turned off', async () => {
  await conduct('chiptune')
  expect(current().blocked).toBe(true)
  await conduct(undefined)
  gestures.dispatchEvent(new Event('pointerdown'))
  gestures.dispatchEvent(new Event('keydown'))
  await Promise.resolve()
  expect(unlock).not.toHaveBeenCalled()
})

it('unlocks only once after switching variants before the first gesture', async () => {
  await conduct('chiptune')
  await conduct('orchestra')
  gestures.dispatchEvent(new Event('keydown'))
  gestures.dispatchEvent(new Event('pointerdown'))
  await Promise.resolve()
  expect(unlock).toHaveBeenCalledTimes(1)
})

it('does not start an old band when unlocking finishes after sounds are turned off', async () => {
  activation.hasBeenActive = true
  const started = Promise.withResolvers<void>()
  const unlocked = Promise.withResolvers<void>()
  unlock.mockImplementationOnce(() => {
    started.resolve()
    return unlocked.promise
  })

  const switching = conduct('chiptune')
  await started.promise
  await conduct(undefined)
  unlocked.resolve()
  await switching
  expect(band).not.toHaveBeenCalled()
})
