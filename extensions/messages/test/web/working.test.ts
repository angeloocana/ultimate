import type { ConversationId, TaskId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import type { ConversationSummary } from '../../../../shared/protocol.ts'
import { underwayOf } from '../../../../lib/underway.shared.ts'

const row = (id: number, extra: Partial<ConversationSummary> = {}): ConversationSummary => ({
  id: id as ConversationId,
  busy: false,
  ...extra,
})

it('counts a branch queued for landing, and a parent whose owned child is busy, as underway', () => {
  const conversations = [
    row(1),
    row(2, { branchOf: { conversationId: 1 as ConversationId, at: 10 as never } }),
    row(3),
    row(4, {
      parentConversationId: 3 as ConversationId,
      ownerTaskId: 1 as TaskId,
      busy: true,
    }),
    row(5),
  ]
  const underway = underwayOf(conversations, {
    overview: { 5: { runState: 'working' } },
    queue: [{ conversationId: 2 }],
    live: {},
  })
  expect([1, 2, 3, 4, 5].map(underway)).toEqual([undefined, 'self', 'below', 'self', 'self'])
})
