import type { ConversationId } from '@earendil-works/pi-durable'
import type { Item as InboxItem, Priority } from '../inbox/refs.ts'
import type { ProjectPlan } from './plans.web.ts'
import type { PlanProject, PlanTodo } from './refs.ts'

export const SURFACE = 'work'

export const SECTIONS = [
  'next',
  'hold',
  'ideas',
  'approval',
  'blocked',
  'running',
  'scheduled',
  'idle',
] as const
export type Section = (typeof SECTIONS)[number]
export const sectionTitle: Record<Section, string> = {
  next: 'Next',
  hold: 'On hold',
  ideas: 'Ideas and unapproved',
  approval: 'Awaiting approval',
  blocked: 'Blocked',
  running: 'Running',
  scheduled: 'Scheduled',
  idle: 'Idle',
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

export type Timer = { id: string; name: string; nextAt: number; subscribers: readonly number[] }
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
  priority?: Priority
  conversation?: ConversationId
  question?: number
  automation?: string
  todos: number[]
  project?: PlanProject
  place?: number
}

const rank = (priority: Priority | undefined) =>
  priority === 'high' ? 0 : priority === 'normal' ? 1 : priority === 'low' ? 2 : 3

const highest = (todos: readonly InboxItem[]) =>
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
  return { section: 'idle', reason: 'Idle · No scheduled check found' }
}

const approval = ({ approved }: Pick<InboxItem, 'approved'>) =>
  approved ? `Approved #${approved.conversation}/${approved.entry}` : 'Not approved'

function outcome(todo: PlanTodo | InboxItem, link?: string, project?: PlanProject): Item {
  return {
    key: `${project ? project.url + '/' : ''}todo:${todo.id}`,
    project,
    kind: 'todo',
    section: todo.hold ? 'hold' : todo.approved ? 'next' : 'ideas',
    title: todo.text,
    reason: [todo.hold && `Waits for ${todo.hold}`, approval(todo), link]
      .filter(Boolean)
      .join(' · '),
    at: todo.at,
    priority: todo.priority ?? 'normal',
    todos: [todo.id],
  }
}

export function workItems(input: {
  here?: string
  plans?: readonly ProjectPlan[]
  branches: readonly ConversationId[]
  facts: (id: ConversationId) => Facts
  todos: readonly InboxItem[]
  questions: readonly Question[]
  timers: readonly Timer[]
}): Item[] {
  const open = new Map(input.branches.map((id) => [id, branchState(input.facts(id))]))
  const linked = new Map<ConversationId, InboxItem[]>()
  const items: Item[] = []
  for (const todo of input.todos) {
    if (todo.kind !== 'todo' || todo.done !== undefined) continue
    const link = todo.conversation
    const branch = link !== undefined ? open.get(link) : undefined
    const pending = todo.approved && (branch?.section === 'idle' || branch?.section === 'scheduled')
    if (link !== undefined && branch && !todo.hold && !pending) {
      linked.set(link, [...(linked.get(link) ?? []), todo])
      continue
    }
    if (todo.owner === 'user') continue
    items.push(
      outcome(
        todo,
        link === undefined
          ? undefined
          : branch
            ? `Linked to #${link}`
            : `#${link} is not an open branch`,
      ),
    )
  }
  for (const [id, state] of open) {
    const facts = input.facts(id)
    const todos = linked.get(id) ?? []
    items.push({
      key: `conversation:${id}`,
      kind: 'branch',
      conversation: id,
      title: facts.title,
      at: state.next?.at ?? facts.inputAt,
      ...state,
      reason: [
        state.reason,
        ...todos.filter((todo) => todo.approved).map((todo) => `${todo.text} · ${approval(todo)}`),
      ].join(' · '),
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
      key: `automation:${timer.id}`,
      automation: timer.id,
      kind: 'automation',
      section: 'scheduled',
      title: timer.name,
      reason: 'Automation',
      at: timer.nextAt,
      next: { label: 'Next run', at: timer.nextAt },
      todos: [],
    })
  }
  for (const plan of input.plans ?? []) {
    if ('todos' in plan)
      for (const todo of plan.todos) items.push(outcome(todo, undefined, plan.project))
  }
  const name = (item: Item) => item.project?.name ?? input.here ?? ''
  const sorted = items.toSorted(
    (a, b) =>
      SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section) ||
      rank(a.priority) - rank(b.priority) ||
      a.at - b.at ||
      name(a).localeCompare(name(b)) ||
      a.key.localeCompare(b.key, undefined, { numeric: true }),
  )
  for (const [index, item] of sorted.entries()) {
    if (item.section !== 'next') break
    item.place = index + 1
  }
  return sorted
}
