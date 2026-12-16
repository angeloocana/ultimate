import type { ConversationId, TaskGraph } from '@earendil-works/pi-durable'
import { cooldownScope, cooldownSignal } from './cooldown.shared.ts'

export function parkedConversations(graph: TaskGraph | undefined, paused: boolean) {
  const parked = new Set<ConversationId>()
  if (!paused) return parked
  const stillExecutingConversations = new Set<ConversationId>()
  for (const task of Object.values(graph?.tasks ?? {})) {
    if (task.background) continue
    parked.add(task.conversationId)
    if (task.state.status === 'running') stillExecutingConversations.add(task.conversationId)
  }
  for (const id of stillExecutingConversations) parked.delete(id)
  return parked
}

export function cooldownWaiters(graph: TaskGraph | undefined) {
  const byScope = new Map<string, Set<ConversationId>>()
  for (const task of Object.values(graph?.tasks ?? {})) {
    if (task.background || task.abortRequested || task.state.status !== 'sleeping') continue
    for (const signal of task.state.signals ?? []) {
      if (signal.signal !== cooldownSignal) continue
      const scope = cooldownScope(signal.key)
      const waiting = byScope.get(scope) ?? new Set<ConversationId>()
      waiting.add(task.conversationId)
      byScope.set(scope, waiting)
    }
  }
  return byScope
}
