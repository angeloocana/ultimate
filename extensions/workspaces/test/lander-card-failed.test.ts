import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it, vi } from 'vitest'
import { context } from '../../../server/harness.ts'
import { createLander } from '../lander.ts'

type After = Parameters<typeof createLander>[3]

it('retires a concluded landing once and faults with the saved error when its card fails, across a restart', async () => {
  const retireLanding = vi.fn<After['retireLanding']>(async () => {})
  const submitLanding = vi.fn<After['submitLanding']>(async () => {
    throw new Error('starter refused the card')
  })
  const lander = createLander(
    {} as Parameters<typeof createLander>[0],
    {} as Parameters<typeof createLander>[1],
    (_source, operation) => operation(),
    {
      starter: async () => undefined,
      working: async () => false,
      conclude: async () => {},
      reserveLanding: async () => {},
      retireLanding,
      submitLanding,
      release: async () => [],
    },
  )
  const { phases } = lander.definition
  let state: { phase: string } = {
    phase: 'deliver',
    id: 'submission-1',
    conversationId: 7 as ConversationId,
    headline: 'Landed abc1234 on main.',
    outcome: { divergence: 'None' },
    concluded: true,
    starter: 3 as ConversationId,
  } as { phase: string }
  const runtime = {
    signal: new AbortController().signal,
    conversation: async () => ({}),
    commit: async (write: (tx: unknown) => Promise<{ checkpoint?: { phase: string } }>) => {
      const result = await write({})
      if (result?.checkpoint) state = result.checkpoint
      return result
    },
  }
  const run = () =>
    (phases as Record<string, (...args: unknown[]) => Promise<void> | void>)[state.phase](
      { state: { checkpoint: state } },
      runtime,
      context,
    )

  await run()
  // The host restarts here: the failure is committed, the task has not faulted yet.
  await expect(async () => run()).rejects.toThrow('starter refused the card')

  expect(submitLanding).toHaveBeenCalledOnce()
  expect(retireLanding).toHaveBeenCalledOnce()
  expect(state).toEqual({ phase: 'card-failed', error: 'starter refused the card' })
})
