import type { ConversationId } from '@earendil-works/pi-durable'
import { createAgent } from '@ui-sdk/solid/agent'
import { createRoot, createSignal, flush, untrack } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

type State = { requested?: ConversationId; missing?: ConversationId }
const fake = vi.hoisted(() => ({
  state: (): State => ({}),
  setState: (_next: State) => {},
  found: (): { data?: unknown; error?: Error } => ({}),
  setFound: (_next: { data?: unknown; error?: Error }) => {},
  refetches: 0,
  dismissed: [] as number[],
  switched: [] as number[],
  continueAction: (): Promise<number> => Promise.resolve(0),
}))

vi.mock('@/sdk/solid', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/sdk/solid')>()
  createRoot(() => {
    const [state, setState] = createSignal<State>({})
    const [found, setFound] = createSignal<{ data?: unknown; error?: Error }>({})
    Object.assign(fake, { state, setState, found, setFound })
  })
  return {
    ...original,
    useStore:
      <T,>(select: (state: State) => T) =>
      () =>
        select(fake.state()),
    getState: () => untrack(fake.state),
    useAction: () => ({
      data: () => fake.found().data,
      error: () => fake.found().error,
      refetch: async () => {
        fake.refetches++
      },
    }),
    api: { action: () => fake.continueAction() },
    dismissMissingConversation: (id: number) => {
      fake.dismissed.push(id)
      fake.setState({ ...untrack(fake.state), missing: undefined })
    },
    switchConversation: (id: number) => fake.switched.push(id),
  }
})

import { ChapterNotice } from '../../continue.solid.tsx'

const agent = createAgent()
const missing = 41 as ConversationId
const press = async (ref: string) => {
  expect(await agent.act({ steps: [{ ref, action: 'press' }] })).toMatchObject({ ok: true })
  flush()
}
const notice = () => document.body.textContent ?? ''

beforeEach(() => {
  Object.assign(fake, { refetches: 0, dismissed: [], switched: [] })
  fake.setFound({})
  fake.setState({})
  flush()
})

it('stays hidden while a requested conversation is opening', () => {
  fake.setState({ requested: 50 as ConversationId, missing })
  fake.setFound({ data: { chapter: 3, title: 'Old work' } })
  renderSolid(() => <ChapterNotice />)
  expect(notice()).not.toContain('lives in chapter')
  fake.setState({ missing })
  flush()
  expect(notice()).toContain('#41 Old work lives in chapter 3')
})

it('stays open with a retry when the chapter check fails, and dismisses only when the chapter is absent', async () => {
  fake.setState({ missing })
  fake.setFound({ error: new Error('offline') })
  renderSolid(() => <ChapterNotice />)
  flush()
  expect(notice()).toContain('Could not check the chapter')
  expect(fake.dismissed).toEqual([])
  await press('Retry')
  expect(fake.refetches).toBe(1)
  fake.setFound({ data: null })
  flush()
  expect(fake.dismissed).toEqual([missing])
})

it('shows a failed continue as an alert and navigates only while the missing link is still shown', async () => {
  fake.setState({ missing })
  fake.setFound({ data: { chapter: 3 } })
  renderSolid(() => <ChapterNotice />)
  flush()
  fake.continueAction = () => Promise.reject(new Error('chapter is locked'))
  await press('Continue')
  await vi.waitFor(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('chapter is locked'),
  )
  expect(fake.switched).toEqual([])

  let resolve = (_id: number) => {}
  fake.continueAction = () => new Promise((done) => (resolve = done))
  const pressed = press('Continue')
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).toBeNull())
  fake.setState({ requested: 60 as ConversationId, missing })
  resolve(70)
  await pressed
  expect(fake.switched).toEqual([])

  fake.setState({ missing })
  flush()
  fake.continueAction = () => Promise.resolve(71)
  await press('Continue')
  expect(fake.switched).toEqual([71])
})
