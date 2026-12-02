import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { defineDoc, defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { defineEffect, effectResult } from '../lib/effect.ts'
import type { EffectOutcome } from '../lib/effect.ts'
import { prepareHarness } from '../server/harness.ts'
import { temp, until } from './helpers.ts'

const Settled = defineDoc<{ outcomes: EffectOutcome<string>[] }>({
  kind: 'effect-test.settled',
  checkpointWhen: () => false,
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ outcomes: [] }),
})

it('settles a result, a failure and an abort once each, and effectResult returns or rethrows them', async () => {
  const home = await temp('ultimate-effect-')
  const held = Promise.withResolvers<void>()
  const keys: string[] = []
  const Effect = defineEffect<string, string>(
    'effect-test.run',
    async (input, { key, signal }) => {
      keys.push(key)
      if (input === 'fail') throw new Error('it broke')
      if (input === 'hold') {
        held.resolve()
        await new Promise((_, reject) => signal.addEventListener('abort', reject, { once: true }))
      }
      return `done ${input}`
    },
    async (tx, _input, outcome) => {
      const doc = await tx.doc(Settled, ROOT_CONVERSATION_ID)
      doc.outcomes = [...doc.outcomes, outcome]
    },
  )
  const prepared = await prepareHarness({
    ultimateRoot: home,
    userHome: home,
    home,
    faux: fauxProvider(),
  })
  prepared.registry.install(defineExtension({ name: 'effect-test', tasks: [Effect] }))
  const opened = await prepared.open(false)
  const { harness } = opened
  const start = (input: string) =>
    harness.commit(
      (tx) =>
        tx.createTask(Effect, input, {
          conversationId: ROOT_CONVERSATION_ID,
          ownership: { kind: 'conversation' },
          background: true,
        }),
      context,
    )
  const settled = async () =>
    (await harness.snapshot(Settled, ROOT_CONVERSATION_ID, context))?.outcomes ?? []
  try {
    const ok = await start('a')
    expect(await effectResult(harness, ok, context)).toBe('done a')
    expect(keys).toEqual([String(ok)])

    await expect(effectResult(harness, await start('fail'), context)).rejects.toThrow('it broke')

    const stopped = await start('hold')
    const result = effectResult(harness, stopped, context)
    await held.promise
    await harness.abortTask(stopped, context)
    await expect(result).rejects.toThrow('The effect ended aborted')

    await until(async () => (await settled()).length === 3)
    expect(await settled()).toEqual([
      { ok: true, value: 'done a' },
      { ok: false, error: 'it broke' },
      { ok: false, error: 'stopped' },
    ])
  } finally {
    await opened.close()
  }
})
