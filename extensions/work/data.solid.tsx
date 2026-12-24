import type { ConversationId } from '@earendil-works/pi-durable'
import { createMemo, mapArray } from 'solid-js'
import { markdownText } from '@/components/markdown/parse.ts'
import {
  ParkedRuns,
  ROOT,
  RunWaitLabel,
  useConversationsById,
  useDocOf,
  useEnabled,
  useProvided,
} from '@/sdk/solid'
import { nextTimer } from '../../lib/waits.web.ts'
import { OverviewDoc } from '../conversations/refs.ts'
import { MessagesDoc } from '../messages/refs.ts'
import type { Message } from '../messages/refs.ts'
import {
  conversationState,
  emptyMessages,
  openQuestion,
  useUnderway,
  WaitTimers,
} from '../messages/ui.solid.tsx'
import { PreviewUp, useOpenBranches } from '../sidebar/ui.solid.tsx'
import { TodosDoc } from '../todos/refs.ts'
import { WorkspacesDoc } from '../workspaces/refs.ts'
import { workItems } from './items.web.ts'
import type { Facts } from './items.web.ts'

export function useWork() {
  const branches = useOpenBranches()
  const byId = useConversationsById()
  const overview = useDocOf(() => ROOT, OverviewDoc)
  const workspaces = useDocOf(() => ROOT, WorkspacesDoc)
  const log = useDocOf(() => ROOT, MessagesDoc)
  const todos = useDocOf(() => ROOT, TodosDoc)
  const parked = useProvided(ParkedRuns, () => null)
  const timers = useProvided(WaitTimers, () => null)
  const underway = useUnderway()
  const automationsOn = useEnabled('automations')
  const todosOn = useEnabled('todos')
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
      timers() ?? undefined,
    )
    const timer = nextTimer(id, timers() ?? undefined)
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
  const ready = () =>
    (!todosOn() || todos() !== undefined) &&
    log() !== undefined &&
    (!automationsOn() || timers() !== undefined)
  const items = createMemo(() => {
    const facts = new Map(perBranch().map((row) => [row.id, factsOf(row.id, row)]))
    return workItems({
      branches: branches(),
      facts: (id) => facts.get(id)!,
      todos: todos()?.items ?? [],
      questions: (log() ?? emptyMessages).messages
        .filter(openQuestion)
        .map((m) => ({ id: m.id, from: m.from, at: m.at, title: markdownText(m.text, true) })),
      timers: (timers() ?? []).flatMap((t) =>
        t.nextAt === undefined ? [] : [{ ...t, nextAt: t.nextAt }],
      ),
    })
  })
  return { ready, items }
}
