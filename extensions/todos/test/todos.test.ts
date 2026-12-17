import type { ConversationId, GenerationHooks, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { compile } from '@earendil-works/pi-schema'
import { afterEach, expect, it, vi } from 'vitest'
import todosExtension, {
  actions,
  add,
  DONE_LIMIT,
  mark,
  noteFor,
  Todos,
  update,
} from '../server.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { prepareHarness } from '../../../server/harness.ts'
import type { TodosService } from '../api.ts'
import { createTestExtensionHost, removeTemps, temp } from '../../../test/helpers.ts'

afterEach(removeTemps)

const ULTIMATE = 5 as ConversationId

/** A transaction over plain documents, keyed by kind and conversation; @ultimate is conversation 5. */
function fakeTx() {
  const docs = new Map<string, object>()
  return {
    docs,
    tx: {
      latestHeadMarker: async () => undefined,
      doc: async (
        { definition: def }: { definition: { kind: string; initial: () => object } },
        id: number,
      ) => {
        const key = `${def.kind}:${id}`
        if (!docs.has(key))
          docs.set(
            key,
            def.kind === 'ultimate.standing-agents' ? { ultimate: ULTIMATE } : def.initial(),
          )
        return docs.get(key)
      },
    } as unknown as Tx,
  }
}
const list = async (tx: Tx) => (await tx.doc(Todos, 1 as ConversationId)).items

it('adds to-dos by owner and refuses empty text or an unknown owner', async () => {
  const { tx } = fakeTx()
  expect(await add(tx, { text: '  Deploy fleet  ', owner: 'ultimate' })).toEqual({
    id: 1,
    text: 'Deploy fleet',
    owner: 'ultimate',
    at: expect.any(Number),
  })
  expect(await add(tx, { text: 'Rotate the key', owner: 'user' })).toMatchObject({
    id: 2,
    owner: 'user',
  })
  await expect(add(tx, { text: ' ', owner: 'user' })).rejects.toThrow('nonempty')
  await expect(add(tx, { text: 'x', owner: 'lander' })).rejects.toThrow('owner')
  expect((await list(tx)).map((todo) => todo.id)).toEqual([1, 2])
})

it('adds through TodosApi once per key, even after the to-do left the list', async () => {
  const { tx } = fakeTx()
  let service: TodosService | undefined
  const host = createTestExtensionHost({
    implement: (_api: unknown, value: TodosService) => (service = value),
    harness: () => ({ commit: (fn: (tx: Tx) => unknown) => fn(tx) }),
  })
  todosExtension(host)
  const fields = { text: 'Call back', owner: 'user', priority: 'high', due: '2028-02-29' } as const
  const first = await service!.add({ ...fields, key: 'mail-42' })
  expect(first).toMatchObject({ id: 1, ...fields })
  const edited = await actions.update({ id: first.id, priority: 'low' }, { host } as ActionContext)
  expect(edited).toEqual({ ...first, priority: 'low' })
  expect(await service!.add({ ...fields, key: 'mail-42' })).toEqual(edited)
  expect((await list(tx)).map((todo) => todo.id)).toEqual([1])
  // Ticked out of the list: the key still returns the to-do as it was added, and adds nothing.
  ;(await tx.doc(Todos, 1 as ConversationId)).items = []
  expect(await service!.add({ ...fields, key: 'mail-42' })).toEqual(first)
  expect(await list(tx)).toEqual([])
})

it('adds and edits through user actions, clearing the due date without changing ownership', async () => {
  const { tx } = fakeTx()
  const host = createTestExtensionHost({
    harness: () => ({ commit: (fn: (tx: Tx) => unknown) => fn(tx) }),
  })
  const ctx = { host } as ActionContext
  const fields = { text: 'Ship it', owner: 'user', priority: 'normal', due: '2026-11-23' }
  const added = await actions.add(fields, ctx)
  expect(added).toMatchObject(fields)
  const updated = await actions.update(
    { id: added.id, text: '  Ship on Tuesday  ', priority: 'high', due: '2026-11-24' },
    ctx,
  )
  expect(updated).toEqual({
    ...added,
    text: 'Ship on Tuesday',
    priority: 'high',
    due: '2026-11-24',
  })
  const cleared = await actions.update({ id: added.id, due: null }, ctx)
  expect(cleared).toEqual({
    id: added.id,
    at: added.at,
    text: 'Ship on Tuesday',
    owner: 'user',
    priority: 'high',
  })
  expect(await list(tx)).toEqual([cleared])
})

it('ticks and reopens a to-do, keeping only the newest done ones', async () => {
  const { tx } = fakeTx()
  for (let i = 0; i < DONE_LIMIT + 2; i++) await add(tx, { text: `t${i}`, owner: 'ultimate' })
  const first = await mark(tx, 1, true)
  expect(first.done).toBeTypeOf('number')
  expect((await mark(tx, 1, false)).done).toBeUndefined()
  // Everything but the last was ticked long ago, in id order; ticking the last drops the two oldest ticks.
  for (const todo of (await list(tx)).slice(0, -1)) todo.done = todo.id
  await mark(tx, DONE_LIMIT + 2, true)
  const ids = (await list(tx)).map((todo) => todo.id)
  expect(ids).toEqual(Array.from({ length: DONE_LIMIT }, (_, i) => i + 3))
  await expect(mark(tx, 999, true)).rejects.toThrow('No to-do 999')
})

it('retains the newly completed to-do when the full history has the same timestamp', async () => {
  const { tx } = fakeTx()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(12345)
  try {
    for (let i = 0; i < DONE_LIMIT; i++) {
      const { id } = await add(tx, { text: `t${i}`, owner: 'ultimate' })
      await mark(tx, id, true)
    }
    const { id } = await add(tx, { text: 'Just completed', owner: 'ultimate' })
    const done = await mark(tx, id, true)
    expect(await list(tx)).toHaveLength(DONE_LIMIT)
    expect(await list(tx)).toContainEqual(done)
  } finally {
    clock.mockRestore()
  }
})

it('updates an open to-do in place, refusing unknown ids, bad text and done ones', async () => {
  const { tx } = fakeTx()
  const added = await add(tx, { text: 'Log in at the old address', owner: 'ultimate' })
  const updated = await update(tx, { id: added.id, text: '  Log in at the new address  ' })
  expect(updated).toMatchObject({
    id: added.id,
    text: 'Log in at the new address',
    owner: added.owner,
    at: added.at,
  })
  expect(await list(tx)).toEqual([updated])
  await expect(update(tx, { id: 999, text: 'Nope' })).rejects.toThrow('No to-do 999')
  await expect(update(tx, { id: added.id, text: ' ' })).rejects.toThrow('nonempty')
  await expect(update(tx, { id: added.id, text: 'x'.repeat(301) })).rejects.toThrow('at most 300')
  await mark(tx, added.id, true)
  await expect(update(tx, { id: added.id, text: 'Too late' })).rejects.toThrow('already done')
})

it('links a to-do to the conversation carrying its work without touching its text', async () => {
  const { tx } = fakeTx()
  const added = await add(tx, { text: 'Trial #4321 at 12:36', owner: 'ultimate', priority: 'high' })
  expect(added.conversation).toBeUndefined()
  const linked = await update(tx, { id: added.id, conversation: 1234 })
  expect(linked).toEqual({ ...added, conversation: 1234 })
  expect(await update(tx, { id: added.id, priority: 'low' })).toMatchObject({ conversation: 1234 })
  const cleared = await update(tx, { id: added.id, conversation: null })
  expect(cleared).toEqual({ ...added, priority: 'low' })
  expect((await add(tx, { text: 'New', owner: 'ultimate', conversation: 7 })).conversation).toBe(7)
  await expect(update(tx, { id: added.id, conversation: 0 })).rejects.toThrow(
    'conversation must be a conversation id',
  )
  await expect(add(tx, { text: 'Bad', owner: 'user', conversation: '#12' })).rejects.toThrow(
    'conversation must be a conversation id',
  )
})

it('gives @ultimate a baseline, then only added, updated, reopened and closed to-dos', async () => {
  const { tx } = fakeTx()
  const content = async () => (await noteFor(tx, ULTIMATE, 0))?.entries[0].model[0].content
  expect(await content()).toBeUndefined()
  await add(tx, { text: 'Mine', owner: 'ultimate' })
  await add(tx, { text: 'Theirs', owner: 'user' })
  await add(tx, { text: 'Dormant', owner: 'user', priority: 'low' })
  await mark(tx, 3, true)
  await add(tx, { text: 'Unchanged', owner: 'ultimate' })
  expect(await content()).toBe(
    "Open to-dos (todo tool: done when finished):\nYours:\n- 1: Mine\n- 4: Unchanged\nThe user's:\n- 2: Theirs",
  )
  expect(await content()).toBeUndefined()

  await update(tx, { id: 1, text: 'Mine, now cheaper', priority: 'high' })
  await mark(tx, 2, true)
  await mark(tx, 3, false)
  await add(tx, { text: 'New loop', owner: 'user' })
  expect(await content()).toBe(
    'To-do changes:\n- Updated 1 for ultimate [priority: high]: Mine, now cheaper\n- Reopened 3 for user [priority: low]: Dormant\n- Added 5 for user: New loop\n- Closed 2',
  )
  expect(await content()).toBeUndefined()

  for (const id of [1, 3, 4, 5]) await mark(tx, id, true)
  expect(await content()).toBe(
    'To-do changes:\n- Closed 1\n- Closed 3\n- Closed 4\n- Closed 5\nNo to-dos are open.',
  )
  expect(await content()).toBeUndefined()
})

it('updates the open note at local midnight on the due day and the next day only', async () => {
  const { tx } = fakeTx()
  const due = '2026-11-23'
  await add(tx, { text: 'Submit the form', owner: 'user', priority: 'high', due })
  await add(tx, { text: 'No due date', owner: 'ultimate' })
  const content = async (day: number, hour = 0) =>
    (await noteFor(tx, ULTIMATE, new Date(2026, 10, day, hour).getTime()))?.entries[0].model[0]
      .content
  expect(await content(21)).toContain(`priority: high, due: ${due}]`)
  expect(await content(22, 23)).toBeUndefined()
  expect(await content(23)).toBe(
    `To-do changes:\n- Updated 1 for user [priority: high, due: ${due} (today)]: Submit the form`,
  )
  expect(await content(23, 23)).toBeUndefined()
  expect(await content(24)).toBe(
    `To-do changes:\n- Updated 1 for user [priority: high, due: ${due} (overdue)]: Submit the form`,
  )
  expect(await content(25)).toBeUndefined()
})

it("keeps the todo tool to @ultimate and the note to @ultimate's inputs", async () => {
  const { tx } = fakeTx()
  const extension = todosExtension(createTestExtensionHost({ implement: () => {} }))
  const tool = extension.tools!.find((candidate) => candidate.name === 'todo')!
  // Models only learned the 300-character limit from a rejected call.
  expect(tool.parameters).toMatchObject({ properties: { text: { maxLength: 300 } } })
  const run = (conversationId: number, args: object) =>
    tool.execute(
      args as never,
      { conversationId, commit: (fn: (tx: Tx) => unknown) => fn(tx) } as never,
      undefined as never,
    )
  await expect(run(9, { action: 'list' })).rejects.toThrow('Only @ultimate')
  const input = {
    action: 'add',
    text: 'Ship it',
    owner: 'user',
    priority: 'high',
    due: '2026-11-23',
  }
  expect(compile(tool.parameters).check(input)).toBe(true)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 10, 23, 12).getTime())
  try {
    expect(await run(ULTIMATE, input)).toEqual({
      output: [
        {
          type: 'text',
          text: 'Added 1 for user [priority: high, due: 2026-11-23 (today)]: Ship it',
        },
      ],
    })
    expect(await run(ULTIMATE, { action: 'list' })).toEqual({
      output: [
        {
          type: 'text',
          text: "The user's:\n- 1 [priority: high, due: 2026-11-23 (today)]: Ship it",
        },
      ],
    })
    expect((await list(tx))[0]).toMatchObject({ priority: 'high', due: '2026-11-23' })
    const edit = { action: 'update', id: 1, text: 'Ship it today', priority: 'low' }
    expect(compile(tool.parameters).check(edit)).toBe(true)
    expect(await run(ULTIMATE, edit)).toEqual({
      output: [
        {
          type: 'text',
          text: 'Updated 1 [priority: low, due: 2026-11-23 (today)]: Ship it today',
        },
      ],
    })
  } finally {
    clock.mockRestore()
  }
  const hooks = extension.hooks![0].handlers as GenerationHooks
  const before = (conversationId: ConversationId) =>
    hooks.beforeInput(
      {} as never,
      { tx, conversationId, agent: () => Promise.reject(new Error('Unused')) },
      BACKGROUND_CONTEXT,
    )
  expect(await before(9 as ConversationId)).toBeUndefined()
  expect(await before(ULTIMATE)).toBeDefined()
})

it('returns plain copies from actions.done and actions.reopen after a real commit settles', async () => {
  const home = await temp('ultimate-todos-settled-')
  const prepared = await prepareHarness({ home, ultimateRoot: home, userHome: home })
  const opened = await prepared.open(false)
  try {
    const host = createTestExtensionHost({ harness: () => opened.harness })
    const ctx = { host } as ActionContext
    const added = await actions.add({ text: 'Check overlay', owner: 'user' }, ctx)
    const done = await actions.done({ id: added.id }, ctx)
    expect(done).toMatchObject({ id: added.id, text: 'Check overlay', owner: 'user' })
    expect(done.done).toBeTypeOf('number')
    expect(JSON.parse(JSON.stringify(done))).toEqual(done)
    const reopened = await actions.reopen({ id: added.id }, ctx)
    expect(reopened).toEqual({
      id: added.id,
      at: added.at,
      text: 'Check overlay',
      owner: 'user',
    })
    expect(JSON.parse(JSON.stringify(reopened))).toEqual(reopened)
  } finally {
    await opened.close()
  }
})
