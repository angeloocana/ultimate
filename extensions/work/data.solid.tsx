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
} from '@/sdk/solid'
import { OverviewDoc } from '../conversations/refs.ts'
import { markdownText } from '@/components/markdown/parse.ts'
import { MessagesDoc } from '../messages/refs.ts'
import {
  conversationState,
  emptyMessages,
  isOpen,
  openQuestion,
  useUnderway,
  WaitTimers,
} from '../messages/ui.solid.tsx'
import { StandingDoc } from '../subagents/refs.ts'
import { PreviewUp, useOpenBranches } from '../sidebar/ui.solid.tsx'
import { TodosDoc } from '../todos/refs.ts'
import { WorkspacesDoc } from '../workspaces/refs.ts'
import { workItems } from './items.web.ts'
import type { Facts } from './items.web.ts'

function useBranchFacts(id: ConversationId) {
  const byId = useConversationsById()
  const overview = useDocOf(() => ROOT, OverviewDoc)
  const workspaces = useDocOf(() => ROOT, WorkspacesDoc)
  const log = useDocOf(() => ROOT, MessagesDoc)
  const standing = useDocOf(() => ROOT, StandingDoc)
  const parked = useProvided(ParkedRuns, () => null)
  const timers = useProvided(WaitTimers, () => null)
  const preview = useProvided(PreviewUp, () => id)
  const waiting = useProvided(RunWaitLabel, () => id)
  const underway = useUnderway()
  return createMemo((): Facts => {
    const summary = byId().get(id)
    const messages = (log() ?? emptyMessages).messages
    const own = messages.filter((m) => m.from === id)
    const question = own.find(openQuestion)
    const asked = messages.find((m) => m.from === id && m.to !== 'user' && isOpen(m))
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
      timers() ?? undefined,
    )
    const timer = timers()?.find((t) => t.nextAt !== undefined && t.subscribers.includes(id))
    const name = (to: number | 'user' | 'remote') =>
      to === 'remote'
        ? 'another project'
        : `@${Object.entries(standing() ?? {}).find(([, v]) => v === to)?.[0] ?? `#${to}`}`
    return {
      title: summary?.title ?? `#${id}`,
      inputAt: summary?.inputAt ?? 0,
      ...(question ? { question: question.id, preview: preview() === true } : {}),
      ...(queued ? { landing: queued.state === 'landing' ? 'landing' : 'submitted' } : {}),
      ...(state === 'paused' ? { paused: true } : {}),
      ...(waiting() ? { waiting: capitalize(waiting()!) } : {}),
      ...(state === 'working' ? { working: true } : {}),
      ...(state === 'failed' ? { failed: true } : {}),
      ...(asked ? { replyFrom: name(asked.to) } : {}),
      ...(timer?.nextAt !== undefined ? { timer: { name: timer.name, at: timer.nextAt } } : {}),
    }
  })
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export function useWork() {
  const branches = useOpenBranches()
  const todos = useDocOf(() => ROOT, TodosDoc)
  const log = useDocOf(() => ROOT, MessagesDoc)
  const timers = useProvided(WaitTimers, () => null)
  const automations = useEnabled('automations')
  const todosOn = useEnabled('todos')
  const branchFacts = mapArray(branches, (id) => ({ id, facts: useBranchFacts(id) }))
  const factsOf = createMemo(() => new Map(branchFacts().map((row) => [row.id, row.facts])))
  const ready = () =>
    (!todosOn() || todos() !== undefined) &&
    log() !== undefined &&
    (!automations() || timers() !== undefined)
  const items = createMemo(() =>
    workItems({
      branches: branches(),
      facts: (id) => factsOf().get(id)!(),
      todos: todos()?.items ?? [],
      questions: (log() ?? emptyMessages).messages
        .filter(openQuestion)
        .map((m) => ({ id: m.id, from: m.from, at: m.at, title: markdownText(m.text, true) })),
      timers: (timers() ?? []).flatMap((t) =>
        t.nextAt === undefined ? [] : [{ ...t, nextAt: t.nextAt }],
      ),
    }),
  )
  return { ready, items }
}
