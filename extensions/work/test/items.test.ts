import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { workItems } from '../items.web.ts'
import type { Facts } from '../items.web.ts'
import type { Item } from '../../inbox/refs.ts'

const id = (n: number) => n as ConversationId
const todo = (n: number, fields: Partial<Item> = {}): Item => ({
  id: n,
  kind: 'todo',
  text: `To-do ${n}`,
  owner: 'ultimate',
  at: n,
  ...fields,
})
const idle = (title: string, inputAt = 0): Facts => ({ title, inputAt })

type Input = Parameters<typeof workItems>[0]

function rows(input: Partial<Omit<Input, 'facts'>> & { facts?: Record<number, Facts> }) {
  const facts = input.facts ?? {}
  return workItems({
    branches: Object.keys(facts).map((key) => id(Number(key))),
    todos: [],
    questions: [],
    timers: [],
    ...input,
    facts: (n) => facts[n],
  }).map(({ key, section, reason, priority, next, todos }) => ({
    key,
    section,
    reason,
    ...(priority ? { priority } : {}),
    ...(next ? { next } : {}),
    ...(key.startsWith('conversation:') && todos.length ? { todos } : {}),
  }))
}

it('joins a to-do to a branch only by its link and shows a recheck as a next check, not a resume', () => {
  const recheck = Date.UTC(2026, 11, 17, 17, 36)
  expect(
    rows({
      facts: {
        100: { ...idle('Try the two-line layout'), timer: { name: 'A7 recheck', at: recheck } },
        200: idle('Older idle branch'),
      },
      todos: [
        todo(1, { text: 'Trial on #100 rechecks at 12:36', priority: 'high' }),
        todo(2, { text: 'Same trial', priority: 'high', conversation: id(100) }),
        todo(3, { text: 'Follow-up', priority: 'low', conversation: id(100) }),
        todo(4, { text: 'Done one', conversation: id(200), done: 9 }),
      ],
      timers: [{ id: 'A7', name: 'A7 recheck', nextAt: recheck, subscribers: [100] }],
    }),
  ).toEqual([
    { key: 'todo:1', section: 'ideas', reason: 'Not approved', priority: 'high' },
    {
      key: 'conversation:100',
      section: 'scheduled',
      reason: 'Idle',
      priority: 'high',
      next: { label: 'Next check · A7 recheck', at: recheck },
      todos: [2, 3],
    },
    { key: 'conversation:200', section: 'idle', reason: 'Idle · No scheduled check found' },
  ])
})

it('keeps unknowns visible: stale links, questions from elsewhere and timers that wake no branch', () => {
  expect(
    rows({
      facts: { 100: { ...idle('Asks'), question: 51, preview: true } },
      todos: [
        todo(1, { conversation: id(999) }),
        todo(2, { owner: 'user' }),
        todo(3, { owner: 'user', conversation: id(100) }),
        todo(4, { kind: 'failure', conversation: id(100) }),
        todo(5, { kind: 'failure', conversation: id(5) }),
      ],
      questions: [
        { id: 51, from: id(100), at: 1, title: 'Approve the preview?' },
        { id: 52, from: id(5), at: 2, title: 'Which plan?' },
        { id: 53, from: id(5), at: 3, title: 'Which day?' },
      ],
      timers: [
        { id: 'A3', name: 'Nightly backup', nextAt: 50, subscribers: [5] },
        { id: 'A4', name: 'Nightly backup', nextAt: 60, subscribers: [] },
      ],
    }),
  ).toEqual([
    {
      key: 'todo:1',
      section: 'ideas',
      reason: 'Not approved · #999 is not an open branch',
      priority: 'normal',
    },
    {
      key: 'conversation:100',
      section: 'approval',
      reason: 'Preview awaits you',
      priority: 'normal',
      todos: [3],
    },
    { key: 'questions:5', section: 'approval', reason: '2 questions for you' },
    {
      key: 'automation:A3',
      section: 'scheduled',
      reason: 'Automation',
      next: { label: 'Next run', at: 50 },
    },
    {
      key: 'automation:A4',
      section: 'scheduled',
      reason: 'Automation',
      next: { label: 'Next run', at: 60 },
    },
  ])
})

it('orders blocked work by why it waits, and running work by priority then age', () => {
  expect(
    rows({
      facts: {
        1: {
          ...idle('Rate limited'),
          working: true,
          waiting: 'Waiting on rate limit · retry 13:00',
        },
        2: { ...idle('Paused'), paused: true, working: true },
        3: { ...idle('Paused while rate limited'), paused: true, waiting: 'Retry 14:00' },
        4: { ...idle('Failed'), failed: true },
        5: { ...idle('Landing', 9), landing: 'landing' },
        6: { ...idle('Working', 1), working: true },
      },
      todos: [todo(9, { conversation: id(5), priority: 'high' })],
    }).map(({ key, section, reason }) => `${section} ${key} ${reason}`),
  ).toEqual([
    'blocked conversation:1 Waiting on rate limit · retry 13:00',
    'blocked conversation:2 Paused',
    'blocked conversation:3 Retry 14:00',
    'blocked conversation:4 Last run failed',
    'running conversation:5 Landing',
    'running conversation:6 Working',
  ])
})

it('orders only approved outcomes, keeps holds and idle links visible, and shows active work once', () => {
  const approved = { conversation: 2, entry: 12 }
  const items = rows({
    facts: { 40: idle('Waiting'), 41: { ...idle('Building'), working: true } },
    todos: [
      todo(1, { text: 'Approved #2/12', priority: 'high' }),
      todo(2, { approved, conversation: id(40) }),
      todo(3, { approved, hold: 'a test device', conversation: id(41) }),
      todo(4, { approved, priority: 'high' }),
      todo(5, { approved, conversation: id(41) }),
      todo(6, { hold: 'feedback' }),
    ],
  })
  expect(items.map(({ section, key }) => `${section} ${key}`)).toEqual([
    'next todo:4',
    'next todo:2',
    'hold todo:3',
    'hold todo:6',
    'ideas todo:1',
    'running conversation:41',
    'idle conversation:40',
  ])
  expect(items[1].reason).toBe('Approved #2/12 · Linked to #40')
  expect(items[2].reason).toBe('Waits for a test device · Approved #2/12 · Linked to #41')
  expect(items[3].reason).toBe('Waits for feedback · Not approved')
  expect(items[5].todos).toEqual([5])
})

it('ranks outcomes across projects without conflating equal names or project-local ids', () => {
  const approved = { conversation: 3, entry: 9 }
  const outcome = { id: 1, priority: 'normal' as const, text: 'Remote plan', at: 1, approved }
  const project = { name: 'app', url: 'http://localhost:1001' }
  const items = workItems({
    branches: [],
    questions: [],
    timers: [],
    facts: () => idle(''),
    here: 'beta',
    todos: [todo(1, { approved }), todo(2, { approved, priority: 'high' })],
    plans: [
      { project, todos: [outcome, { ...outcome, id: 2, hold: 'supplies' }] },
      { project: { ...project, url: 'http://localhost:1002' }, todos: [outcome] },
    ],
  })
  expect(items.map(({ key, place }) => [key, place])).toEqual([
    ['todo:2', 1],
    ['http://localhost:1001/todo:1', 2],
    ['http://localhost:1002/todo:1', 3],
    ['todo:1', 4],
    ['http://localhost:1001/todo:2', undefined],
  ])
})
