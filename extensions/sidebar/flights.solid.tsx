import type { ConversationId } from '@earendil-works/pi-durable'
import { createMemo } from 'solid-js'
import { useLandings } from './landed.solid.tsx'
import { inFlight } from './root.solid.tsx'
import { useSidebarData } from './state.solid.tsx'

export function useFlights(data: ReturnType<typeof useSidebarData>) {
  const landings = useLandings()
  const branches = createMemo(() => {
    const result = new Map<ConversationId, ConversationId[]>()
    for (const c of data.topLevel()) {
      const source = data.listedAncestor(c.branchOf?.conversationId)
      if (source === undefined || source === c.id) continue
      const group = result.get(source) ?? []
      group.push(c.id)
      result.set(source, group)
    }
    return result
  })
  const flights = createMemo(() => {
    const open = new Set<ConversationId>()
    const visited = new Set<ConversationId>()
    const visit = (parent: ConversationId) => {
      if (visited.has(parent)) return
      visited.add(parent)
      for (const id of branches().get(parent) ?? []) {
        if (data.hidden().has(id)) continue
        if (
          inFlight(
            data.byConversation(id),
            data.index(),
            data.underway(id) !== undefined,
            landings(),
          )
        )
          open.add(id)
        visit(id)
      }
    }
    for (const id of Object.values(data.standingIds() ?? {})) visit(id)
    return data
      .topLevel()
      .filter((c) => open.has(c.id))
      .map((c) => c.id)
  })
  return { landings, branches, flights }
}

export const useOpenBranches = () => useFlights(useSidebarData()).flights
