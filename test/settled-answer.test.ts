import { expect, it } from 'vitest'
import type { ConversationId, EntryId, Tx } from '@earendil-works/pi-durable'
import { answerIncludingClosingToolResults } from '../lib/settled-answer.ts'

type Entry = { id: number; model?: unknown[] }

const call = (...ids: string[]) => ({
  role: 'assistant',
  content: [{ type: 'text', text: 'x' }, ...ids.map((id) => ({ type: 'toolCall', id }))],
})
const result = (toolCallId: string) => ({ role: 'toolResult', toolCallId })

function stubTx(entries: Entry[]) {
  return {
    entry: async (id: number) => entries.find((entry) => entry.id === id),
    scanEntries: async (query: { minEntryId: number }, _limit: number, cursor?: number) => {
      const after = entries.filter((entry) => entry.id >= query.minEntryId)
      const start = cursor ?? 0
      return {
        items: after.slice(start, start + 1),
        next: start + 1 < after.length ? start + 1 : undefined,
      }
    },
  } as unknown as Tx
}

const conversation = 1 as ConversationId
const closing = (entries: Entry[], answer: number) =>
  answerIncludingClosingToolResults(stubTx(entries), conversation, answer as EntryId)

it('returns an answer without tool calls itself', async () => {
  expect(await closing([{ id: 3, model: [call()] }], 3)).toBe(3)
})

it('returns the entry that carries the last of its tool results, across pages', async () => {
  const entries = [
    { id: 1, model: [result('a')] },
    { id: 3, model: [call('a', 'b')] },
    { id: 4, model: [result('a')] },
    { id: 5 },
    { id: 6, model: [result('b')] },
    { id: 7, model: [result('c')] },
  ]
  expect(await closing(entries, 3)).toBe(6)
})

it('throws when a tool result never arrives', async () => {
  await expect(
    closing(
      [
        { id: 3, model: [call('a', 'b')] },
        { id: 4, model: [result('a')] },
      ],
      3,
    ),
  ).rejects.toThrow('Finished answer #1/3 is missing its tool results')
})
