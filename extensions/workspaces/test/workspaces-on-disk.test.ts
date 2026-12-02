import { chmod, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { afterEach, expect, it } from 'vitest'
import { context, prepareHarness } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import { createTestExtensionHost, temp } from '../../../test/helpers.ts'
import workspaceExtension from '../server.ts'
import { Workspaces, workspaces } from '../workspaces.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) await close()
})

it('rethrows permission errors from onDisk instead of treating a live checkout as removed', async () => {
  const dir = await temp('ultimate-workspaces-ondisk-')
  const locked = join(dir, 'locked')
  const checkout = join(locked, 'wt')
  const projectRoot = join(dir, 'project')
  await mkdir(checkout, { recursive: true })
  await mkdir(projectRoot, { recursive: true })

  const prepared = await prepareHarness({
    home: join(dir, 'state'),
    userHome: dir,
    projectRoot,
    ultimateRoot: projectRoot,
  })
  let opened!: Awaited<ReturnType<typeof prepared.open>>
  const resources = new Map<string, unknown>()
  const closers: (() => Promise<void>)[] = []
  const host = createTestExtensionHost({
    ...prepared,
    harness: () => opened.harness,
    metadata: Metadata,
    implement: () => {},
    need: () => ({}),
    want: () => undefined,
    projectSettings: async () => ({}),
    extensions: () => [{ name: 'workspaces', enabled: true }],
    resource<T>(key: string, create: () => T): T {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key) as T
    },
    onOpen: () => {},
    onClose: (close: () => Promise<void>) => closers.push(close),
  })
  prepared.registry.install(workspaceExtension(host))
  opened = await prepared.open()
  cleanup.push(async () => {
    for (const close of closers) await close()
    await opened.close()
  })

  const branch = await opened.harness.createConversation(
    {
      ownership: { kind: 'ownerless' },
      agent: { model: { provider: 'faux', modelId: 'faux-1' } },
    },
    context,
  )
  await opened.harness.commit(async (tx) => {
    ;(await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).items[String(branch.id)] = {
      source: join(dir, 'missing-source'),
      path: checkout,
      branch: 'ultimate/test',
      target: 'main',
      base: '0000000000000000000000000000000000000000',
      state: 'ready',
    }
  }, context)

  const service = workspaces(host)
  await chmod(locked, 0o000)
  cleanup.push(async () => chmod(locked, 0o700))

  await expect(service.release([branch.id], context)).rejects.toMatchObject({ code: 'EACCES' })
  expect((await service.get(branch.id, context))?.state).toBe('ready')
  await expect(service.ready(branch.id, context)).rejects.toMatchObject({ code: 'EACCES' })
  expect((await service.get(branch.id, context))?.state).toBe('ready')
})
