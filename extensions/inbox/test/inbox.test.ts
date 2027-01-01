import type { ConversationId, GenerationHooks, JsonObject, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { expect, it, vi } from 'vitest'
import inboxExtension, {
  add,
  append,
  Inbox,
  DONE_LIMIT,
  KEY_LIMIT,
  mark,
  notice,
  noteFor,
  reopen,
  update,
} from '../server.ts'
import { prepareHarness } from '../../../server/harness.ts'
import { createTestExtensionHost, temp } from '../../../test/helpers.ts'
import { compile } from '@earendil-works/pi-schema'
import { defineDoc } from '@earendil-works/pi-durable'
import { RunFailed } from '../api.ts'

const ULTIMATE = 5 as ConversationId

/** A transaction over plain documents, keyed by kind and conversation; @ultimate is conversation 5. */
function fakeTx() {
  const docs = new Map<string, object>()
  return {
    docs,
    tx: {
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
      latestHeadMarker: async () => undefined,
      entry: async (id: number) => (id === 23 ? { conversationId: ULTIMATE } : undefined),
    } as unknown as Tx,
  }
}
const list = async (tx: Tx) => (await tx.doc(Inbox, 1 as ConversationId)).items

it('adds to-dos by owner and refuses empty text or an unknown owner', async () => {
  const { tx } = fakeTx()
  expect(await add(tx, '  Deploy fleet  ', 'ultimate')).toMatchObject({
    id: 1,
    text: 'Deploy fleet',
  })
  expect(await add(tx, 'Rotate the key', 'user')).toMatchObject({ id: 2, owner: 'user' })
  await expect(add(tx, ' ', 'user')).rejects.toThrow('nonempty')
  await expect(add(tx, 'x', 'lander')).rejects.toThrow('owner')
  expect((await list(tx)).map((todo) => todo.id)).toEqual([1, 2])
})

it('files a keyed to-do once, remembering the newest keys', async () => {
  const { tx } = fakeTx()
  const first = await add(tx, 'Capture 1', 'user', 'cap-1')
  expect(await add(tx, 'Capture 1 retried', 'user', 'cap-1')).toMatchObject({
    id: first.id,
    text: 'Capture 1',
  })
  await add(tx, 'Capture 2', 'user', 'cap-2')
  await add(tx, 'Plain', 'user')
  await add(tx, 'Plain', 'user')
  expect((await list(tx)).map((item) => item.text)).toEqual([
    'Capture 1',
    'Capture 2',
    'Plain',
    'Plain',
  ])
  for (let i = 3; i <= KEY_LIMIT + 1; i++) await add(tx, `c${i}`, 'user', `cap-${i}`)
  expect((await add(tx, 'Capture 2 again', 'user', 'cap-2')).text).toBe('Capture 2')
  expect((await add(tx, 'Capture 1 again', 'user', 'cap-1')).text).toBe('Capture 1 again')
  await expect(add(tx, 'x', 'user', '')).rejects.toThrow('key must be a nonempty string')
  await expect(add(tx, 'x', 'user', 'k'.repeat(201))).rejects.toThrow('at most 200')
})

it('ticks an item, keeping only the newest done ones', async () => {
  const { tx } = fakeTx()
  for (let i = 0; i < DONE_LIMIT + 2; i++) await add(tx, `t${i}`, 'ultimate')
  expect((await mark(tx, 1)).done).toBeTypeOf('number')
  // Everything but the last was ticked long ago, in id order; ticking the last drops the two oldest ticks.
  for (const item of (await list(tx)).slice(0, -1)) item.done = item.id
  await mark(tx, DONE_LIMIT + 2)
  const ids = (await list(tx)).map((item) => item.id)
  expect(ids).toEqual(Array.from({ length: DONE_LIMIT }, (_, i) => i + 3))
  await expect(mark(tx, 999)).rejects.toThrow('No inbox item 999')
})

it('reads a stored v1 to-do list as v2 inbox items', () => {
  const stored = { next: 3, items: [{ id: 2, text: 'Rotate the key', owner: 'user', at: 1 }] }
  expect(Inbox.definition.migrate!(stored, 1)).toEqual({
    next: 3,
    items: [{ id: 2, kind: 'todo', text: 'Rotate the key', owner: 'user', at: 1 }],
  })
})

it('reads a v1 store’s to-dos with their priority, due date, work link and done items', async () => {
  const home = await temp('ultimate-inbox-v1-')
  const items: JsonObject[] = [
    { id: 1, text: 'Old', owner: 'user', at: 1, done: 5, priority: 'low', due: '2026-01-02' },
    { id: 2, text: 'Rotate', owner: 'user', at: 2, priority: 'high', due: '2026-11-23' },
    { id: 3, text: 'Build it', owner: 'ultimate', at: 3, conversation: 1234 },
  ]
  const V1Todos = defineDoc<{ next: number; items: JsonObject[] }>({
    kind: 'todos',
    version: 1,
    checkpointWhen: () => false,
    scope: 'conversation',
    history: 'latest',
    fork: 'initial',
    initial: () => ({ next: 1, items: [] }),
  })
  const open = async () =>
    (await prepareHarness({ home, ultimateRoot: home, userHome: home })).open(false)
  const v1 = await open()
  await v1.harness.commit(async (tx) => {
    Object.assign(await tx.doc(V1Todos, v1.root.id), { next: 4, items })
  }, BACKGROUND_CONTEXT)
  await v1.close()
  const v2 = await open()
  try {
    expect(await v2.harness.snapshot(Inbox, v2.root.id, BACKGROUND_CONTEXT)).toEqual({
      next: 4,
      items: items.map((item) => ({ kind: 'todo', ...item })),
    })
    const reopened = await v2.harness.commit((tx) => reopen(tx, 1), BACKGROUND_CONTEXT)
    expect(reopened).toMatchObject({ id: 1, priority: 'low', due: '2026-01-02' })
    expect(reopened.done).toBeUndefined()
  } finally {
    await v2.close()
  }
})

it('sets, changes and clears priority, due date and work link, and refuses bad ones whole', async () => {
  const { tx } = fakeTx()
  const details = { priority: 'high', due: '2028-02-29', conversation: 1234 }
  const added = await add(tx, 'Ship #99', 'ultimate', undefined, details)
  expect(added).toMatchObject(details)
  expect(await update(tx, 1, undefined, { priority: 'low' })).toEqual({ ...added, priority: 'low' })
  await expect(update(tx, 1, 'New text', { due: '2027-02-29' })).rejects.toThrow('calendar date')
  await expect(update(tx, 1, undefined, { priority: 'urgent' })).rejects.toThrow(
    'high, normal, low',
  )
  await expect(update(tx, 1, undefined, { conversation: 0 })).rejects.toThrow('conversation id')
  await expect(update(tx, 1, undefined)).rejects.toThrow(
    'needs text, priority, due, conversation, approved or hold',
  )
  const cleared = await update(tx, 1, undefined, { due: null, conversation: null })
  expect(cleared).toEqual({
    id: 1,
    kind: 'todo',
    text: 'Ship #99',
    owner: 'ultimate',
    at: added.at,
    priority: 'low',
  })
  expect(await list(tx)).toEqual([cleared])
  await notice(tx, 'Missing KEY')
  await expect(reopen(tx, 2)).rejects.toThrow('No to-do 2')
})

it('keeps every completed to-do when a notice is dismissed', async () => {
  const { tx } = fakeTx()
  for (let i = 0; i < DONE_LIMIT; i++) await mark(tx, (await add(tx, `t${i}`, 'user')).id)
  await notice(tx, 'Missing KEY')
  await mark(tx, DONE_LIMIT + 1)
  expect((await list(tx)).filter((item) => item.kind === 'todo')).toHaveLength(DONE_LIMIT)
  expect((await reopen(tx, 1)).done).toBeUndefined()
})

it('keeps the to-do just ticked when the whole history has the same time', async () => {
  const { tx } = fakeTx()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(12345)
  try {
    for (let i = 0; i <= DONE_LIMIT; i++) await mark(tx, (await add(tx, `t${i}`, 'user')).id)
    const items = await list(tx)
    expect(items).toHaveLength(DONE_LIMIT)
    expect(items.at(-1)?.id).toBe(DONE_LIMIT + 1)
  } finally {
    clock.mockRestore()
  }
})

it('keeps one open notice per text, and leaves notices and failures out of the to-do note', async () => {
  const { tx } = fakeTx()
  await notice(tx, 'Missing KEY')
  await notice(tx, 'Missing KEY')
  await append(tx, { kind: 'failure', text: '#4 failed', owner: 'user', conversation: 4 as never })
  expect((await list(tx)).map((item) => item.kind)).toEqual(['notice', 'failure'])
  expect(await noteFor(tx, ULTIMATE, 0)).toBeUndefined()
  await mark(tx, 1)
  await notice(tx, 'Missing KEY')
  expect((await list(tx)).filter((item) => item.done === undefined)).toHaveLength(2)
})

it('updates an open to-do in place, refusing unknown ids, bad text and done ones', async () => {
  const { tx } = fakeTx()
  const added = await add(tx, 'Log in at the old address', 'ultimate')
  const updated = await update(tx, added.id, '  Log in at the new address  ')
  expect(updated).toMatchObject({
    id: added.id,
    text: 'Log in at the new address',
    owner: added.owner,
    at: added.at,
  })
  expect(await list(tx)).toEqual([updated])
  await expect(update(tx, 999, 'Nope')).rejects.toThrow('No to-do 999')
  await expect(update(tx, added.id, ' ')).rejects.toThrow('nonempty')
  await expect(update(tx, added.id, 'x'.repeat(301))).rejects.toThrow('at most 300')
  await mark(tx, added.id)
  await expect(update(tx, added.id, 'Too late')).rejects.toThrow('already done')
})

it('tells @ultimate the open list once, then only what changed', async () => {
  const { tx } = fakeTx()
  const content = async () => (await noteFor(tx, ULTIMATE, 0))?.entries[0].model[0].content
  expect(await content()).toBeUndefined()
  await add(tx, 'Mine', 'ultimate')
  await add(tx, 'Theirs', 'user')
  expect(await content()).toBe(
    "Open to-dos (todo tool: done when finished):\nYours:\n- 1: Mine\nThe user's:\n- 2: Theirs",
  )
  expect(await content()).toBeUndefined()
  await update(tx, 1, 'Mine, now cheaper')
  expect(await content()).toBe(
    'To-dos changed (2 open; those not listed here are as before):\nYours:\n- 1: Mine, now cheaper',
  )
  expect(await content()).toBeUndefined()
  await add(tx, 'Another', 'user')
  await mark(tx, 1)
  expect(await content()).toBe(
    "To-dos changed (2 open; those not listed here are as before):\nThe user's:\n- 3: Another\nDone: 1",
  )
  await mark(tx, 2)
  await mark(tx, 3)
  expect(await content()).toBe('Done: 2, 3\nNo to-dos are open.')
  expect(await content()).toBeUndefined()
})

it('tells @ultimate which details changed and what was reopened, and nothing else', async () => {
  const { tx } = fakeTx()
  const noon = (day: number) => new Date(2026, 10, day, 12).getTime()
  const content = async (day = 21) =>
    (await noteFor(tx, ULTIMATE, noon(day)))?.entries[0].model[0].content
  await add(tx, 'Submit', 'user', undefined, { priority: 'high', due: '2026-11-23' })
  await add(tx, 'Plain', 'user')
  await add(tx, 'Build', 'ultimate')
  await mark(tx, 2)
  expect(await content()).toBe(
    "Open to-dos (todo tool: done when finished):\nYours:\n- 3: Build\nThe user's:\n- 1 [high, due 2026-11-23]: Submit",
  )
  await update(tx, 3, undefined, { conversation: 1234 })
  await reopen(tx, 2)
  await add(tx, 'New', 'user')
  expect(await content()).toBe(
    "To-dos changed (4 open; those not listed here are as before):\nYours:\n- 3 [work #1234]: Build\nThe user's:\n- 2: Plain\n- 4: New\nReopened: 2",
  )
  expect(await content(22)).toBeUndefined()
  const changed = 'To-dos changed (4 open; those not listed here are as before):'
  expect(await content(23)).toBe(
    `${changed}\nThe user's:\n- 1 [high, due 2026-11-23 (today)]: Submit`,
  )
  expect(await content(23)).toBeUndefined()
  await update(tx, 1, undefined, { priority: 'normal', due: null })
  expect(await content(24)).toBe(`${changed}\nThe user's:\n- 1: Submit`)
  expect(await content(25)).toBeUndefined()
})

it("keeps the todo tool to @ultimate and the note to @ultimate's inputs", async () => {
  const { tx } = fakeTx()
  const extension = inboxExtension(
    createTestExtensionHost({
      doc: () => undefined,
      implement: () => {},
      onOpen: () => {},
      react: () => {},
    }),
  )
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
  expect(await run(ULTIMATE, { action: 'add', text: 'Ship it', owner: 'user' })).toEqual({
    output: [{ type: 'text', text: 'Added 1 for user: Ship it' }],
  })
  expect(await run(ULTIMATE, { action: 'update', id: 1, text: 'Ship it today' })).toEqual({
    output: [{ type: 'text', text: 'Updated 1: Ship it today' }],
  })
  expect(await run(ULTIMATE, { action: 'list' })).toEqual({
    output: [{ type: 'text', text: "The user's:\n- 1: Ship it today" }],
  })
  const due = '2020-01-02'
  for (const [args, text] of [
    [
      { action: 'update', id: 1, priority: 'high', due, conversation: 40 },
      `Updated 1 [high, due ${due} (overdue), work #40]: Ship it today`,
    ],
    [{ action: 'update', id: 1, due: null, conversation: null }, 'Updated 1 [high]: Ship it today'],
    [{ action: 'done', id: 1 }, 'Done 1: Ship it today'],
    [{ action: 'reopen', id: 1 }, 'Reopened 1 [high]: Ship it today'],
    [
      { action: 'add', text: 'Look', owner: 'ultimate', priority: 'low', conversation: 41 },
      'Added 2 for ultimate [low, work #41]: Look',
    ],
  ] as const) {
    expect(compile(tool.parameters).check(args)).toBe(true)
    expect(await run(ULTIMATE, args)).toEqual({ output: [{ type: 'text', text }] })
  }
  const approved = { conversation: ULTIMATE, entry: 23 }
  const plan = { action: 'update', id: 2, approved, hold: 'test device' }
  expect(compile(tool.parameters).check(plan)).toBe(true)
  await run(ULTIMATE, plan)
  expect((await list(tx))[1]).toMatchObject({ approved, hold: 'test device' })
  await expect(
    run(ULTIMATE, { ...plan, approved: { conversation: 4, entry: 23 } }),
  ).rejects.toThrow('decision')
  expect(await run(ULTIMATE, { action: 'update', id: 2, hold: null })).toEqual({
    output: [{ type: 'text', text: 'Updated 2 [low, work #41, approved #5/23]: Look' }],
  })
  expect((await update(tx, 2, 'A different outcome')).approved).toBeUndefined()
  await run(ULTIMATE, { action: 'update', id: 2, approved })
  await mark(tx, 2)
  expect((await reopen(tx, 2)).approved).toBeUndefined()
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

it('keeps each reported failed run as a failure item', async () => {
  const reactors: { handler: (tx: Tx, event: { data: unknown }) => Promise<void> }[] = []
  inboxExtension(
    createTestExtensionHost({
      onOpen: () => {},
      react: (_name: string, events: readonly unknown[], handler: never) => {
        if (events.includes(RunFailed)) reactors.push({ handler })
      },
    }),
  )
  const { tx } = fakeTx()
  await reactors[0].handler(tx, {
    data: { conversation: 4, text: '#4 "Fix" failed: no model', owner: 'user' },
  })
  expect(await list(tx)).toMatchObject([
    { id: 1, kind: 'failure', owner: 'user', conversation: 4, text: '#4 "Fix" failed: no model' },
  ])
})
