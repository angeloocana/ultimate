import { beforeEach, expect, it, vi } from 'vitest'
import type { ConversationId } from '@earendil-works/pi-durable'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { Item } from '../../items.web.ts'

const sdk = vi.hoisted(() => ({
  emit: vi.fn<(name: string, data: unknown) => void>(),
  switchConversation: vi.fn<(id: number) => void>(),
  showSurface: vi.fn<(id: string) => void>(),
  openAutomation: vi.fn<(id: string) => void>(),
}))
vi.mock('@/sdk/solid', () => ({
  definePoint: () => null,
  events: { emit: sdk.emit },
  showSurface: sdk.showSurface,
  switchConversation: sdk.switchConversation,
}))
vi.mock('../../../automations/ui.solid.tsx', () => ({
  useOpenAutomation: () => sdk.openAutomation,
}))

import { useOpen } from '../../open.solid.tsx'

beforeEach(() => vi.clearAllMocks())

const item = (fields: Partial<Item>): Item => ({
  key: 'row',
  kind: 'todo',
  section: 'ideas',
  title: 'Row',
  reason: '',
  at: 0,
  todos: [],
  ...fields,
})

function open(fields: Partial<Item>) {
  let opener!: ReturnType<typeof useOpen>
  renderSolid(() => {
    opener = useOpen()
    return null
  })
  opener(item(fields))
}

it('opens an unlinked to-do in the Inbox without leaving for a conversation', () => {
  open({ todos: [8] })
  expect(sdk.emit).toHaveBeenCalledExactlyOnceWith('inbox:open', { key: 'todo:8' })
  expect(sdk.switchConversation).not.toHaveBeenCalled()
})

it('opens the exact automation without leaving the conversation on screen', () => {
  open({ kind: 'automation', automation: 'A4' })
  expect(sdk.openAutomation).toHaveBeenCalledExactlyOnceWith('A4')
  expect(sdk.switchConversation).not.toHaveBeenCalled()
})

it('opens a branch’s own conversation, and its question in the Inbox when it asks one', () => {
  const branch = { kind: 'branch', conversation: 40 as ConversationId } as const
  open(branch)
  expect(sdk.showSurface).toHaveBeenCalledExactlyOnceWith('agent')
  expect(sdk.switchConversation).toHaveBeenCalledExactlyOnceWith(40)
  open({ ...branch, question: 51 })
  expect(sdk.emit).toHaveBeenCalledExactlyOnceWith('inbox:open', { key: 'message:51' })
  expect(sdk.switchConversation).toHaveBeenCalledOnce()
})
