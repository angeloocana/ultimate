import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { ROOT } from '@/sdk/solid'
import type { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { InboxDoc } from '../../../inbox/refs.ts'
import type { Item } from '../../../inbox/refs.ts'
import { MessagesDoc } from '../../../messages/refs.ts'
import { StandingDoc } from '../../../subagents/refs.ts'

const harness = vi.hoisted(() => ({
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
  return { ...sdk, Header: () => null, Sidebar: () => null }
})

import { store } from '../../../../web/src/sdk/client.ts'
import { Work } from '../../surface.solid.tsx'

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
  const applied = async () => {
    await settle()
    flush()
    await settle()
  }
  await applied()
  expect(container.textContent).toContain('Loading…')
  const todo = (id: number, fields: Partial<Item>): Item => ({
    id,
    kind: 'todo',
    owner: 'ultimate',
    text: `To-do ${id}`,
    at: id,
    ...fields,
  })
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
      next: 4,
      items: [
        todo(1, { conversation: branch, priority: 'high' }),
        todo(2, { approved: { conversation: 2, entry: 12 } }),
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
    ['next', ['todo:2']],
    ['approval', ['questions:2']],
    ['scheduled', ['automation:A1']],
    ['idle', ['conversation:40']],
  ])
  const row = container.querySelector('[data-work-row="conversation:40"]')!
  expect(row.textContent).toMatch(/to-do 1.*high.*Fix the build/)
})
