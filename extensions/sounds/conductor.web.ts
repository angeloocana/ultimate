import { deadline } from '../../lib/timers.shared.ts'
import type { Cancel } from '../../lib/timers.shared.ts'
import { demo, demoLength, demoPlayer } from './agents.web.ts'
import type { Happening } from './agents.web.ts'
import type { Variant } from './variants.web.ts'
import type { Band } from './engine.web.ts'
import { engine } from './tones.web.ts'

type Stage = {
  variant?: Variant
  blocked: boolean
  demoUntil?: number
}

let stage: Stage = { blocked: false }
let band: Band | undefined
let selection: AbortController | undefined
let cancels: Cancel[] = []
const listeners = new Set<() => void>()

const set = (next: Partial<Stage>) => {
  stage = { ...stage, ...next }
  for (const listener of listeners) listener()
}
export const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const current = () => stage

function waitForGesture(signal: AbortSignal, resume: () => Promise<void>) {
  const events = ['pointerdown', 'keydown'] as const
  const once = () => {
    for (const type of events) removeEventListener(type, once, true)
    resume().catch((error: unknown) => console.warn('Audio start failed', error))
  }
  for (const type of events) addEventListener(type, once, { capture: true, signal })
}

export async function conduct(variant: Variant | undefined) {
  if (variant === stage.variant) return
  selection?.abort()
  band?.dispose()
  band = undefined
  if (!variant) {
    selection = undefined
    stopDemo()
    set({ variant: undefined, blocked: false })
    return
  }
  selection = new AbortController()
  const { signal } = selection
  set({ variant, blocked: false })
  const tone = await engine()
  if (signal.aborted) return

  const browserNeedsAudioGesture = !navigator.userActivation.hasBeenActive
  if (!browserNeedsAudioGesture) await tone.unlock()
  if (signal.aborted) return
  band = tone.band(variant)
  if (browserNeedsAudioGesture) {
    waitForGesture(signal, async () => {
      await tone.unlock()
      if (!signal.aborted && tone.running()) set({ blocked: false })
    })
    set({ blocked: true })
  }
}

export const hit = (happening: Happening) => {
  const tabVisible = !document.hidden
  if (tabVisible) band?.hit(happening)
}

export function startDemo() {
  stopDemo()
  const step = demoPlayer()
  cancels = demo.map((s) =>
    deadline(s.at * 1000, () => {
      const happening = step(s)
      if (happening) hit(happening)
    }),
  )
  cancels.push(deadline(demoLength * 1000, stopDemo))
  set({ demoUntil: Date.now() + demoLength * 1000 })
}
export function stopDemo() {
  for (const cancel of cancels) cancel()
  cancels = []
  if (stage.demoUntil !== undefined) set({ demoUntil: undefined })
}
