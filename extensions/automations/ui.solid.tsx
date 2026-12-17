/** Automations for other extensions' Solid code: open one automation in the Automations panel. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { api, openPanel, showSurface, switchConversation, useUiState } from '@/sdk/solid'
import { EXPANDED, openAutomation } from './navigation.web.ts'

/**
 * Show the Automations panel with automation `id`'s row expanded; a script automation shows its watcher and script,
 * any other leaves a watcher's view for `home` (the conversation to show instead), so the panel lists it.
 */
export function useOpenAutomation() {
  const [, setExpanded] = useUiState<string[]>(`ext.automations.${EXPANDED}`, [])
  return (id: string, home: () => ConversationId | undefined) => {
    setExpanded((previous) => [...new Set([...previous, id])])
    openAutomation(
      id,
      {
        showSurface,
        openPanel,
        switchConversation,
        leaveWatcher: () => {
          const to = home()
          if (to !== undefined) switchConversation(to)
        },
      },
      (ref) => api.action(ref),
    )
  }
}
