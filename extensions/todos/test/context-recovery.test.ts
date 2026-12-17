import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { expect, it } from 'vitest'
import { context, prepareHarness } from '../../../server/harness.ts'
import { createTestExtensionHost, removeTemp, temp } from '../../../test/helpers.ts'
import { Standing } from '../../subagents/api.ts'
import todos, { add, update } from '../server.ts'

it('does not mistake a delta for a baseline when compaction drains a failed run’s queue', async () => {
  const home = await temp('ultimate-todos-recovery-')
  const faux = fauxProvider()
  const prepared = await prepareHarness({ ultimateRoot: home, userHome: home, home, faux })
  prepared.registry.install(todos(createTestExtensionHost({ implement: () => {} })))
  const f = await prepared.open()
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const answer = fauxAssistantMessage('Acknowledged')
  try {
    await f.harness.commit(async (tx) => {
      ;(await tx.doc(Standing, f.root.id)).ultimate = f.root.id
      await add(tx, { text: 'Retain this older item', owner: 'user' })
      await add(tx, { text: 'Edit this other item', owner: 'ultimate' })
    }, context)
    faux.setResponses([answer])
    await (
      await f.root.submit({ type: 'input', content: 'Set the baseline' }, context)
    ).wait(context)
    await f.harness.commit(async (tx) => {
      for (let n = 0; n < 8; n++) {
        await tx.appendEntry(f.root.id, {
          kind: 'synthetic.history',
          model: [{ role: 'user', content: `Part ${n} ${'word '.repeat(4000)}`, timestamp: n }],
        })
      }
    }, context)
    faux.setResponses([
      async () => {
        entered.resolve()
        await release.promise
        return fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'Bad request 400' })
      },
      fauxAssistantMessage('Summary without to-dos'),
      answer,
      answer,
    ])
    const failure = await f.root.submit(
      { type: 'input', content: 'Fail after retaining an input' },
      context,
    )
    await entered.promise
    const kept = await f.root.submit({ type: 'input', content: 'Run when ready' }, context)
    await f.harness.commit((tx) => update(tx, { id: 2, text: 'Edited after first input' }), context)
    release.resolve()
    expect((await failure.wait(context)).status).toBe('unanswered')
    await f.harness.waitForTask(await f.root.compact(undefined, context), context)
    expect((await kept.wait(context)).status).toBe('done')
    const latestNote = async () =>
      (await f.root.context(context)).entries.findLast((entry) => entry.kind === 'todos.note')
        ?.model?.[0].content
    expect(await latestNote()).toContain('Edited after first input')
    const next = await f.root.submit({ type: 'input', content: 'Check the notes' }, context)
    expect((await next.wait(context)).status).toBe('done')
    const latest = await latestNote()
    expect(latest).toContain('Retain this older item')
    expect(latest).toContain('Edited after first input')
  } finally {
    release.resolve()
    await f.close()
    await removeTemp(home)
  }
})
