import type { ConversationId } from '@earendil-works/pi-durable'
import { InboxDoc } from '@earendil-works/pi-durable'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { fauxServer, post, temp } from '../../../test/helpers.ts'
import { add, LastOpenListCommittedWithInput as Seen, mark, reopen, update } from '../server.ts'

type Server = Awaited<ReturnType<typeof fauxServer>>
const servers: Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

const WHOLE =
  "Open to-dos (todo tool: done when finished):\nYours:\n- 1: Mine\nThe user's:\n- 2: Theirs"

/** @ultimate on a faux server with two open to-dos; an input holding HOLD stays busy until `release`. */
async function launch(home?: string) {
  const state = home ?? (await temp('ultimate-inbox-note-'))
  const server = await fauxServer({ ultimateRoot: resolve('.'), home: state, userHome: state })
  servers.push(server)
  const entered = Promise.withResolvers<void>()
  const hold = Promise.withResolvers<void>()
  const answer: FauxResponseFactory = async (request) => {
    server.host.faux!.appendResponses([answer])
    if (JSON.stringify(request.messages.at(-1)).includes('HOLD')) {
      entered.resolve()
      await hold.promise
    }
    return fauxAssistantMessage('Answer')
  }
  server.host.faux!.setResponses([answer])
  const id = (
    await post(server, '/api/extensions/subagents/actions/standing', { args: { name: 'ultimate' } })
  ).data.result as ConversationId
  const conversation = (await server.harness.conversation(id, context))!
  if (!home)
    await server.harness.commit(async (tx) => {
      await add(tx, 'Mine', 'ultimate')
      await add(tx, 'Theirs', 'user')
    }, context)
  const submit = (content: string) => conversation.submit({ type: 'input', content }, context)
  const say = async (text: string) =>
    expect((await (await submit(text)).wait(context)).status).toBe('done')
  /** Every note the conversation stored, also those no longer in its context. */
  const notes = async () =>
    (await conversation.entries({}, 1000, undefined, context)).items
      .filter((entry) => entry.kind === 'todos.note' && entry.conversationId === id)
      .toSorted((a, b) => a.id - b.id)
      .map((entry) => entry.model![0].content)
  const inContext = async () =>
    (await conversation.context(context)).entries
      .filter((entry) => entry.kind === 'todos.note')
      .map((entry) => entry.model![0].content)
  /** The `todo` tool's own list, as @ultimate gets it. */
  const list = async (): Promise<string> => {
    server.host.faux!.setResponses([
      fauxAssistantMessage(fauxToolCall('todo', { action: 'list' }), { stopReason: 'toolUse' }),
      answer,
    ])
    await say('List')
    const { entries } = await conversation.context(context)
    const result = entries.findLast((entry) => entry.model?.[0]?.role === 'toolResult')!
    return (result.model![0].content as { text: string }[])[0].text
  }
  /** Enough history for Pi to summarize rather than skip a short context. */
  const fill = () =>
    server.harness.commit(async (tx) => {
      for (let n = 0; n < 8; n++)
        await tx.appendEntry(id, {
          kind: 'pi.user',
          model: [{ role: 'user', content: `Part ${n} ${'word '.repeat(4000)}`, timestamp: n }],
        })
    }, context)
  const compact = async () =>
    server.harness.waitForTask(await conversation.compact(undefined, context), context)
  const marker = () => server.harness.commit((tx) => tx.latestHeadMarker(id), context)
  const queuedWrites = async () =>
    (await server.harness.snapshot(InboxDoc, id, context))!.items.filter(
      (item) => item.mode === 'write',
    )
  return {
    server,
    home: state,
    id,
    conversation,
    submit,
    say,
    notes,
    inContext,
    fill,
    list,
    compact,
    marker,
    queuedWrites,
    entered: entered.promise,
    release: hold.resolve,
  }
}

const CHANGED = 'To-dos changed (2 open; those not listed here are as before):'

it('tells the to-dos once per context, then only changes, across compaction, reset and reopening', async () => {
  const first = await launch()
  await first.say('One')
  await first.say('Two')
  expect(await first.notes()).toEqual([WHOLE])

  await first.fill()
  await first.compact()
  await first.server.harness.waitForIdle(context)
  expect((await first.marker())?.kind).toBe('pi.compaction')
  await first.say('After compaction')
  await first.say('Again')
  expect(await first.notes()).toEqual([WHOLE, `${HEADER}\n${omittedLine(2)}`])

  await first.conversation.reset(undefined, context)
  await first.say('After reset')
  await first.say('Again')
  expect(await first.inContext()).toEqual([WHOLE])

  await first.server.close()
  servers.splice(servers.indexOf(first.server), 1)
  const again = await launch(first.home)
  await again.say('Reopened')
  expect(await again.inContext()).toEqual([WHOLE])
  await again.server.harness.commit((tx) => update(tx, 1, 'Mine, reworded'), context)
  await again.say('Changed')
  expect(await again.inContext()).toEqual([WHOLE, `${CHANGED}\nYours:\n- 1: Mine, reworded`])
})

it.each(['compaction', 'reset'] as const)(
  'tells the to-dos once when a %s was queued before the input',
  async (kind) => {
    const f = await launch()
    await addDetailed(f)
    const whole = `${HEADER}\n${FULL}`
    const told = [whole, kind === 'compaction' ? SHORT : whole]
    await f.say('First')
    await f.fill()
    const before = (await f.marker())?.id
    const busy = await f.submit('HOLD')
    await f.entered
    if (kind === 'compaction') await f.compact()
    else await f.conversation.reset(undefined, context)
    expect(await f.queuedWrites()).toHaveLength(1)
    const next = await f.submit('Next')
    f.release()
    expect((await busy.wait(context)).status).toBe('done')
    expect((await next.wait(context)).status).toBe('done')
    await f.server.harness.waitForIdle(context)
    const marker = await f.marker()
    expect(marker?.kind).toBe(`pi.${kind}`)
    expect(marker?.id).not.toBe(before)
    expect(await f.notes()).toEqual(told)
    await f.say('Later')
    expect(await f.notes()).toEqual(told)
    await f.server.harness.commit((tx) => mark(tx, 1), context)
    await f.say('Changed')
    expect((await f.notes()).slice(2)).toEqual([`${CHANGED.replace('2', '6')}\nDone: 1`])
  },
)

const omittedLine = (count: number) =>
  `${count} more open, not listed: not high priority, due or linked to a conversation. todo {action: 'list'} shows all.`
const HEADER = 'Open to-dos (todo tool: done when finished):'

/** Adds 3 to 7 to the plain 1 and 2: 3 to 5 each important for one reason, 6 for all, 7 low. */
const addDetailed = (f: Awaited<ReturnType<typeof launch>>) =>
  f.server.harness.commit(async (tx) => {
    await add(tx, 'High', 'user', undefined, { priority: 'high' })
    await add(tx, 'Due', 'ultimate', undefined, { due: '2099-01-01' })
    await add(tx, 'Linked', 'user', undefined, { priority: 'low', conversation: 40 })
    await add(tx, 'All', 'ultimate', undefined, {
      priority: 'high',
      due: '2099-01-01',
      conversation: 41,
    })
    await add(tx, 'Low', 'user', undefined, { priority: 'low' })
  }, context)
const DETAILED = {
  mine: '- 4 [due 2099-01-01]: Due\n- 6 [high, due 2099-01-01, work #41]: All',
  theirs: '- 3 [high]: High\n- 5 [low, work #40]: Linked',
}
const FULL = `Yours:\n- 1: Mine\n${DETAILED.mine}\nThe user's:\n- 2: Theirs\n${DETAILED.theirs}\n- 7 [low]: Low`
const SHORT = `${HEADER}\nYours:\n${DETAILED.mine}\nThe user's:\n${DETAILED.theirs}\n${omittedLine(3)}`

it('tells only the important to-dos after a compaction, then changes to the others too', async () => {
  const f = await launch()
  await addDetailed(f)
  await f.say('First')
  await f.fill()
  await f.compact()
  await f.server.harness.waitForIdle(context)
  await f.say('After compaction')
  await f.say('Again')
  expect(await f.notes()).toEqual([`${HEADER}\n${FULL}`, SHORT])
  expect(await f.list()).toBe(FULL)

  const changed = (open: number) => CHANGED.replace('2', String(open))
  await f.server.harness.commit((tx) => update(tx, 1, 'Mine, reworded'), context)
  await f.say('Updated')
  await f.server.harness.commit((tx) => mark(tx, 2), context)
  await f.say('Done')
  await f.server.harness.commit((tx) => reopen(tx, 2), context)
  await f.say('Reopened')
  const added = await f.server.harness.commit((tx) => add(tx, 'New', 'user'), context)
  await f.say('Added')
  expect((await f.notes()).slice(2)).toEqual([
    `${changed(7)}\nYours:\n- 1: Mine, reworded`,
    `${changed(6)}\nDone: 2`,
    `${changed(7)}\nThe user's:\n- 2: Theirs\nReopened: 2`,
    `${changed(8)}\nThe user's:\n- ${added.id}: New`,
  ])

  await f.conversation.reset(undefined, context)
  await f.say('After reset')
  expect((await f.notes()).at(-1)).toBe(`${HEADER}\n${await f.list()}`)
})

it('still tells what changed between the last note and the compaction', async () => {
  const f = await launch()
  await f.server.harness.commit((tx) => add(tx, 'Third', 'user'), context)
  await f.say('First')
  await f.fill()
  await f.compact()
  await f.server.harness.waitForIdle(context)
  const added = await f.server.harness.commit(async (tx) => {
    await mark(tx, 2)
    return add(tx, 'New', 'user')
  }, context)
  await f.say('After compaction')
  await f.fill()
  await f.compact()
  await f.server.harness.waitForIdle(context)
  await f.say('After another')
  expect((await f.notes()).slice(1)).toEqual([
    `${HEADER}\nThe user's:\n- ${added.id}: New\n${omittedLine(2)}\nDone: 2`,
    `${HEADER}\n${omittedLine(3)}`,
  ])
})

it('tells the whole list once over a state that only kept the text last told', async () => {
  const f = await launch()
  await f.server.harness.commit(async (tx) => {
    ;(await tx.doc(Seen, f.id)).key = "Yours:\n- 1: Mine\nThe user's:\n- 2: Theirs"
  }, context)
  await f.say('First')
  await f.say('Second')
  expect(await f.notes()).toEqual([WHOLE])
  await f.server.harness.commit(async (tx) => {
    const seen = await tx.doc(Seen, f.id)
    for (const field of ['told', 'head', 'queuedHeads'] as const) delete seen[field]
    await mark(tx, 1)
    await mark(tx, 2)
  }, context)
  await f.say('Third')
  await f.say('Fourth')
  expect(await f.notes()).toEqual([WHOLE, 'No to-dos are open.'])
})

it("gives a thread its own whole list and leaves @ultimate's context alone", async () => {
  const f = await launch()
  await f.say('First')
  const started = await post(f.server, '/api/extensions/threads/actions/start', {
    args: { source: f.id, text: 'Why?' },
  })
  const thread = started.data.result.id as ConversationId
  await f.server.harness.waitForIdle(context)
  const own = async () =>
    (
      await f.server.harness.commit(
        (tx) => tx.scanEntries({ conversationId: thread }, 100),
        context,
      )
    ).items
      .filter((entry) => entry.kind === 'todos.note' && entry.conversationId === thread)
      .map((entry) => entry.model![0].content)
  expect(await own()).toEqual([WHOLE])
  await f.say('Second')
  expect(await f.notes()).toEqual([WHOLE])
})
