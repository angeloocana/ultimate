/** Automations for other extensions' Solid code: open one automation in the Automations panel. */
import { openPanel, showSurface, useUiState } from '@/sdk/solid'
import { EXPANDED, openAutomationsPanel } from './navigation.web.ts'

/** Show the Automations panel with automation `id`'s row expanded. */
export function useOpenAutomation() {
  const [, setExpanded] = useUiState<string[]>(`ext.automations.${EXPANDED}`, [])
  return (id: string) => {
    setExpanded((previous) => [...new Set([...previous, id])])
    openAutomationsPanel({ showSurface, openPanel })
  }
}
