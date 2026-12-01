import { SubmissionSettled } from '@earendil-works/pi-durable'
import type { ConversationHandle, TaskRuntime } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { asleepUntilSettled, settledSubmission, submitAndSleep } from '../lib/settled.ts'
import { context } from '../server/harness.ts'

const settled = { id: 7, status: 'settled' }
const draft = { requestId: 'request-1', kind: 'input' }

function stubs(admitted: boolean) {
  const calls: unknown[][] = []
  const tx = {
    submissionByRequest: async () => (admitted ? { id: 7 } : undefined),
    signal: async (...args: unknown[]) => void calls.push(['signal', ...args]),
  }
  const results: unknown[] = []
  const runtime = {
    taskId: 3,
    commit: async (body: (t: typeof tx) => Promise<unknown>) => {
      results.push(await body(tx))
    },
  } as unknown as TaskRuntime<unknown, string, unknown, object>
  const to = {
    id: 1,
    admit: async (_tx: unknown, admittedDraft: unknown) =>
      void calls.push(['admit', admittedDraft]),
    submit: async (submitted: unknown) => {
      calls.push(['submit', submitted])
      return { wait: async () => settled }
    },
  } as unknown as ConversationHandle
  return { runtime, to, calls, results }
}

it('admits a new submission with a notify and sleeps until it settles', async () => {
  const { runtime, to, calls, results } = stubs(false)
  await submitAndSleep(runtime, to, draft as never, 'checkpoint', context)
  expect(calls).toEqual([['admit', { ...draft, notify: { taskId: 3, key: 'settled' } }]])
  expect(results).toEqual([asleepUntilSettled('checkpoint')])
})

it('waits on a submission admitted before the task was notified and signals itself', async () => {
  const { runtime, to, calls, results } = stubs(true)
  await submitAndSleep(runtime, to, draft as never, 'checkpoint', context)
  expect(calls).toEqual([
    ['submit', draft],
    ['signal', 3, SubmissionSettled, 'settled', settled],
  ])
  expect(results).toEqual([undefined, asleepUntilSettled('checkpoint')])
})

it('throws when the task woke without its settled submission', async () => {
  const read = (state: unknown) =>
    settledSubmission(
      { taskId: 3, readSignal: async () => state } as unknown as TaskRuntime<
        unknown,
        unknown,
        unknown,
        object
      >,
      context,
    )
  await expect(read({ kind: 'value', value: settled })).resolves.toBe(settled)
  await expect(read(undefined)).rejects.toThrow('Task 3 woke without its settled submission')
})
