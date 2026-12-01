import type { ConversationId } from '@earendil-works/pi-durable'
import { dropStored, readStored, writeStored } from '../../../lib/storage.web.ts'

const unsaved = new Map<string, boolean>()

export const foldKey = (conversation: ConversationId | undefined, card: string | number) =>
  `ultimate.fold.${conversation ?? 0}.${card}`

export function readFold(key: string) {
  const kept = unsaved.get(key)
  if (kept !== undefined) return kept
  return readStored('localStorage', key) === 'open'
}

export function writeFold(key: string, open: boolean) {
  const saved = open ? writeStored('localStorage', key, 'open') : dropStored('localStorage', key)
  if (saved) unsaved.delete(key)
  else unsaved.set(key, open)
}
