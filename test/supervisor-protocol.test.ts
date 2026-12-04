import { expect, it } from 'vitest'
import type { ChildMessage, SupervisorMessage } from '../server/supervisor-protocol.ts'
import { requestSwap, settleReacquiredSwap } from '../server/supervisor-protocol.ts'

it('drains web builds before recording approval, and handles a refusal during recording without a late acknowledgement', async ({
  onTestFinished,
}) => {
  const sent: ChildMessage[] = []
  const original = Object.getOwnPropertyDescriptor(process, 'send')
  onTestFinished(() => {
    if (original) Object.defineProperty(process, 'send', original)
    else delete process.send
  })
  process.send = (message: ChildMessage) => sent.push(message) > 0
  let recordingStarted!: () => void
  const started = new Promise<void>((resolve) => (recordingStarted = resolve))
  let finishRecording!: () => void
  const record = () => {
    recordingStarted()
    return new Promise<void>((resolve) => (finishRecording = resolve))
  }
  const drain = Promise.withResolvers<void>()
  let unholds = 0
  const result = requestSwap(record, undefined, () => ({
    drained: drain.promise,
    unhold: () => unholds++,
  }))
  const requestId = (sent[0] as Extract<ChildMessage, { type: 'swap' }>).requestId
  const reply = (message: SupervisorMessage) => process.emit('message', message, undefined)

  reply({ type: 'swap-result', requestId, ok: true, generation: 2 })
  const recordedBeforeDrain = finishRecording !== undefined
  drain.resolve()
  await started
  reply({ type: 'swap-result', requestId, ok: false, error: 'refused' })
  finishRecording()

  expect(await result).toBe('refused')
  expect(recordedBeforeDrain).toBe(false)
  expect(unholds).toBe(1)
  expect(sent.map((message) => message.type)).toEqual(['swap'])
})

it.each(['refused', 'reacquired'] as const)(
  'returns whole characters in a %s swap error',
  async (kind) => {
    const sent: ChildMessage[] = []
    const original = Object.getOwnPropertyDescriptor(process, 'send')
    const ack = Promise.withResolvers<void>()
    try {
      process.send = (message: ChildMessage) => {
        if (message.type === 'swap-ack') ack.resolve()
        return sent.push(message) > 0
      }
      const result = requestSwap(async () => {})
      const requestId = (sent[0] as Extract<ChildMessage, { type: 'swap' }>).requestId
      const suffix = 'a'.repeat(4095)
      const error = '😀' + suffix
      if (kind === 'reacquired') {
        process.emit(
          'message',
          { type: 'swap-result', requestId, ok: true, generation: 2 },
          undefined,
        )
        await ack.promise
        settleReacquiredSwap(error)
      } else
        process.emit('message', { type: 'swap-result', requestId, ok: false, error }, undefined)
      expect(await result).toBe(suffix)
    } finally {
      if (original) Object.defineProperty(process, 'send', original)
      else delete process.send
    }
  },
)
