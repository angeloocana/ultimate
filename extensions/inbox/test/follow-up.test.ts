import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { defineDoc, InboxDoc } from '@earendil-works/pi-durable'
import type { SubmissionId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { emit } from '../../../server/events.ts'
import { prepareHarness } from '../../../server/harness.ts'
import { temp } from '../../../test/helpers.ts'
import { actions, FollowUps } from '../server.ts'

const prepare = (home: string) =>
  prepareHarness({ ultimateRoot: home, userHome: home, home, faux: fauxProvider() })

it('keeps receipts for independent sends and tracks each input through settlement', async () => {
  const prepared = await prepare(await temp())
  prepared.faux!.setResponses([
    fauxAssistantMessage('First answer'),
    fauxAssistantMessage('Follow-up answer'),
  ])
  const { root, harness } = await prepared.open()
  try {
    const actionContext = {
      host: { harness: () => harness, emit },
      conversationId: root.id,
    } as ActionContext
    const status = (submissionId: number) => actions.followUpStatus({ submissionId }, actionContext)
    const send = (item: string, text: string) =>
      actions.submitFollowUp({ item, text }, actionContext)
    const input = async (id: number) => (await harness.submission(id as SubmissionId, context))!
    const previous = await root.submit({ type: 'input', content: 'Previous prompt' }, context)
    await previous.wait(context)
    harness.hold()
    try {
      const [followUp, cancelled] = await Promise.all([
        send('todo:1', 'About the to-do'),
        send('message:1', 'About the question'),
      ])
      expect(await harness.snapshot(FollowUps, root.id, context)).toEqual({
        items: { 'todo:1': followUp, 'message:1': cancelled },
      })
      expect(await status(previous.id)).toEqual({ status: 'replied' })
      expect(await status(followUp.submissionId)).toEqual({ status: 'pending' })
      expect(await (await input(cancelled.submissionId)).abort(context)).toBe('aborted')
      expect(await status(cancelled.submissionId)).toEqual({ status: 'no-reply' })
      harness.release()
      await (await input(followUp.submissionId)).wait(context)
      expect(await status(followUp.submissionId)).toEqual({ status: 'replied' })
    } finally {
      harness.release()
    }
  } finally {
    await harness.close(context)
  }
})

it('sends an image-only follow-up without an empty text block', async () => {
  const prepared = await prepare(await temp())
  const sent: unknown[] = []
  prepared.faux!.setResponses([
    (transcript) => {
      sent.push(transcript.messages.findLast((message) => message.role === 'user')?.content)
      return fauxAssistantMessage('Seen')
    },
  ])
  const { root, harness } = await prepared.open()
  try {
    const image = { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }
    const { submissionId } = await actions.submitFollowUp(
      { item: 'todo:1', text: '', images: [image] },
      { host: { harness: () => harness, emit }, conversationId: root.id } as ActionContext,
    )
    await (await harness.submission(submissionId, context))!.wait(context)
    expect(sent).toEqual([[image]])
  } finally {
    await harness.close(context)
  }
})

it('keeps a stored v1 receipt, and queues no prompt when its commit fails', async () => {
  const home = await temp()
  const stored = { items: { 'todo:1': { to: 1, submissionId: 412, at: 7 } } }
  const V1FollowUps = defineDoc<typeof stored>({
    kind: 'inbox.follow-ups',
    version: 1,
    checkpointWhen: () => false,
    scope: 'conversation',
    history: 'latest',
    fork: 'initial',
    initial: () => ({ items: {} }) as typeof stored,
  })
  const v1 = await (await prepare(home)).open(false)
  await v1.harness.commit(async (tx) => {
    Object.assign(await tx.doc(V1FollowUps, v1.root.id), stored)
  }, context)
  await v1.close()
  const v2 = await (await prepare(home)).open(false)
  const { root, harness } = v2
  try {
    expect(await harness.snapshot(FollowUps, root.id, context)).toEqual(stored)
    const failing = {
      host: { harness: () => harness, emit: () => Promise.reject(new Error('disk full')) },
      conversationId: root.id,
    } as unknown as ActionContext
    await expect(
      actions.submitFollowUp({ item: 'todo:1', text: 'About it' }, failing),
    ).rejects.toThrow('disk full')
    expect(await harness.snapshot(FollowUps, root.id, context)).toEqual(stored)
    expect((await harness.snapshot(InboxDoc, root.id, context))?.items ?? []).toEqual([])
  } finally {
    await v2.close()
  }
})
