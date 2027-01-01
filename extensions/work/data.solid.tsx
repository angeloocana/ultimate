import type { ConversationId } from '@earendil-works/pi-durable'
import { createMemo, mapArray } from 'solid-js'
import {
  ParkedRuns,
  ROOT,
  RunWaitLabel,
  useConversationsById,
  useDocOf,
  useEnabled,
  useProvided,
  useSystem,
} from '@/sdk/solid'
import { nextTimer } from '../../lib/waits.web.ts'
import { useScheduledRuns } from '../automations/ui.solid.tsx'
import { OverviewDoc } from '../conversations/refs.ts'
import { InboxDoc } from '../inbox/refs.ts'
import { questionTitle } from '../inbox/ui.solid.tsx'
import { MessagesDoc } from '../messages/refs.ts'
import type { Message } from '../messages/refs.ts'
import {
  conversationState,
  emptyMessages,
  openQuestion,
  useUnderway,
} from '../messages/ui.solid.tsx'
import { PreviewUp, useOpenBranches } from '../sidebar/ui.solid.tsx'
import { WorkspacesDoc } from '../workspaces/refs.ts'
import { workItems } from './items.web.ts'
import type { Facts } from './items.web.ts'
import { usePlans } from './plans.web.ts'

export function useWork() {
  const enabled = useEnabled('projects')
  const other = createMemo(() => (enabled() ? usePlans() : undefined))
  const system = useSystem()
  const here = () => system()?.project.name ?? 'This project'
  const branches = useOpenBranches()
  const byId = useConversationsById()
  const overview = useDocOf(() => ROOT, OverviewDoc)
  const workspaces = useDocOf(() => ROOT, WorkspacesDoc)
  const log = useDocOf(() => ROOT, MessagesDoc)
  const todos = useDocOf(() => ROOT, InboxDoc)
  const parked = useProvided(ParkedRuns, () => null)
  const timers = useScheduledRuns()
  const underway = useUnderway()
  const bySender = createMemo(() => {
    const groups = new Map<number, Message[]>()
    for (const message of (log() ?? emptyMessages).messages)
      if (typeof message.from === 'number')
        groups.set(message.from, [...(groups.get(message.from) ?? []), message])
    return groups
  })
  const perBranch = mapArray(branches, (id) => ({
    id,
    preview: useProvided(PreviewUp, () => id),
    waiting: useProvided(RunWaitLabel, () => id),
  }))
  const factsOf = (
    id: ConversationId,
    provided: { preview: () => unknown; waiting: () => string | undefined },
  ): Facts => {
    const summary = byId().get(id)
    const own = bySender().get(id) ?? []
    const question = own.find(openQuestion)
    const queued = workspaces()?.queue.find((item) => item.conversationId === id)
    const state = conversationState(
      {
        id,
        kind: 'other',
        runState: overview()?.conversations[id]?.runState,
        busy: underway(id) !== undefined,
        parked: parked()?.has(id) ?? false,
      },
      { messages: own },
    )
    const timer = nextTimer(id, timers())
    const waiting = provided.waiting()
    return {
      title: summary?.title ?? `#${id}`,
      inputAt: summary?.inputAt ?? 0,
      ...(question ? { question: question.id, preview: provided.preview() === true } : {}),
      ...(queued ? { landing: queued.state === 'landing' ? 'landing' : 'submitted' } : {}),
      ...(waiting ? { waiting: waiting.charAt(0).toUpperCase() + waiting.slice(1) } : {}),
      ...(state === 'paused' ? { paused: true } : {}),
      ...(state === 'working' ? { working: true } : {}),
      ...(state === 'failed' ? { failed: true } : {}),
      ...(timer ? { timer: { name: timer.name, at: timer.nextAt } } : {}),
    }
  }
  const ready = () => todos() !== undefined && log() !== undefined && timers() !== undefined
  const items = createMemo(() => {
    const facts = new Map(perBranch().map((row) => [row.id, factsOf(row.id, row)]))
    return workItems({
      plans: other()?.plans(),
      here: here(),
      branches: branches(),
      facts: (id) => facts.get(id)!,
      todos: todos()?.items ?? [],
      questions: (log() ?? emptyMessages).messages
        .filter(openQuestion)
        .map((m) => ({ id: m.id, from: m.from, at: m.at, title: questionTitle(m.text) })),
      timers: timers() ?? [],
    })
  })
  return { ready, items, other, here }
}
