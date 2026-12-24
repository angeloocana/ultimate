import { ROOT, events, showSurface, switchConversation, useDocOf } from '@/sdk/solid'
import { useOpenAutomation } from '../automations/ui.solid.tsx'
import { StandingDoc } from '../subagents/refs.ts'
import type { Item } from './items.web.ts'

export function useOpen() {
  const standing = useDocOf(() => ROOT, StandingDoc)
  const openAutomation = useOpenAutomation()
  return (item: Item) => {
    if (item.question !== undefined) {
      events.emit('inbox:open', { key: `message:${item.question}` })
    } else if (item.automation !== undefined) {
      openAutomation(item.automation, () => standing()?.ultimate ?? ROOT)
    } else if (item.conversation !== undefined) {
      showSurface('agent')
      switchConversation(item.conversation)
    } else events.emit('todos:open', { id: item.todos[0] })
  }
}
