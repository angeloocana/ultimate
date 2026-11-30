import type { ConversationId, EntryId, TaskId } from '@earendil-works/pi-durable'

export const parseConversationId = (value: number): ConversationId => value as ConversationId
export const parseEntryId = (value: number): EntryId => value as EntryId
export const parseTaskId = (value: number): TaskId => value as TaskId

export const isConversationIdList = (value: unknown, maxLength = Infinity): value is number[] =>
  Array.isArray(value) &&
  value.length <= maxLength &&
  !value.some((id) => typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)

export const offsetEntryId = (value: EntryId, offset: number): EntryId =>
  parseEntryId(value + offset)

export const conversationIdentity = (id: number) => `You are conversation #${id}.`
