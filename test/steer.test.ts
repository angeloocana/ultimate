import { expect, it } from 'vitest'
import type { ToolExecutionApi } from '@earendil-works/pi-durable'
import { context } from '../server/harness.ts'
import { watchSteer } from '../lib/steer.ts'

type Inbox = { items: { mode: 'steer' | 'followUp' }[] }

function stubInbox(value: Inbox) {
  let emit: ((call: { kind: 'value'; value: Inbox }) => Promise<void>) | undefined
  let stopped = false
  const watch = {
    value,
    start: (listener: typeof emit) => void (emit = listener),
    stop: async () => void (stopped = true),
  }
  const api = {
    conversationId: 1,
    watchDoc: async () => watch,
  } as unknown as Pick<ToolExecutionApi, 'watchDoc' | 'conversationId'>
  return {
    api,
    emit: (next: Inbox) => emit!({ kind: 'value', value: next }),
    stopped: () => stopped,
  }
}

it('releases the tool for a steer but not for a queued follow-up', async () => {
  const inbox = stubInbox({ items: [] })
  let released = 0
  const stop = await watchSteer(inbox.api, context, () => released++)
  await inbox.emit({ items: [{ mode: 'followUp' }] })
  expect(released).toBe(0)
  await inbox.emit({ items: [{ mode: 'followUp' }, { mode: 'steer' }] })
  expect(released).toBe(1)
  await stop()
  expect(inbox.stopped()).toBe(true)
})

it('releases at once for a steer already queued when the watch starts', async () => {
  let released = 0
  await watchSteer(stubInbox({ items: [{ mode: 'steer' }] }).api, context, () => released++)
  expect(released).toBe(1)
  await watchSteer(stubInbox({ items: [{ mode: 'followUp' }] }).api, context, () => released++)
  expect(released).toBe(1)
})
