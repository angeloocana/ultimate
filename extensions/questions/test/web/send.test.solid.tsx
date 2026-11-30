import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { SendButton } from '../../send.solid.tsx'

const HOLD_TO_SEND_MS = 1000

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function press(pointerId: number, pointerType: 'mouse' | 'touch') {
  return new PointerEvent('pointerdown', {
    bubbles: true,
    button: 0,
    isPrimary: true,
    pointerId,
    pointerType,
  })
}

it.each([
  ['the mouse leaves Send', () => new PointerEvent('pointerleave', { pointerId: 1 })],
  ['a primary touch lands on Send during a mouse hold', () => press(2, 'touch')],
] as const)('cancels the hold without sending when %s', async (_case, interrupt) => {
  const sendNow = vi.fn<() => void>()
  const view = renderSolid(() => (
    <SendButton
      messageId={1}
      phase="answering"
      disabled={false}
      label="Send"
      onSend={() => {}}
      onSendNow={sendNow}
      onUndo={() => {}}
    />
  ))
  const send = view.querySelector('button')!
  send.dispatchEvent(press(1, 'mouse'))
  await vi.advanceTimersByTimeAsync(HOLD_TO_SEND_MS / 2)
  send.dispatchEvent(interrupt())
  await vi.advanceTimersByTimeAsync(HOLD_TO_SEND_MS)
  expect(sendNow).not.toHaveBeenCalled()

  send.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }))
  send.dispatchEvent(press(1, 'mouse'))
  await vi.advanceTimersByTimeAsync(HOLD_TO_SEND_MS)
  expect(sendNow).toHaveBeenCalledOnce()
})
