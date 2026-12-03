import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { createRoot, createSignal, flush, For } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { expectDistinctAgentNames } from './agent-names.ts'
import { FakeSource, fakeSubscriptions } from './fake-source.ts'
import { allowAgentNameCollisions, renderSolid } from './solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  posts: [] as { path: string; body: unknown; source: string | null }[],
  failSubmit: false,
}))
vi.mock('../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../web/src/sdk/store.ts')
  const { createApi } = await import('../../web/src/sdk/api.ts')
  const { createReads } = await import('../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../web/src/sdk/ui-state.ts')
  const subscriptions = (harness.server = fakeSubscriptions(harness.sources))
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    const answered = subscriptions.handle(path, init)
    if (answered) return answered
    if (path === '/api/models')
      return Response.json({ providers: [{ id: 'faux', name: 'Faux' }], models: [faux] })
    harness.posts.push({
      path,
      body: init?.body ? JSON.parse(init.body as string) : undefined,
      source: new Headers(init?.headers).get('x-ultimate-source'),
    })
    if (harness.failSubmit && path.endsWith('/submit'))
      return Response.json({ error: 'model offline' }, { status: 503 })
    return Response.json({ ok: true, submissionId: 1 })
  }
  const store = createStore({
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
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

import { fillComposer, getDraft } from '../../web/src/app/drafts.ts'
import { Composer } from '../../web/src/app/composer.solid.tsx'
import { Dock, StatusLine } from '../../web/src/app/shell.solid.tsx'
import { registry, store, uiState } from '../../web/src/sdk/client.ts'
import { Button } from '../../web/src/components/ui/button.solid.tsx'
import { ComposerRedirect, Dictation, provide, writingAs } from '../../web/src/sdk/solid.ts'
import type { ComposerTarget, SolidInboxProps } from '../../web/src/sdk/solid.ts'

const faux = { provider: 'faux', id: 'faux-1', available: true }
const agent = createAgent()

beforeEach(({ onTestFinished }) => {
  harness.sources.length = 0
  harness.posts.length = 0
  harness.failSubmit = false
  localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  store.start()
  onTestFinished(() => store.stop())
  harness.sources[0].open()
})
afterEach(() => vi.unstubAllGlobals())

async function show(
  id: number,
  docs: Record<string, unknown> = {},
  model = { provider: 'faux', modelId: 'faux-1' },
) {
  const conversation = parseConversationId(id)
  store.show(conversation)
  await settle()
  harness.server!.of(id)!.send('view', {
    conversation: { id: conversation },
    entries: [],
    docs: { 'pi.agent': { model }, ...docs },
  })
  await store.refreshModels()
  flush()
}

async function act(steps: { ref: string; action: string; args?: unknown[] }[]) {
  const result = await agent.act({ steps })
  await settle()
  flush()
  return result
}

const submits = () => harness.posts.filter((post) => post.path.endsWith('/submit'))

it('sends what an agent types as the agent’s, and clears the draft', async () => {
  await show(7)
  renderSolid(() => <Composer />)
  await settle()
  flush()
  expect(
    await act([
      { ref: 'Prompt for conversation #7', action: 'setValue', args: ['hello'] },
      { ref: 'Send prompt to conversation #7', action: 'press' },
    ]),
  ).toMatchObject({ ok: true })
  expect(submits()).toEqual([
    {
      path: '/api/conversations/7/submit',
      body: { text: 'hello', images: [] },
      source: 'agent',
    },
  ])
  expect(getDraft(7).get().text).toBe('')
  expect(localStorage.getItem('ultimate.draft.7')).toBeNull()
})

it('names a model its provider no longer lists, instead of asking for a login', async () => {
  // ultimate-v2, 2026-12-03: the gateway renamed gw/claude-code/opus; the composer said "Log in to gw" though the login
  // was fine, and the user could not tell the model was gone.
  await show(9, {}, { provider: 'faux', modelId: 'renamed-away' })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  expect(container.textContent).toContain('faux/renamed-away no longer exists. Pick a model.')
  expect(container.textContent).not.toContain('Log in to faux')
})

it('steers on Enter, queues a follow-up on Alt+Enter, cancels a queued input and stops the run', async () => {
  await show(8, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': { items: [{ id: 80, mode: 'followUp', content: 'queued later' }] },
  })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  const editor = container.querySelector<HTMLTextAreaElement>('#composer-input')!
  const type = async (text: string, keys: KeyboardEventInit) => {
    await act([{ ref: 'Prompt for conversation #8', action: 'setValue', args: [text] }])
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...keys }))
    await settle()
    flush()
  }
  await type('steer now', {})
  await type('after this', { altKey: true })
  expect(
    await act([
      { ref: 'Prompt for conversation #8', action: 'setValue', args: ['agent steer'] },
      { ref: 'Send prompt to conversation #8', action: 'press' },
    ]),
  ).toMatchObject({ ok: true })
  expect(submits().map(({ body, source }) => [body, source])).toEqual([
    [{ text: 'steer now', whenBusy: 'steer', images: [] }, 'person'],
    [{ text: 'after this', whenBusy: 'followUp', images: [] }, 'person'],
    [{ text: 'agent steer', whenBusy: 'steer', images: [] }, 'agent'],
  ])
  for (const ref of ['Cancel queued input 80: queued later', 'Stop the run in conversation #8']) {
    const before = harness.posts.length
    const result = await act([{ ref, action: 'press' }])
    expect(result.error?.message).toContain('Needs a person')
    expect(harness.posts).toHaveLength(before)
    container.querySelector<HTMLButtonElement>(`[aria-label="${ref}"]`)!.click()
  }
  expect(harness.posts.slice(-2)).toEqual([
    { path: '/api/conversations/8/inbox/80/cancel', body: {}, source: 'person' },
    { path: '/api/conversations/8/abort', body: {}, source: 'person' },
  ])
})

it('queues a follow-up from a long press on send', async () => {
  await show(9, { 'pi.live': { run: { taskId: 3, inputs: [], turns: 0 } } })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  await act([{ ref: 'Prompt for conversation #9', action: 'setValue', args: ['later'] }])
  const send = container.querySelector<HTMLButtonElement>(
    '[aria-label="Send prompt to conversation #9"]',
  )!
  const touch = {
    bubbles: true,
    cancelable: true,
    button: 0,
    isPrimary: true,
    pointerId: 1,
    pointerType: 'touch',
  }
  container.querySelector<HTMLTextAreaElement>('#composer-input')!.focus()
  vi.useFakeTimers()
  expect(send.dispatchEvent(new PointerEvent('pointerdown', touch))).toBe(false)
  vi.advanceTimersByTime(450)
  vi.useRealTimers()
  send.dispatchEvent(new PointerEvent('pointerup', touch))
  send.click()
  await settle()
  flush()
  expect(submits()).toEqual([])
  expect(document.activeElement?.id).toBe('composer-input')
  await expectDistinctAgentNames(agent)
  const items = document.querySelectorAll<HTMLElement>('[role="menu"][data-open] [role="menuitem"]')
  expect([...items].map((item) => item.textContent)).toEqual(['Steer now', 'Queue as follow-up'])
  items[1].click()
  await settle()
  flush()
  expect(submits().map(({ body, source }) => [body, source])).toEqual([
    [{ text: 'later', whenBusy: 'followUp', images: [] }, 'person'],
  ])
})

it('keeps the editor focused when pressing prompt controls or a send-menu item', async () => {
  await show(17, { 'pi.live': { run: { taskId: 3, inputs: [], turns: 0 } } })
  fillComposer(17, 'next prompt')
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  const editor = container.querySelector<HTMLTextAreaElement>('#composer-input')!
  const stop = container.querySelector('[aria-label="Stop the run in conversation #17"] svg')!
  const attach = container.querySelector('[aria-label="Attach images"] svg')!
  const send = container.querySelector('[aria-label="Send prompt to conversation #17"]')!
  const press = (target: Element) => {
    const init = { bubbles: true, cancelable: true }
    return [new PointerEvent('pointerdown', init), new MouseEvent('mousedown', init)].map(
      (event) => {
        target.dispatchEvent(event)
        return event.defaultPrevented
      },
    )
  }

  editor.focus()
  expect(press(stop)).toEqual([true, true])
  expect(press(attach)).toEqual([true, true])
  expect(press(editor)).toEqual([false, false])
  editor.blur()
  expect(press(stop)).toEqual([false, false])
  expect(press(attach)).toEqual([false, false])

  editor.focus()
  send.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
  await settle()
  flush()
  expect(document.activeElement).toBe(editor)
  const item = document.querySelector('[role="menu"][data-open] [role="menuitem"]')!
  expect(press(item)).toEqual([true, true])
})

it('withdraws a queued steer into the next steer, and restores both when the submit fails', async () => {
  await show(12, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': { items: [{ id: 120, mode: 'steer', content: 'first steer' }] },
  })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  harness.failSubmit = true
  await act([{ ref: 'Prompt for conversation #12', action: 'setValue', args: ['second steer'] }])
  container
    .querySelector('#composer-input')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await settle()
  flush()
  expect(harness.posts.map(({ path, body, source }) => [path, body, source])).toEqual([
    ['/api/conversations/12/inbox/120/cancel', {}, 'person'],
    [
      '/api/conversations/12/submit',
      { text: 'first steer\nsecond steer', whenBusy: 'steer', images: [] },
      'person',
    ],
  ])
  expect(getDraft(12).get()).toMatchObject({
    text: 'first steer\nsecond steer',
    error: 'model offline',
  })
})

it("leaves a person's queued steer to them when an agent sends or presses ↑ on their page", async () => {
  await show(13, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': { items: [{ id: 130, mode: 'steer', content: 'person steer' }] },
  })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  await act([
    { ref: 'Prompt for conversation #13', action: 'setValue', args: ['agent steer'] },
    { ref: 'Send prompt to conversation #13', action: 'press' },
  ])
  const up = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
  writingAs('agent', () => container.querySelector('#composer-input')!.dispatchEvent(up))
  await settle()
  flush()
  expect(up.defaultPrevented).toBe(false)
  expect(harness.posts.map(({ path, body, source }) => [path, body, source])).toEqual([
    [
      '/api/conversations/13/submit',
      { text: 'agent steer', whenBusy: 'steer', images: [] },
      'agent',
    ],
  ])
})

it("keeps an agent's queued message out of the user's steer and out of ↑", async () => {
  const agentMessage = {
    id: 230,
    mode: 'steer',
    content: 'Message from #5:\nbuild finished',
    entry: { kind: 'message', data: { from: 5 } },
  }
  await show(23, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': {
      items: [agentMessage, { id: 231, mode: 'followUp', content: 'my follow-up' }],
    },
  })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  await act([
    { ref: 'Prompt for conversation #23', action: 'setValue', args: ['my steer'] },
    { ref: 'Send prompt to conversation #23', action: 'press' },
  ])
  expect(harness.posts.map(({ path, body }) => [path, body])).toEqual([
    ['/api/conversations/23/submit', { text: 'my steer', whenBusy: 'steer', images: [] }],
  ])
  container
    .querySelector('#composer-input')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
  await settle()
  flush()
  expect(harness.posts.at(-1)?.path).toBe('/api/conversations/23/inbox/231/cancel')
  expect(harness.posts.some(({ path }) => path.includes('/inbox/230/'))).toBe(false)
  expect(getDraft(23).get().text).toBe('my follow-up')
})

it('shows a draft another tab changed while the composer was away, and sends that text', async () => {
  await show(13)
  renderSolid(() => <Composer />)
  await settle()
  flush()
  await act([{ ref: 'Prompt for conversation #13', action: 'setValue', args: ['mine'] }])
  await show(14)
  localStorage.setItem('ultimate.draft.13', 'from the other tab')
  await show(13)
  await settle()
  flush()
  expect(document.querySelector<HTMLTextAreaElement>('#composer-input')!.value).toBe(
    'from the other tab',
  )
  await act([{ ref: 'Send prompt to conversation #13', action: 'press' }])
  expect(submits().map((post) => post.body)).toEqual([{ text: 'from the other tab', images: [] }])
})

it('keeps the composer and its attachments usable when draft text storage is blocked', async () => {
  const id = 24
  const key = `ultimate.draft.${id}`
  const file = {
    id: 'pdf',
    name: 'report.pdf',
    path: '/report.pdf',
    size: '1 KB',
    mimeType: 'application/pdf',
  }
  const storage = localStorage
  storage.setItem(`${key}.files`, JSON.stringify([file]))
  const denied = new DOMException('Storage is blocked', 'SecurityError')
  let readBlocked = true
  vi.stubGlobal('localStorage', {
    getItem(name: string) {
      if (readBlocked && name === key) throw denied
      return storage.getItem(name)
    },
    setItem: storage.setItem.bind(storage),
    removeItem(name: string) {
      if (name === key) throw denied
      storage.removeItem(name)
    },
  })
  await show(id)
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  const editor = container.querySelector<HTMLTextAreaElement>('#composer-input')!
  const send = { ref: `Send prompt to conversation #${id}`, action: 'press' }
  await act([{ ref: `Prompt for conversation #${id}`, action: 'setValue', args: ['hello'] }])

  harness.failSubmit = true
  await act([send])
  expect(editor.value).toBe('hello')
  expect(getDraft(id).get()).toMatchObject({ files: [file], error: 'model offline' })

  readBlocked = false
  harness.failSubmit = false
  await act([send])
  expect(submits().at(-1)).toMatchObject({
    body: { text: 'hello\n\nAttached file: `report.pdf` (1 KB, application/pdf) at `/report.pdf`' },
    source: 'agent',
  })
  expect(editor.value).toBe('')
  expect(getDraft(id).get().files).toEqual([])
  expect(storage.getItem(`${key}.files`)).toBeNull()
})

it('leaves no live editor when a composer wrapper replaces the composer', async () => {
  await registry.setLoaders({
    '/extensions/dock/web.solid.tsx': async () => ({
      default: { composer: () => <div data-dock>docked</div> },
    }),
  })
  await show(15)
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  expect(container.querySelector('[data-dock]')).not.toBeNull()
  expect(container.querySelector('#composer-input')).toBeNull()
  const drop = new Event('drop', { bubbles: true }) as DragEvent
  const image = new File(['x'], 'shot.png', { type: 'image/png' })
  Object.defineProperty(drop, 'dataTransfer', {
    value: { types: ['Files'], files: [image] },
  })
  document.body.dispatchEvent(drop)
  await settle()
  expect(getDraft(15).get().error).toBeUndefined()
  expect(getDraft(15).get().images).toEqual([])
  await registry.setLoaders({})
})

it('attaches no dropped file to the composer of a collapsed Dock, and reopens one live editor', async () => {
  allowAgentNameCollisions(
    'ui-sdk registers both TooltipTrigger and its Button',
    'Hide conversation',
  )
  await show(16)
  uiState.set('shell.dock.agent.right', { open: true })
  const container = renderSolid(() => (
    <Dock>
      <Composer />
    </Dock>
  ))
  await settle()
  flush()
  expect(container.querySelectorAll('[data-ui="composer"]')).toHaveLength(1)
  uiState.set('shell.dock.agent.right', { open: false })
  await settle()
  flush()
  expect(container.querySelector('[data-ui="composer"]')).toBeNull()
  const drop = new Event('drop', { bubbles: true }) as DragEvent
  Object.defineProperty(drop, 'dataTransfer', {
    value: { types: ['Files'], files: [new File(['x'], 'shot.png', { type: 'image/png' })] },
  })
  document.body.dispatchEvent(drop)
  await settle()
  expect(getDraft(16).get().images).toEqual([])
  uiState.set('shell.dock.agent.right', { open: true })
  await settle()
  flush()
  expect(container.querySelectorAll('[data-ui="composer"]')).toHaveLength(1)
  await act([
    { ref: 'Prompt for conversation #16', action: 'setValue', args: ['docked'] },
    { ref: 'Send prompt to conversation #16', action: 'press' },
  ])
  expect(submits().map((post) => [post.path, post.body])).toEqual([
    ['/api/conversations/16/submit', { text: 'docked', images: [] }],
  ])
})

it('keeps the queued row and its cancel when an inbox renderer throws', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await registry.setLoaders({
    '/extensions/broken/web.solid.tsx': async () => ({
      default: {
        inbox: () => {
          throw new Error('broken renderer')
        },
      },
    }),
  })
  await show(16, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': { items: [{ id: 160, mode: 'followUp', content: 'still here' }] },
  })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  expect(container.querySelector('[data-extension-error="broken"]')?.textContent).toContain(
    'broken renderer',
  )
  expect(container.textContent).toContain('still here')
  container
    .querySelector<HTMLButtonElement>('[aria-label="Cancel queued input 160: still here"]')!
    .click()
  expect(harness.posts.at(-1)?.path).toBe('/api/conversations/16/inbox/160/cancel')
  await registry.setLoaders({})
})

it('passes the core row to an inbox renderer', async () => {
  await registry.setLoaders({
    '/extensions/outside/web.solid.tsx': async () => ({
      default: {
        inbox: (props: SolidInboxProps) => (
          <div data-custom-inbox={props.item.id}>{props.core}</div>
        ),
      },
    }),
  })
  await show(11, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': { items: [{ id: 110, mode: 'steer', content: 'queued steer' }] },
  })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  const row = container.querySelector('[data-custom-inbox="110"]')
  expect(row?.textContent).toContain('queued steer')
  expect(row?.querySelector('[aria-label^="Cancel queued input 110"]')).not.toBeNull()
  await registry.setLoaders({})
})

it('keeps a typed draft per conversation across a switch', async () => {
  await show(9)
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  await act([{ ref: 'Prompt for conversation #9', action: 'setValue', args: ['half a thought'] }])
  expect(localStorage.getItem('ultimate.draft.9')).toBe('half a thought')
  await show(10)
  expect(container.querySelector<HTMLTextAreaElement>('#composer-input')!.value).toBe('')
  await show(9)
  expect(container.querySelector<HTMLTextAreaElement>('#composer-input')!.value).toBe(
    'half a thought',
  )
})

it('moves the phone composer status into the status line and clips its overflow', async () => {
  await registry.setLoaders({
    '/extensions/state/web.solid.tsx': async () => ({
      default: { slots: { 'composer.status': () => <span data-status>ready</span> } },
    }),
  })
  await show(19)
  const container = renderSolid(() => (
    <>
      <Composer />
      <For each={[0]}>{() => <StatusLine />}</For>
    </>
  ))
  await settle()
  flush()
  const status = container.querySelector('[data-ui="status-line"] [data-status]')
  expect(status?.textContent).toBe('ready')
  expect(status?.parentElement?.classList.contains('overflow-hidden')).toBe(true)
  await registry.setLoaders({})
})

it('a composer with its own draft key sends there, keeps the conversation draft apart and keeps a cancelled send', async () => {
  await show(19, { 'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } } })
  getDraft(19).set({ text: 'for @ultimate' })
  const sent: string[] = []
  let refuse = false
  const target: ComposerTarget = {
    placeholder: 'cold',
    draft: 'cold-test',
    send: async (text) => {
      if (refuse) throw new Error('ended')
      sent.push(text)
    },
  }
  const container = renderSolid(() => (
    <ComposerRedirect value={() => target}>
      <Composer dock />
    </ComposerRedirect>
  ))
  await settle()
  flush()
  expect(container.querySelector('[aria-label^="Stop the run"]')).toBeNull()
  expect(container.querySelector('[data-composer-target="draft"]')).not.toBeNull()
  await act([
    { ref: 'Prompt for the new conversation', action: 'setValue', args: ['before talking'] },
    { ref: 'Send prompt to the new conversation', action: 'press' },
  ])
  expect(sent).toEqual(['before talking'])
  expect(getDraft('cold-test').get().text).toBe('')
  expect(getDraft(19).get().text).toBe('for @ultimate')
  expect(submits()).toEqual([])
  refuse = true
  await act([
    { ref: 'Prompt for the new conversation', action: 'setValue', args: ['kept'] },
    { ref: 'Send prompt to the new conversation', action: 'press' },
  ])
  expect(getDraft('cold-test').get().text).toBe('kept')
})

it('dictation fills the box it was pressed in and lights only that box’s hairline', async () => {
  await registry.setLoaders({
    '/extensions/dictate/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(Dictation, (props) => (
            <Button
              aria-label={`Dictate into ${props.name}`}
              onClick={() => {
                props.level(0.5)
                props.insert('spoken words')
              }}
            >
              mic
            </Button>
          )),
        ],
      },
    }),
  })
  await show(21)
  fillComposer(21, 'for the conversation')
  const target: ComposerTarget = {
    placeholder: 'cold',
    draft: 'dictation-test',
    send: async () => {},
  }
  const container = renderSolid(() => (
    <>
      <Composer />
      <ComposerRedirect value={() => target}>
        <Composer dock />
      </ComposerRedirect>
    </>
  ))
  await settle()
  flush()
  await expectDistinctAgentNames(agent)
  expect(await act([{ ref: 'Dictate into the new conversation', action: 'press' }])).toMatchObject({
    ok: true,
  })
  expect(getDraft('dictation-test').get().text).toBe('spoken words')
  expect(getDraft(21).get().text).toBe('for the conversation')
  expect(
    [...container.querySelectorAll('[data-ui="prompt-box"]')].map((box) =>
      box.getAttribute('data-signal'),
    ),
  ).toEqual(['idle', 'listening'])
  await registry.setLoaders({})
})

it('shows the newest heard words when only the preview overflows', async ({ onTestFinished }) => {
  let words = 'first words'
  await registry.setLoaders({
    '/extensions/dictate/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(Dictation, (props) => (
            <Button onClick={() => props.preview({ text: words, pending: true })}>
              Preview heard words
            </Button>
          )),
        ],
      },
    }),
  })
  onTestFinished(() => registry.setLoaders({}))
  await show(24)
  fillComposer(24, 'short draft')
  const container = renderSolid(() => <Composer />)
  const preview = () => act([{ ref: 'Preview heard words', action: 'press' }])
  expect(await preview()).toMatchObject({ ok: true })

  const editor = container.querySelector('textarea')!
  const overlay = container.querySelector<HTMLElement>('[data-ui="prompt-heard"]')!
  Object.defineProperties(editor, { clientHeight: { value: 32 }, scrollHeight: { value: 32 } })
  let top = 0
  Object.defineProperties(overlay, {
    clientHeight: { value: 320 },
    scrollHeight: { value: 480 },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = Math.min(value, overlay.scrollHeight - overlay.clientHeight)
      },
    },
  })

  words += ` ${'more heard words '.repeat(100)}newest words`
  expect(await preview()).toMatchObject({ ok: true })
  expect(overlay.textContent).toMatch(/newest words$/)
  expect(overlay.scrollTop + overlay.clientHeight).toBe(overlay.scrollHeight)
  expect(editor.scrollTop).toBe(0)
  expect(editor.value).toBe('short draft')
})

it('a transcript that arrives after the box switched drafts lands in the draft it was dictated for', async () => {
  let later: ((text: string) => void) | undefined
  await registry.setLoaders({
    '/extensions/dictate/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(Dictation, (props) => (
            <Button
              aria-label={`Dictate into ${props.name}`}
              onClick={() => {
                later = props.insert
              }}
            >
              mic
            </Button>
          )),
        ],
      },
    }),
  })
  await show(22)
  const [key, setKey] = createRoot(() => createSignal('dictated-a'))
  const target = (): ComposerTarget => ({ placeholder: 'cold', draft: key(), send: async () => {} })
  renderSolid(() => (
    <ComposerRedirect value={target}>
      <Composer dock />
    </ComposerRedirect>
  ))
  await settle()
  flush()
  await act([{ ref: 'Dictate into the new conversation', action: 'press' }])
  setKey('dictated-b')
  flush()
  later!('late words')
  expect(getDraft('dictated-a').get().text).toBe('late words')
  expect(getDraft('dictated-b').get().text).toBe('')
  await registry.setLoaders({})
})

it('returns focus to the editor when the hidden attach input takes focus from it', async () => {
  await show(25)
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  const editor = container.querySelector<HTMLTextAreaElement>('#composer-input')!
  const attach = container.querySelector<HTMLInputElement>('input[type="file"]')!
  editor.focus()
  expect(document.activeElement).toBe(editor)
  attach.focus()
  expect(document.activeElement).toBe(editor)
  editor.blur()
  attach.focus()
  expect(document.activeElement).toBe(attach)
})

it('hides the placeholder while dictation records or shows heard words, and restores it after', async ({
  onTestFinished,
}) => {
  let nextLevel: number | undefined
  let nextPreview: { text: string; pending: boolean } | undefined
  await registry.setLoaders({
    '/extensions/dictate/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(Dictation, (props) => (
            <>
              <Button onClick={() => props.level(nextLevel)}>Apply dictation level</Button>
              <Button onClick={() => props.preview(nextPreview)}>Apply dictation preview</Button>
            </>
          )),
        ],
      },
    }),
  })
  onTestFinished(() => registry.setLoaders({}))
  await show(26)
  const target: ComposerTarget = {
    placeholder: 'Ask anything',
    draft: 'dictation-placeholder',
    send: async () => {},
  }
  const container = renderSolid(() => (
    <ComposerRedirect value={() => target}>
      <Composer dock />
    </ComposerRedirect>
  ))
  await settle()
  flush()
  const editor = container.querySelector<HTMLTextAreaElement>('textarea')!
  expect(editor.getAttribute('placeholder')).toBe('Ask anything')

  nextLevel = 0.5
  expect(await act([{ ref: 'Apply dictation level', action: 'press' }])).toMatchObject({ ok: true })
  expect(editor.hasAttribute('placeholder')).toBe(false)

  nextLevel = undefined
  expect(await act([{ ref: 'Apply dictation level', action: 'press' }])).toMatchObject({ ok: true })
  expect(editor.getAttribute('placeholder')).toBe('Ask anything')

  nextPreview = { text: 'hello', pending: true }
  expect(await act([{ ref: 'Apply dictation preview', action: 'press' }])).toMatchObject({
    ok: true,
  })
  expect(editor.hasAttribute('placeholder')).toBe(false)

  nextPreview = undefined
  expect(await act([{ ref: 'Apply dictation preview', action: 'press' }])).toMatchObject({
    ok: true,
  })
  expect(editor.getAttribute('placeholder')).toBe('Ask anything')
})
