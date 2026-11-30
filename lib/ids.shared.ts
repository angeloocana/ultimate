import type { ConversationId, EntryId, TaskId } from '@earendil-works/pi-durable'

export const parseConversationId = (value: number): ConversationId => value as ConversationId
export const parseEntryId = (value: number): EntryId => value as EntryId
export const parseTaskId = (value: number): TaskId => value as TaskId

export const isPositiveSafeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1

export const isConversationIdList = (value: unknown, maxLength = Infinity): value is number[] =>
  Array.isArray(value) && value.length <= maxLength && value.every(isPositiveSafeInteger)

export const offsetEntryId = (value: EntryId, offset: number): EntryId =>
  parseEntryId(value + offset)

export const conversationIdentity = (id: number) => `You are conversation #${id}.`
