import { events, showSurface, switchConversation } from '@/sdk/solid'
import { useOpenAutomation } from '../automations/ui.solid.tsx'
import type { Item } from './items.web.ts'

export function useOpen() {
  const openAutomation = useOpenAutomation()
  return (item: Item) => {
    if (item.question !== undefined) {
      events.emit('inbox:open', { key: `message:${item.question}` })
    } else if (item.automation !== undefined) {
      openAutomation(item.automation)
    } else if (item.conversation !== undefined) {
      showSurface('agent')
      switchConversation(item.conversation)
    } else events.emit('inbox:open', { key: `todo:${item.todos[0]}` })
  }
}
