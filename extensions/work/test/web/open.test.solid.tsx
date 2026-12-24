import { expect, it, vi } from 'vitest'
import type { ConversationId } from '@earendil-works/pi-durable'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { Item } from '../../items.web.ts'

const sdk = vi.hoisted(() => ({
  emit: vi.fn<(name: string, data: unknown) => void>(),
  switchConversation: vi.fn<(id: number) => void>(),
  openPanel: vi.fn<(id?: string) => void>(),
  action: vi.fn<() => Promise<{ id: string }[]>>(async () => [{ id: 'A4' }]),
}))
vi.mock('@/sdk/solid', () => ({
  ROOT: 1,
  api: { action: sdk.action },
  events: { emit: sdk.emit },
  openPanel: sdk.openPanel,
  showSurface: () => {},
  switchConversation: sdk.switchConversation,
  useDocOf: () => () => undefined,
  useUiState: () => [() => [], () => {}],
}))

import { useOpen } from '../../open.solid.tsx'

const item = (fields: Partial<Item>): Item => ({
  key: 'row',
  kind: 'todo',
  section: 'backlog',
  title: 'Row',
  reason: '',
  at: 0,
  todos: [],
  ...fields,
})

function opener() {
  let open!: ReturnType<typeof useOpen>
  renderSolid(() => {
    open = useOpen()
    return null
  })
  return open
}

it('opens an unlinked to-do while @ultimate is unknown', () => {
  opener()(item({ todos: [8] }))
  expect(sdk.emit).toHaveBeenCalledExactlyOnceWith('todos:open', { id: 8 })
  expect(sdk.switchConversation).not.toHaveBeenCalled()
})

it('leaves a watcher for the root while @ultimate is unknown, so the panel lists the automation', async () => {
  opener()(item({ kind: 'automation', automation: 'A4' }))
  await vi.waitFor(() => expect(sdk.openPanel).toHaveBeenCalledWith('automations'))
  expect(sdk.switchConversation).toHaveBeenCalledExactlyOnceWith(1 as ConversationId)
})
