import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { openChapter } from '../lib/chapter-read.ts'
import { context, prepareHarness } from '../server/harness.ts'
import { Metadata } from '../server/metadata.ts'
import { temp } from './helpers.ts'

it('replays a document from its latest base and later revisions, and throws without a base', async () => {
  const home = await temp('ultimate-chapter-read-')
  const prepared = await prepareHarness({
    ultimateRoot: home,
    userHome: home,
    home,
    faux: fauxProvider(),
  })
  const opened = await prepared.open(false)
  let id: number
  let retiredId: number
  try {
    const conversation = await opened.harness.createConversation(
      { ownership: { kind: 'ownerless' } },
      context,
    )
    id = conversation.id
    const retired = await opened.harness.createConversation(
      { ownership: { kind: 'ownerless' } },
      context,
    )
    retiredId = retired.id
    await retired.commit(async (tx) => {
      ;(await tx.doc(Metadata, retired.id)).title = 'Retired title'
    }, context)
    await retired.commit((tx) => tx.retireDoc(Metadata, retired.id), context)
    for (let n = 1; n <= 120; n++)
      await conversation.commit(async (tx) => {
        ;(await tx.doc(Metadata, conversation.id)).title = `Title ${n}`
      }, context)
  } finally {
    await opened.close()
  }

  {
    using db = new DatabaseSync(prepared.database, { readOnly: true })
    const bases = db
      .prepare("SELECT count(*) AS n FROM document_revisions WHERE kind = 'base'")
      .get()
    expect(Number(bases?.n)).toBeGreaterThan(1)
    using chapter = openChapter(prepared.database)
    expect(chapter.document(Metadata.definition.kind, id)).toMatchObject({ title: 'Title 120' })
    expect(chapter.document(Metadata.definition.kind, retiredId)).toBeUndefined()
  }

  {
    using db = new DatabaseSync(prepared.database)
    const { changes } = db.prepare("DELETE FROM document_revisions WHERE kind = 'base'").run()
    expect(changes).toBeGreaterThan(0)
  }
  using chapter = openChapter(prepared.database)
  expect(() => chapter.document(Metadata.definition.kind, id)).toThrow(/is missing a required base/)
})
