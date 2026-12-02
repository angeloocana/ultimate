import type { ConversationId } from '@earendil-works/pi-durable'
import { isPositiveSafeInteger, parseConversationId } from '../../../lib/ids.shared.ts'

export const scopeAttribute = 'data-conversation-scope'

/** The conversation of the conversation scope around an element, or undefined outside every scope. */
export function scopeOf(target: EventTarget | null): ConversationId | undefined {
  const scope = target instanceof HTMLElement ? target.closest(`[${scopeAttribute}]`) : null
  const id = Number(scope?.getAttribute(scopeAttribute))
  return isPositiveSafeInteger(id) ? parseConversationId(id) : undefined
}
