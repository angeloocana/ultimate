import type { ConversationId } from '@earendil-works/pi-durable'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Tx } from '@earendil-works/pi-durable'
import { randomUUID } from 'node:crypto'
import { appendFileSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isMissing } from '../../lib/errors.shared.ts'
import { readPidFile, spawnGroup, stopGroup, sweepPidFiles } from '../../lib/process-group.ts'
import { deadline, type Cancel } from '../../lib/timers.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { BackgroundGroups } from './api.ts'

export type Started = { conversation: ConversationId; name: string }

const groups = (home: string) => join(home, 'background')
const conversationGroups = (home: string, id: string) => join(groups(home), id)
export const startedByThisProcess = (name: string) => name.startsWith(`${process.pid}-`)
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`
export const dropHostNodeEnv = 'unset NODE_ENV'

export async function startBackground(
  host: Pick<ExtensionHost, 'home' | 'notice'>,
  conversation: ConversationId,
  cwd: string,
  command: string,
  { signal, timeout }: { signal?: AbortSignal; timeout?: number },
) {
  if (timeout !== undefined && (!Number.isFinite(timeout) || timeout <= 0))
    throw new Error('Set a positive background timeout in seconds, or omit it for no deadline')
  const directory = conversationGroups(host.home, String(conversation))
  await mkdir(directory, { recursive: true })
  signal?.throwIfAborted()
  const name = `${process.pid}-${randomUUID()}`
  const pidFile = join(directory, `${name}.pid`)
  const log = join(directory, `${name}.log`)
  const commandFile = join(directory, `${name}.cmd`)
  const expired = Promise.withResolvers<true>()
  let cancelDeadline: Cancel | undefined
  let group: ReturnType<typeof spawnGroup>
  try {
    if (timeout !== undefined)
      cancelDeadline = deadline(timeout * 1000, () => expired.resolve(true), { unref: true })
    writeFileSync(log, '')
    writeFileSync(commandFile, command)
    group = spawnGroup(
      'bash',
      ['-c', `exec </dev/null >>${quoted(log)} 2>&1\n${dropHostNodeEnv}\n${command}`],
      { cwd, pidFile },
    )
    if (group.child.pid === undefined) throw new Error('The background command did not start')
  } catch (error) {
    cancelDeadline?.()
    await rm(commandFile, { force: true })
    throw error
  }
  const pid = group.child.pid
  let stopping: Promise<void> | undefined
  const stopOwnedGroup = () => (stopping ??= stopGroup(pid, { pidFile, leader: group }))
  const stop = async () => {
    cancelDeadline?.()
    await stopOwnedGroup()
    await rm(commandFile, { force: true })
  }
  group.child.stdout.resume()
  let logFailed = false
  group.child.stderr.on('data', (data: Buffer) => {
    if (logFailed) return
    try {
      appendFileSync(log, data)
    } catch (error) {
      logFailed = true
      host.notice(`Background group ${pid}: ${String(error)}`)
    }
  })
  const ended = group.ended.then(() => false)
  const exited = (cancelDeadline ? Promise.race([ended, expired.promise]) : ended).then(
    async (timedOut) => {
      cancelDeadline?.()
      await stopOwnedGroup().catch((error: unknown) =>
        host.notice(`Background group ${pid}: ${String(error)}`),
      )
      await group.ended
      return timedOut
        ? { exitCode: null, signal: 'timed out' }
        : { exitCode: group.child.exitCode, signal: group.child.signalCode }
    },
  )
  return { pgid: pid, log, started: { conversation, name }, stop, exited }
}

export async function recordStarted(tx: Tx, { conversation, name }: Started) {
  const { started } = await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)
  started[conversation] = [...(started[conversation] ?? []), name]
}

export async function forgetStarted(tx: Tx, keep: (name: string) => boolean) {
  const { started } = await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)
  for (const [conversation, names] of Object.entries(started)) {
    const kept = names.filter(keep)
    if (kept.length) started[conversation] = kept
    else delete started[conversation]
  }
}

export async function takeGroup(tx: Tx, { conversation, name }: Started) {
  const { started } = await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)
  if (!started[conversation]?.includes(name)) return false
  await forgetStarted(tx, (other) => other !== name)
  return true
}

export async function takeStarted(tx: Tx, conversations: ConversationId[]) {
  const { started } = await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)
  const taken: Started[] = []
  for (const conversation of conversations) {
    for (const name of started[conversation] ?? []) taken.push({ conversation, name })
    delete started[conversation]
  }
  return taken
}

export async function stopStarted(home: string, taken: Started[]) {
  for (const { conversation, name } of taken) {
    const pidFile = join(conversationGroups(home, String(conversation)), `${name}.pid`)
    const pid = await readPidFile(pidFile)
    if (pid) await stopGroup(pid, { pidFile })
    for (const file of [`${name}.log`, `${name}.cmd`])
      await rm(join(conversationGroups(home, String(conversation)), file), { force: true })
  }
}

async function filesIn(directory: string) {
  try {
    return await readdir(directory)
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

export type Swept = {
  conversation: ConversationId
  name: string
  pgid: number | null
  command: string
  log: string
}

async function unannounced(home: string, keep: (name: string) => boolean) {
  const found: Swept[] = []
  for (const id of await filesIn(groups(home))) {
    const directory = conversationGroups(home, id)
    for (const file of await filesIn(directory)) {
      if (!file.endsWith('.cmd') || keep(file)) continue
      const name = file.slice(0, -'.cmd'.length)
      found.push({
        conversation: Number(id) as ConversationId,
        name,
        pgid: (await readPidFile(join(directory, `${name}.pid`))) ?? null,
        command: await readFile(join(directory, file), 'utf8'),
        log: join(directory, `${name}.log`),
      })
    }
  }
  return found
}

export async function sweepEarlierProcesses(
  home: string,
  keep = startedByThisProcess,
  announce: (swept: Swept) => Promise<void> = async () => {},
) {
  const swept = await unannounced(home, keep)
  const owed = new Set(swept.flatMap(({ name }) => [`${name}.cmd`, `${name}.log`]))
  for (const id of await filesIn(groups(home))) {
    const directory = conversationGroups(home, id)
    await sweepPidFiles(directory, keep)
    for (const file of await filesIn(directory))
      if (!keep(file) && !owed.has(file)) await rm(join(directory, file), { force: true })
  }
  for (const group of swept) {
    await announce(group)
    await rm(join(conversationGroups(home, String(group.conversation)), `${group.name}.cmd`), {
      force: true,
    })
  }
}

export const forgetCommand = (home: string, { conversation, name }: Started) =>
  rm(join(conversationGroups(home, String(conversation)), `${name}.cmd`), { force: true })
