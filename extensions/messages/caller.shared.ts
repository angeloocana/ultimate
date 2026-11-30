import type { EntryRecord } from '@earendil-works/pi-durable'
import { hasToolCall } from '../../lib/entries.shared.ts'

export const callerOf = (entries: readonly EntryRecord[], call: string) =>
  entries.findLast((entry) => hasToolCall(entry, call))
