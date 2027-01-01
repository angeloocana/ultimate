import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { createSignal, flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { ROOT } from '@/sdk/solid'
import type { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { InboxDoc } from '../../../inbox/refs.ts'
import type { Item } from '../../../inbox/refs.ts'
import { MessagesDoc } from '../../../messages/refs.ts'
import { StandingDoc } from '../../../subagents/refs.ts'
import type { ProjectPlan, usePlans } from '../../plans.web.ts'

const harness = vi.hoisted(() => ({
  other: undefined as ReturnType<typeof usePlans> | undefined,
  sources: [] as FakeSource[],
  subscriptions: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  automations: [
    {
      id: 'A1',
      name: 'Nightly backup',
      enabled: true,
      trigger: 'every day',
      schedule: { kind: 'every', ms: 86_400_000 },
      nextAt: 4_000_000_000_000,
      subscribers: ['ultimate'],
      fires: 0,
      createdAt: 0,
      updatedAt: 0,
    },
  ],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { FakeSource, fakeSubscriptions } = await import('../../../../test/web/fake-source.ts')
  const subscriptions = fakeSubscriptions(harness.sources, (path) =>
    Response.json({
      result: path.endsWith('/automations/actions/list') ? harness.automations : null,
    }),
  )
  harness.subscriptions = subscriptions
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) =>
    subscriptions.handle(input as string, init) ?? Response.json({ result: null })
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})
vi.mock('@/sdk/solid', async (importOriginal) => {
  const sdk = await importOriginal<typeof import('@/sdk/solid')>()
  return {
    ...sdk,
    Header: () => null,
    Sidebar: () => null,
    useEnabled: () => () => harness.other !== undefined,
  }
})
vi.mock('../../plans.web.ts', () => ({ usePlans: () => harness.other }))

import { store } from '../../../../web/src/sdk/client.ts'
import { Work } from '../../surface.solid.tsx'

const agent = createAgent()
const applied = async () => {
  await settle()
  flush()
  await settle()
}
const todo = (id: number, fields: Partial<Item>): Item => ({
  id,
  kind: 'todo',
  owner: 'ultimate',
  text: `To-do ${id}`,
  at: id,
  ...fields,
})

it('joins open branches, Inbox to-dos, questions and recurring automations once all have loaded', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => store.stop())
  const source = harness.sources.at(-1)!
  source.open()
  const [ultimate, branch] = [2 as ConversationId, 40 as ConversationId]
  source.send('conversations', [
    { id: ultimate, busy: false, title: '@ultimate', label: 'agent' },
    {
      id: branch,
      busy: false,
      title: 'Fix the build',
      branchOf: { conversationId: ultimate, at: 1 as EntryId },
    },
  ])
  const container = renderSolid(() => <Work />)
  await applied()
  expect(container.textContent).toContain('Loading…')
  const root = harness.subscriptions!.of(ROOT)!
  root.send('doc', { kind: StandingDoc.kind, value: { ultimate } })
  root.send('doc', {
    kind: MessagesDoc.kind,
    value: {
      next: 8,
      messages: [
        {
          id: 7,
          from: ultimate,
          to: 'user',
          text: '**Which plan?**',
          at: 5,
          reply: true,
          state: 'delivered',
        },
      ],
    },
  })
  root.send('doc', {
    kind: InboxDoc.kind,
    value: {
      next: 5,
      items: [
        todo(1, { conversation: branch, priority: 'high' }),
        todo(2, { approved: { conversation: 2, entry: 12 } }),
        todo(3, { approved: { conversation: 2, entry: 13 }, priority: 'high' }),
        todo(4, {}),
      ],
    },
  })
  await applied()
  const sections = [...container.querySelectorAll('[data-work-section]')].map((section) => [
    section.getAttribute('data-work-section'),
    [...section.querySelectorAll('[data-work-row]')].map((row) =>
      row.getAttribute('data-work-row'),
    ),
  ])
  expect(sections).toEqual([
    ['next', ['todo:3', 'todo:2']],
    ['ideas', []],
    ['approval', ['questions:2']],
    ['scheduled', ['automation:A1']],
    ['idle', ['conversation:40']],
  ])
  expect(container.textContent).toContain('@ultimate·to-do 3')
  expect(agent.snapshot().some(({ label }) => label === 'Refresh plans')).toBe(false)
  const row = container.querySelector('[data-work-row="conversation:40"]')!
  expect(row.textContent).toMatch(/to-do 1.*high.*Fix the build/)
  const next = [...container.querySelectorAll('[data-work-section="next"] [data-work-row]')]
  expect(next.map((item) => item.getAttribute('aria-label'))).toEqual([
    'Open 1. To-do 3 (to-do 3)',
    'Open 2. To-do 2 (to-do 2)',
  ])
  const ideas = 'Ideas and unapproved · 1'
  for (const open of [true, false]) {
    const result = await agent.act({ steps: [{ ref: ideas, action: 'setOpen', args: [open] }] })
    expect(result.ok).toBe(true)
    await applied()
    expect(container.querySelector('[data-work-row="todo:4"]') !== null).toBe(open)
  }
  root.send('doc', { kind: InboxDoc.kind, value: { next: 5, items: [todo(4, {})] } })
  await applied()
  expect(container.querySelector('[data-work-section="next"]')!.textContent).toContain(
    'No approved outcomes in Next.',
  )
})

it('merges admitted plans, filters only plan rows and never calls an unread plan empty', async ({
  onTestFinished,
}) => {
  const [plans, setPlans] = createSignal<readonly ProjectPlan[] | undefined>(undefined)
  const [failed, setFailed] = createSignal(false)
  const refresh = vi.fn<() => Promise<void>>(async () => {})
  harness.other = { plans, failed, loading: () => !plans(), refresh }
  store.start()
  onTestFinished(() => {
    store.stop()
    harness.other = undefined
  })
  harness.sources.at(-1)!.open()
  const container = renderSolid(() => <Work />)
  await applied()
  const root = harness.subscriptions!.of(ROOT)!
  root.send('doc', { kind: MessagesDoc.kind, value: { next: 1, messages: [] } })
  root.send('doc', { kind: InboxDoc.kind, value: { next: 1, items: [] } })
  await applied()
  const approved = { conversation: 2, entry: 9 }
  const text = () => container.textContent
  const next = () =>
    [...container.querySelectorAll('[data-work-section="next"] [data-work-row]')].map((row) =>
      row.getAttribute('aria-label'),
    )
  const pick = async (from: string, to: string) => {
    const ref = `Filter plan: ${from}`
    const result = await agent.act({
      steps: [
        { ref, action: 'setOpen', args: [true] },
        { ref, action: 'press', args: [to] },
      ],
    })
    expect(result.error).toBeUndefined()
    await applied()
  }
  expect(text()).toContain('Reading other projects…')
  expect(text()).not.toMatch(/No approved outcomes|Nothing running/)

  root.send('doc', { kind: InboxDoc.kind, value: { next: 9, items: [todo(8, { approved })] } })
  const plan = (id: number, priority: 'high' | 'low') => [
    { id, text: `Remote ${id}`, at: id, priority, approved },
  ]
  setPlans([
    { project: { name: 'app', url: 'http://127.0.0.1:4750' }, todos: plan(1, 'high') },
    { project: { name: 'app', url: 'http://127.0.0.1:4751' }, todos: plan(1, 'low') },
    { project: { name: 'down', url: 'http://127.0.0.1:4752' }, unavailable: 'no-answer' },
  ])
  await applied()
  expect(next()).toEqual([
    'Open 1. Remote 1 (app :4750 to-do 1)',
    'Open 2. To-do 8 (This project to-do 8)',
    'Open 3. Remote 1 (app :4751 to-do 1)',
  ])
  expect(text()).toContain('Plan unavailable: down')
  expect(text()).toContain('Live activity · This project only')

  await pick('All projects', 'app :4751')
  expect(next()).toEqual(['Open 3. Remote 1 (app :4751 to-do 1)'])
  expect(text()).not.toContain('Plan unavailable')
  expect(container.querySelector('[data-work-row="automation:A1"]')).not.toBeNull()

  await pick('app :4751', 'down')
  expect(next()).toEqual([])
  expect(text()).toContain('Plan unavailable: down')
  expect(text()).not.toContain('No approved outcomes')

  await agent.act({ steps: [{ ref: 'Refresh plans', action: 'press' }] })
  expect(refresh).toHaveBeenCalledOnce()
  setPlans([])
  setFailed(true)
  await applied()
  expect(text()).toContain('Could not read other projects’ plans')
  expect(next()).toEqual(['Open 1. To-do 8 (This project to-do 8)'])
})
