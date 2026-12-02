import { expect, it, vi } from 'vitest'
import { bindLongPress } from '../../web/src/app/hold.ts'

it('lets the next click through when a hold outlasts the run', () => {
  vi.useFakeTimers()
  const button = document.createElement('button')
  let running = true
  const held = vi.fn<() => void>()
  const clicked = vi.fn<() => void>()
  const unbind = bindLongPress(button, () => running, held)
  button.addEventListener('click', clicked)
  const touch = { button: 0, isPrimary: true, pointerId: 1, pointerType: 'touch' }
  try {
    button.dispatchEvent(new PointerEvent('pointerdown', touch))
    running = false
    vi.advanceTimersByTime(450)
    button.dispatchEvent(new PointerEvent('pointerup', touch))
    expect(button.dispatchEvent(new MouseEvent('click', { cancelable: true }))).toBe(true)
    expect(clicked).toHaveBeenCalledOnce()
    expect(held).not.toHaveBeenCalled()
  } finally {
    unbind()
    vi.useRealTimers()
  }
})
