import { expect, it } from 'vitest'
import type { ChildMessage, SupervisorMessage } from '../server/supervisor-protocol.ts'
import { requestSwap } from '../server/supervisor-protocol.ts'

it('a refusal that arrives while approval is recorded settles after it, with no late acknowledgement', async ({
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
  let unholds = 0
  const result = requestSwap(record, undefined, () => ({
    drained: undefined,
    unhold: () => unholds++,
  }))
  const requestId = (sent[0] as Extract<ChildMessage, { type: 'swap' }>).requestId
  const reply = (message: SupervisorMessage) => process.emit('message', message, undefined)

  reply({ type: 'swap-result', requestId, ok: true, generation: 2 })
  await started
  reply({ type: 'swap-result', requestId, ok: false, error: 'refused' })
  finishRecording()

  expect(await result).toBe('refused')
  expect(unholds).toBe(1)
  expect(sent.map((message) => message.type)).toEqual(['swap'])
})
