import type { ConversationId } from '@earendil-works/pi-durable'

const unsaved = new Map<string, boolean>()

export const foldKey = (conversation: ConversationId | undefined, card: string | number) =>
  `ultimate.fold.${conversation ?? 0}.${card}`

export function readFold(key: string) {
  const kept = unsaved.get(key)
  if (kept !== undefined) return kept
  try {
    return localStorage.getItem(key) === 'open'
  } catch {
    return false
  }
}

export function writeFold(key: string, open: boolean) {
  try {
    if (open) localStorage.setItem(key, 'open')
    else localStorage.removeItem(key)
    unsaved.delete(key)
  } catch {
    unsaved.set(key, open)
  }
}
