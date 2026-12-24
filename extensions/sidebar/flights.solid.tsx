import type { ConversationId } from '@earendil-works/pi-durable'
import { createMemo } from 'solid-js'
import { useLandings } from './landed.solid.tsx'
import { inFlight } from './root.solid.tsx'
import { standingAgent, useSidebarData } from './state.solid.tsx'

export function useFlights(data: ReturnType<typeof useSidebarData>) {
  const listed = createMemo(() =>
    data.topLevel().filter((c) => !standingAgent(c) && !data.hidden().has(c.id)),
  )
  const hidden = createMemo(() =>
    data.topLevel().filter((c) => !standingAgent(c) && data.hidden().has(c.id)),
  )
  const rootIds = createMemo(() =>
    listed()
      .filter((c) => data.roots().has(c.id))
      .map((c) => c.id),
  )
  const landings = useLandings(rootIds)
  const branches = createMemo(() => {
    const result = new Map<ConversationId, ConversationId[]>()
    for (const c of data.topLevel()) {
      if (data.roots().has(c.id) || !c.branchOf) continue
      const source = c.branchOf.conversationId
      const group = result.get(source) ?? []
      group.push(c.id)
      result.set(source, group)
    }
    return result
  })
  const flights = createMemo(() => {
    const open = new Set<ConversationId>()
    const visit = (parent: ConversationId) => {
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
    for (const id of rootIds()) visit(id)
    return data
      .topLevel()
      .filter((c) => open.has(c.id))
      .map((c) => c.id)
  })
  return { listed, hidden, rootIds, landings, branches, flights }
}

export const useOpenBranches = () => useFlights(useSidebarData()).flights
