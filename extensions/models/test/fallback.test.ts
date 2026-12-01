import { AgentDoc } from '@earendil-works/pi-durable'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { expect, it, vi } from 'vitest'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { fallback, loginChecks } from '../fallback.ts'

vi.mock('../../../lib/agents.ts', async (original) => ({
  ...(await original<typeof import('../../../lib/agents.ts')>()),
  familyDefault: async () => undefined,
}))

const conversationId = 1 as ConversationId
type Provider = { subscription: boolean; using: boolean }

function setup(model: { provider: string; modelId: string }, providers: Record<string, Provider>) {
  const available = Object.keys(providers)
    .filter((provider) => provider !== model.provider)
    .map((provider) => ({ provider, id: model.modelId }))
  const agent: { model: typeof model; thinkingLevel?: string } = { model }
  const host = {
    modelRuntime: {
      getAvailableSnapshot: () => available,
      getProvider: (id: string) =>
        providers[id] && { auth: { oauth: { isSubscription: providers[id].subscription } } },
      isUsingSubscription: (id: string) => providers[id]?.using,
      checkAuth: async () => undefined,
      getModel: () => undefined,
    },
    want: () => undefined,
    settings: { getDefaultProvider: () => 'anthropic', getDefaultModel: () => model.modelId },
    notice: () => {},
  } as unknown as ExtensionHost
  const tx = {
    doc: async (doc: unknown) => (doc === AgentDoc ? agent : { name: 'lead' }),
    scanEntries: async () => ({ items: [] }),
  } as unknown as Tx
  return { run: () => fallback(host, tx, conversationId, loginChecks()), agent }
}

const dataOf = async (result: ReturnType<ReturnType<typeof setup>['run']>) =>
  (await result)?.entries[0]?.data

it('a subscription model whose login is gone moves only to another subscription, never to anthropic', async () => {
  // anthropic bills per token even when its login reports a subscription, and it is listed first.
  const subscription = { subscription: true, using: true }
  const lost = setup(
    { provider: 'claude-code', modelId: 'opus' },
    { 'claude-code': subscription, anthropic: subscription, 'other-sub': subscription },
  )
  expect(await dataOf(lost.run())).toEqual({
    from: 'claude-code/opus',
    to: 'other-sub/opus',
    reason: 'same',
  })
  expect(lost.agent.model).toEqual({ provider: 'other-sub', modelId: 'opus' })

  const onlyPaid = setup(
    { provider: 'claude-code', modelId: 'opus' },
    { 'claude-code': subscription, anthropic: subscription },
  )
  expect(await dataOf(onlyPaid.run())).toEqual({ from: 'claude-code/opus', reason: 'none' })
  expect(onlyPaid.agent.model).toEqual({ provider: 'claude-code', modelId: 'opus' })
})

it('an anthropic model is pay-per-token, so it may fall back to another pay-per-token provider', async () => {
  const paid = setup(
    { provider: 'anthropic', modelId: 'opus' },
    {
      anthropic: { subscription: true, using: true },
      openrouter: { subscription: false, using: false },
    },
  )
  expect(await dataOf(paid.run())).toEqual({
    from: 'anthropic/opus',
    to: 'openrouter/opus',
    reason: 'same',
  })
})
