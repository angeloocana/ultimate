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

function renderSend(onSend: () => void, onSendNow: () => void) {
  const view = renderSolid(() => (
    <SendButton
      messageId={1}
      phase="answering"
      disabled={false}
      label="Send"
      onSend={onSend}
      onSendNow={onSendNow}
      onUndo={() => {}}
    />
  ))
  const send = view.querySelector('button')!
  send.getBoundingClientRect = () => new DOMRect(0, 0, 100, 40)
  return send
}

it('cancels a touch hold when the finger slides off Send, but not while it stays on it', async () => {
  const sendNow = vi.fn<() => void>()
  const send = renderSend(() => {}, sendNow)
  const move = (clientX: number) =>
    new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX, clientY: 20 })
  send.dispatchEvent(press(1, 'touch'))
  send.dispatchEvent(move(50))
  await vi.advanceTimersByTimeAsync(HOLD_TO_SEND_MS / 2)
  send.dispatchEvent(move(150))
  await vi.advanceTimersByTimeAsync(HOLD_TO_SEND_MS)
  expect(sendNow).not.toHaveBeenCalled()

  send.dispatchEvent(press(1, 'touch'))
  send.dispatchEvent(move(50))
  await vi.advanceTimersByTimeAsync(HOLD_TO_SEND_MS)
  expect(sendNow).toHaveBeenCalledOnce()
})

it('drops the release click after a hold sent, and sends on the next click', async () => {
  const onSend = vi.fn<() => void>()
  const sendNow = vi.fn<() => void>()
  const send = renderSend(onSend, sendNow)
  send.dispatchEvent(press(1, 'touch'))
  await vi.advanceTimersByTimeAsync(HOLD_TO_SEND_MS)
  expect(sendNow).toHaveBeenCalledOnce()
  send.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }))
  send.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  expect(onSend).not.toHaveBeenCalled()

  send.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  expect(onSend).toHaveBeenCalledOnce()
})

// d110ac6: the Undo icon rendered only in the undo phase, so Send grew by its width and overflowed narrow cards.
it('reserves the Undo icon while answering, so Send keeps its width when it turns into Undo', () => {
  const view = renderSolid(() => (
    <SendButton
      messageId={1}
      phase="answering"
      disabled={false}
      label="Send"
      onSend={() => {}}
      onSendNow={() => {}}
      onUndo={() => {}}
    />
  ))
  expect(view.querySelector('[aria-hidden="true"] svg')).not.toBeNull()
})
