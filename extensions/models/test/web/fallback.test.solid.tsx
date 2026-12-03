import type { EntryRecord } from '@earendil-works/pi-durable'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import type { Component } from 'solid-js'
import { expect, it } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { store } from '../../../../web/src/sdk/client.ts'
import type { SolidEntryProps } from '../../../../web/src/sdk/types.ts'
import { dialogs, pickerTarget } from '../../state.web.ts'
import models from '../../web.solid.tsx'

const agent = createAgent()

it('opens the model picker for the fallback entry’s conversation', async () => {
  const conversationId = parseConversationId(17)
  const entry = {
    conversationId,
    kind: 'models.fallback',
    data: { from: 'faux/atlas', to: 'other/atlas', reason: 'same' },
  } as unknown as EntryRecord
  const Fallback = models.entries?.['models.fallback'] as Component<SolidEntryProps>
  renderSolid(() => <Fallback core={null} entry={entry} />)
  flush()
  const button = agent
    .snapshot()
    .find((control) => !control.offPage && control.label === 'Pick another model')
  expect(button).toBeDefined()
  expect(store.getState().ui.dialogs[dialogs.picker]).toBeFalsy()
  const result = await agent.act({ steps: [{ ref: button!.ref, action: 'press' }] })
  expect(result.ok).toBe(true)
  expect(store.getState().ui.dialogs[dialogs.picker]).toBe(true)
  expect(pickerTarget.get()).toBe(conversationId)
})

it('names the model a stored family fallback switched to, with no login offer', () => {
  const entry = {
    conversationId: parseConversationId(18),
    kind: 'models.fallback',
    data: { from: 'gw/old', to: 'gw/new', reason: 'family', gone: true },
  } as unknown as EntryRecord
  const Fallback = models.entries?.['models.fallback'] as Component<SolidEntryProps>
  const container = renderSolid(() => <Fallback core={null} entry={entry} />)
  expect(container.textContent).toContain(
    'gw/old no longer exists on gw, so this conversation now runs on gw/new. Pick another.',
  )
  expect(container.textContent).not.toContain('undefined')
})
