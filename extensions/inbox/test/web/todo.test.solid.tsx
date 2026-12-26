import type { ConversationId } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ROOT } from '@/sdk/solid'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import type { SystemInfo } from '../../../../shared/protocol.ts'
import type { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { definePoint, provide } from '../../../../web/src/sdk/types.ts'
import { MessagesDoc } from '../../../messages/refs.ts'
import type { Message } from '../../../messages/refs.ts'
import { FILTER, SELECTED } from '../../items.web.ts'
import { FollowUpsDoc, InboxDoc } from '../../refs.ts'
import type { FollowUpReceipt, Item } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  actions: [] as { name: string; args: unknown; to?: number; source: string | null }[],
  subscriptions: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  refuse: new Set<string>(),
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { FakeSource, fakeSubscriptions } = await import('../../../../test/web/fake-source.ts')
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = input as string
    const name = /^\/api\/extensions\/\w+\/actions\/(\w+)$/.exec(path)?.[1]
    if (!name) return subscriptions.handle(path, init) ?? Response.json({ ok: true })
    const { args, conversationId } = JSON.parse(init!.body as string)
    if (name === 'followUpStatus') return Response.json({ result: { status: 'replied' } })
    const source = new Headers(init?.headers).get(SOURCE_HEADER)
    harness.actions.push({
      name,
      args,
      ...(name === 'submitFollowUp' && { to: conversationId }),
      source,
    })
    if (harness.refuse.has(name))
      return Response.json({ error: `${name} refused` }, { status: 500 })
    if (name === 'standing') return Response.json({ result: 69 })
    return Response.json({
      result: name === 'submitFollowUp' ? { to: conversationId, submissionId: 900, at: 1 } : {},
    })
  }
  const subscriptions = fakeSubscriptions(harness.sources, (path, init) => fetch(path, init))
  harness.subscriptions = subscriptions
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
  return { ...sdk, Header: () => null, Sidebar: () => null, useViewport: () => () => 'desktop' }
})

import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { InboxSurface } from '../../surface.solid.tsx'
import { FollowUp, InboxItems } from '../../ui.solid.tsx'

const agent = createAgent()
const todo = (id: number, fields: Partial<Item> = {}): Item => ({
  id,
  kind: 'todo',
  text: `To-do ${id}`,
  owner: 'user',
  at: id,
  ...fields,
})

beforeEach(() => {
  harness.actions.length = 0
  harness.refuse.clear()
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
  for (const key of [FILTER, SELECTED]) uiState.delete(key)
  store.start()
  const source = harness.sources.at(-1)!
  source.open()
  source.send('system', {
    process: { pid: 1, generation: 1 },
    persistence: { path: '/project/state.sqlite' },
  } as unknown as SystemInfo)
})
afterEach(async () => {
  store.stop()
  await registry.setLoaders({})
  vi.unstubAllGlobals()
})

const applied = async () => {
  await settle()
  flush()
  await settle()
}
const send = async (
  items: Item[],
  {
    messages = [],
    receipts = {},
  }: { messages?: Message[]; receipts?: Record<string, FollowUpReceipt> } = {},
) => {
  const root = harness.subscriptions!.of(ROOT)!
  root.send('doc', { kind: MessagesDoc.kind, value: { messages, next: 99 } })
  root.send('doc', { kind: InboxDoc.kind, value: { next: 99, items } })
  await applied()
  if (
    harness.subscriptions!.subscriptions.some(
      (s) => !s.closed && s.docs.includes(FollowUpsDoc.kind),
    )
  )
    harness
      .subscriptions!.of(ROOT)!
      .send('doc', { kind: FollowUpsDoc.kind, value: { items: receipts } })
  await applied()
}
async function open(...args: Parameters<typeof send>) {
  const container = renderSolid(() => <InboxSurface />)
  await applied()
  await send(...args)
  return {
    container,
    rows: () =>
      [...container.querySelectorAll('[data-inbox-row]')].map((row) =>
        row.getAttribute('data-inbox-row'),
      ),
    row: (key: string) => container.querySelector(`[data-inbox-row="${key}"]`)!,
    pane: () => container.querySelector('[data-inbox-item]')!,
    alert: () => container.querySelector('[role="alert"]:not(:empty)')?.textContent,
  }
}
const control = (label: string) => {
  const found = agent.snapshot().find((entry) => !entry.offPage && entry.label === label)
  if (!found) throw new Error(`Missing control: ${label}`)
  return found
}
const act = async (label: string, action: string, ...args: string[]) => {
  expect(await agent.act({ steps: [{ ref: control(label).ref, action, args }] })).toMatchObject({
    ok: true,
  })
  await applied()
}
const press = (label: string) => act(label, 'press')
const set = (label: string, value: string) => act(label, 'setValue', value)
const field = (label: string) =>
  document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)
const checked = (label: string) =>
  document.querySelector(`[aria-label="${label}"] [data-checked]`)?.textContent

it('adds a to-do with a priority and due date, and keeps what was typed when that is refused', async () => {
  const { container, alert } = await open([])
  expect(container.querySelector('[data-new-todo-details]')).toBeNull()
  await set('To-do text', 'Ship it')
  await set('Priority of the new to-do', 'high')
  await set('Due date of the new to-do', '2027-07-20')
  harness.refuse.add('add')
  await press('Add the to-do')
  expect(alert()).toContain('add refused')
  expect(field('To-do text')?.value).toBe('Ship it')
  expect(field('Due date of the new to-do')?.value).toBe('2027-07-20')
  expect(checked('Priority of the new to-do')).toBe('high')

  harness.refuse.clear()
  await press('Add the to-do')
  expect(harness.actions.at(-1)).toEqual({
    name: 'add',
    args: { text: 'Ship it', owner: 'user', priority: 'high', due: '2027-07-20' },
    source: 'agent',
  })
  expect(field('To-do text')?.value).toBe('')
  await set('To-do text', 'Next')
  await press('Add the to-do')
  expect(harness.actions.at(-1)?.args).toEqual({ text: 'Next', owner: 'user' })
})

it('changes priority and due date in place, reorders the list and keeps the to-do on screen', async () => {
  const { rows, row, pane, alert } = await open([todo(1), todo(2)])
  expect(rows()).toEqual(['todo:1', 'todo:2'])
  await press('Read To-do 2 (todo:2)')
  await set('Due date of #2', '2020-01-02')
  expect(harness.actions).toEqual([
    { name: 'update', args: { id: 2, due: '2020-01-02' }, source: 'agent' },
  ])
  await set('Priority of #2', 'high')
  await send([todo(1), todo(2, { due: '2020-01-02', priority: 'high' })])
  expect(rows()).toEqual(['todo:2', 'todo:1'])
  expect(row('todo:2').textContent).toMatch(/overdue.*high/)
  expect(pane().getAttribute('data-inbox-item')).toBe('todo:2')

  harness.refuse.add('update')
  await press('Clear Due date of #2')
  expect(harness.actions.at(-1)?.args).toEqual({ id: 2, due: null })
  expect(alert()).toContain('update refused')
  expect(field('Due date of #2')?.value).toBe('2020-01-02')
  await set('Priority of #2', 'low')
  expect(checked('Priority of #2')).toBe('high')
  expect(rows()).toEqual(['todo:2', 'todo:1'])

  harness.refuse.clear()
  await press('Clear Due date of #2')
  await send([todo(1), todo(2, { priority: 'high' })])
  expect(alert()).toBeUndefined()
  expect(field('Due date of #2')?.value).toBe('')
  expect(row('todo:2').textContent).not.toContain('overdue')
})

it('records a date a person types once they leave the field, not at every keystroke', async () => {
  await open([todo(1)])
  const input = field('Due date of #1')!
  const type = (value: string) => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }))
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  input.focus()
  type('0002-03-04')
  await applied()
  type('2027-03-04')
  await applied()
  expect(harness.actions).toEqual([])
  input.blur()
  await applied()
  expect(harness.actions).toEqual([
    { name: 'update', args: { id: 1, due: '2027-03-04' }, source: 'person' },
  ])
})

it('edits the text, keeping the draft through other changes and a refusal', async () => {
  const { container, pane, alert } = await open([todo(1), todo(2)])
  await press('Edit #1')
  await set('Text of #1', 'Better words')
  await send([todo(1, { priority: 'low' }), todo(2)])
  expect(pane().getAttribute('data-inbox-item')).toBe('todo:1')
  harness.refuse.add('update')
  await press('Save text')
  expect(alert()).toContain('update refused')
  const text = () => container.querySelector<HTMLTextAreaElement>('[aria-label="Text of #1"]')
  expect(text()?.value).toBe('Better words')
  harness.refuse.clear()
  await press('Save text')
  expect(harness.actions.at(-1)?.args).toEqual({ id: 1, text: 'Better words' })
  expect(text()).toBeNull()
})

it('reopens a completed to-do and shows it among the open ones', async () => {
  const { rows, pane, alert } = await open([todo(1), todo(2, { done: 9, priority: 'high' })])
  await press('Completed to-dos · 1')
  await press('Read To-do 2 (todo:2)')
  harness.refuse.add('reopen')
  await press('Reopen #2: To-do 2')
  expect(alert()).toContain('reopen refused')
  harness.refuse.clear()
  await press('Reopen #2: To-do 2')
  expect(harness.actions.at(-1)).toEqual({ name: 'reopen', args: { id: 2 }, source: 'agent' })
  await send([todo(1), todo(2, { priority: 'high' })])
  expect(rows()).toEqual(['todo:2', 'todo:1'])
  expect(pane().getAttribute('data-inbox-item')).toBe('todo:2')
  expect(pane().querySelector('[data-todo-details="2"]')).not.toBeNull()
})

it('writes to @ultimate about a to-do, beside a stored v1 receipt', async () => {
  const { pane } = await open([todo(3, { text: 'Renew the cert' })], {
    receipts: { 'todo:3': { to: 40 as ConversationId, submissionId: 412, at: 5 } },
  })
  expect(pane().querySelector('[data-follow-up-receipt="412"]')?.textContent).toMatch(
    /Sent to.*#40.*Reply arrived/,
  )
  await set('Prompt for @ultimate', 'Which store?')
  harness.refuse.add('submitFollowUp')
  await press('Send prompt to @ultimate')
  expect(pane().textContent).toContain('submitFollowUp refused')
  expect(pane().querySelector('[data-follow-up-receipt="412"]')).not.toBeNull()
  expect(pane().querySelector<HTMLTextAreaElement>('[data-follow-up] textarea')?.value).toBe(
    'Which store?',
  )
  harness.refuse.clear()
  await press('Send prompt to @ultimate')
  expect(harness.actions.at(-1)).toEqual({
    name: 'submitFollowUp',
    args: {
      item: 'todo:3',
      text: 'About my to-do #3: Renew the cert\n\nWhich store?',
      images: [],
    },
    to: 69,
    source: 'agent',
  })
  expect(pane().querySelector('[data-follow-up-receipt="900"]')).not.toBeNull()
})

it('asks the asking branch about its question without answering it', async () => {
  await open([], {
    messages: [
      {
        id: 7,
        from: 40 as ConversationId,
        to: 'user',
        text: '**Pick a colour**',
        at: 10,
        reply: true,
        state: 'delivered',
      },
    ],
  })
  await press('Ask #40 about this')
  await set('Prompt for branch #40', 'Why two?')
  await press('Send prompt to branch #40')
  expect(harness.actions).toEqual([
    {
      name: 'submitFollowUp',
      args: {
        item: 'message:7',
        text: 'About your question #7 (“Pick a colour”), sent from the Inbox. This is not an answer: the question stays open.\n\nWhy two?',
        images: [],
      },
      to: 40,
      source: 'agent',
    },
  ])
})

it('shows a provided item’s heading, references and follow-up box from v1’s contract', async () => {
  await registry.setLoaders({
    'extensions/mail/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(InboxItems, () => () => [
            {
              key: 'mail:a1',
              at: 1,
              due: '2020-01-02',
              tag: 'mail',
              title: 'Invoice',
              heading: () => <span>Invoice from the bank</span>,
              pane: () => (
                <FollowUp
                  at={1}
                  context="About mail a1"
                  focus
                  item="mail:a1"
                  label="@ultimate"
                  placeholder="Ask…"
                  to={() => 69 as ConversationId}
                />
              ),
            },
          ]),
          provide(
            definePoint<{ id: number; text: string }, unknown>('todos.references'),
            (props: { id: number; text: string }) => <span>{`File for ${props.id}`}</span>,
          ),
        ],
      },
    }),
  })
  const { pane, row } = await open([todo(3)])
  expect(row('mail:a1').textContent).toContain('overdue')
  expect(pane().querySelector('h2')?.textContent).toBe('Invoice from the bank')
  expect(document.activeElement).toBe(pane().querySelector('textarea'))
  await set('Prompt for @ultimate', 'Pay it')
  await press('Send prompt to @ultimate')
  expect(harness.actions.at(-1)).toMatchObject({
    name: 'submitFollowUp',
    args: { item: 'mail:a1', text: 'About mail a1\n\nPay it' },
    to: 69,
  })
  await press('Read To-do 3 (todo:3)')
  expect(pane().textContent).toContain('File for 3')
})

it('links bare web and Obsidian URLs in an open to-do', async () => {
  const web = 'https://example.com/a?b=1'
  const note = 'obsidian://open?vault=my-vault&file=Project%20Notes'
  const { pane } = await open([todo(1, { text: `Think (${note}), then see ${web}.` })])
  expect(
    [...pane().querySelectorAll('[data-href]')].map((link) => link.getAttribute('data-href')),
  ).toEqual([note, web])
})
