import type { ConversationId } from '@earendil-works/pi-durable'
import type { Todo, TodoPriority } from '../todos/refs.ts'

export const SURFACE = 'work'

export const SECTIONS = ['approval', 'blocked', 'running', 'scheduled', 'backlog'] as const
export type Section = (typeof SECTIONS)[number]
export const sectionTitle: Record<Section, string> = {
  approval: 'Awaiting approval',
  blocked: 'Blocked',
  running: 'Running',
  scheduled: 'Scheduled',
  backlog: 'Backlog',
}

export type Facts = {
  title: string
  inputAt: number
  question?: number
  preview?: boolean
  landing?: 'submitted' | 'landing'
  paused?: boolean
  waiting?: string
  working?: boolean
  failed?: boolean
  timer?: { name: string; at: number }
}

export type Timer = { id?: string; name: string; nextAt: number; subscribers: readonly number[] }
export type Question = {
  id: number
  from: ConversationId | 'user' | 'remote'
  at: number
  title: string
}

export type Item = {
  key: string
  kind: 'branch' | 'todo' | 'question' | 'automation'
  section: Section
  title: string
  reason: string
  at: number
  next?: { label: string; at: number }
  priority?: TodoPriority
  conversation?: ConversationId
  question?: number
  automation?: string
  todos: number[]
}

const rank = (priority: TodoPriority | undefined) =>
  priority === 'high' ? 0 : priority === 'normal' ? 1 : priority === 'low' ? 2 : 3

const highest = (todos: readonly Todo[]) =>
  todos.map((todo) => todo.priority ?? 'normal').toSorted((a, b) => rank(a) - rank(b))[0]

type BranchItem = Pick<Item, 'section' | 'reason'> & Partial<Pick<Item, 'next' | 'question'>>

function branchState(facts: Facts): BranchItem {
  if (facts.question !== undefined)
    return {
      section: 'approval',
      reason: facts.preview ? 'Preview awaits you' : 'Question for you',
      question: facts.question,
    }
  if (facts.landing)
    return {
      section: 'running',
      reason: facts.landing === 'landing' ? 'Landing' : 'Submitted to the lander',
    }
  if (facts.waiting) return { section: 'blocked', reason: facts.waiting }
  if (facts.paused) return { section: 'blocked', reason: 'Paused' }
  if (facts.working) return { section: 'running', reason: 'Working' }
  if (facts.failed) return { section: 'blocked', reason: 'Last run failed' }
  if (facts.timer)
    return {
      section: 'scheduled',
      reason: 'Idle',
      next: { label: `Next check · ${facts.timer.name}`, at: facts.timer.at },
    }
  return { section: 'backlog', reason: 'Idle · No scheduled check found' }
}

const branchOf = (todo: Todo, open: ReadonlySet<ConversationId>) =>
  todo.conversation !== undefined && open.has(todo.conversation as ConversationId)
    ? (todo.conversation as ConversationId)
    : undefined

export function workItems(input: {
  branches: readonly ConversationId[]
  facts: (id: ConversationId) => Facts
  todos: readonly Todo[]
  questions: readonly Question[]
  timers: readonly Timer[]
}): Item[] {
  const open = new Set(input.branches)
  const linked = new Map<ConversationId, Todo[]>()
  const items: Item[] = []
  for (const todo of input.todos) {
    if (todo.done !== undefined) continue
    const link = branchOf(todo, open)
    if (link !== undefined) {
      linked.set(link, [...(linked.get(link) ?? []), todo])
      continue
    }
    if (todo.owner === 'user') continue
    items.push({
      key: `todo:${todo.id}`,
      kind: 'todo',
      section: 'backlog',
      title: todo.text,
      reason:
        todo.conversation === undefined
          ? 'To-do · No linked work'
          : `To-do · #${todo.conversation} is not an open branch`,
      at: todo.at,
      priority: todo.priority ?? 'normal',
      todos: [todo.id],
    })
  }
  for (const id of input.branches) {
    const facts = input.facts(id)
    const todos = linked.get(id) ?? []
    const state = branchState(facts)
    items.push({
      key: `conversation:${id}`,
      kind: 'branch',
      conversation: id,
      title: facts.title,
      at: state.next?.at ?? facts.inputAt,
      ...state,
      priority: todos.length ? highest(todos) : undefined,
      todos: todos.map((todo) => todo.id),
    })
  }
  const asked = new Map<string, Question[]>()
  for (const question of input.questions) {
    if (typeof question.from === 'number' && open.has(question.from)) continue
    asked.set(String(question.from), [...(asked.get(String(question.from)) ?? []), question])
  }
  for (const [from, questions] of asked) {
    const [first] = questions.toSorted((a, b) => a.at - b.at)
    items.push({
      key: `questions:${from}`,
      kind: 'question',
      section: 'approval',
      title: first.title,
      reason: questions.length === 1 ? 'Question for you' : `${questions.length} questions for you`,
      at: first.at,
      question: first.id,
      ...(typeof first.from === 'number' ? { conversation: first.from } : {}),
      todos: [],
    })
  }
  for (const timer of input.timers) {
    if (timer.subscribers.some((id) => open.has(id as ConversationId))) continue
    items.push({
      key: `automation:${timer.id ?? timer.name}`,
      ...(timer.id === undefined ? {} : { automation: timer.id }),
      kind: 'automation',
      section: 'scheduled',
      title: timer.name,
      reason: 'Automation',
      at: timer.nextAt,
      next: { label: 'Next run', at: timer.nextAt },
      todos: [],
    })
  }
  return items.toSorted(
    (a, b) =>
      SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section) ||
      rank(a.priority) - rank(b.priority) ||
      a.at - b.at ||
      a.key.localeCompare(b.key),
  )
}
