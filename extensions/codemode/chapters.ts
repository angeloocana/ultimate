import { Worker } from 'node:worker_threads'
import { settled } from '../../lib/errors.shared.ts'
import { sliceWhole, sliceWholeEnd } from '../../lib/format.shared.ts'
import { parseConversationId } from '../../lib/ids.shared.ts'
import type {
  ConversationId,
  ConversationRecord,
  EntryRecord,
  EntryId,
} from '@earendil-works/pi-durable'
import { openChapter } from '../../lib/chapter-read.ts'
import { chapterFiles, readChapters } from '../../lib/chapters.ts'
import { shortTitle } from '../../lib/title.ts'

export const limit = (value: unknown, fallback = 100) => {
  const n = value ?? fallback
  if (typeof n !== 'number' || Number.isNaN(n)) throw new Error('limit must be a number')
  return Math.min(Math.max(1, Math.trunc(n)), 1000)
}
export const id = (value: unknown): ConversationId => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
    throw new Error('conversationId must be a positive integer')
  return parseConversationId(value)
}

export function concludedWithOwners(records: readonly ConversationRecord[], concluded: unknown) {
  const done = new Set(Array.isArray(concluded) ? (concluded as ConversationId[]) : [])
  const owners = new Map(records.map((record) => [record.id, record.owner?.conversationId]))
  const inConcludedTree = (conversation: ConversationId) => {
    for (let at: ConversationId | undefined = conversation; at !== undefined; at = owners.get(at))
      if (done.has(at)) return true
    return false
  }
  return new Set(records.filter((record) => inConcludedTree(record.id)).map((record) => record.id))
}

export type HistoryRead = 'conversations' | 'entries' | 'search'

export type ConversationsOptions = { after?: number; limit?: number }

export function conversationWindow(
  records: readonly ConversationRecord[],
  options: ConversationsOptions | undefined,
) {
  const { after, limit: max } = options ?? {}
  if (after !== undefined && (!Number.isInteger(after) || after < 0))
    throw new Error('after must be a nonnegative integer conversation id')
  const matching = after === undefined ? records : records.filter((record) => record.id > after)
  return max === undefined
    ? matching
    : matching.toSorted((a, b) => b.id - a.id).slice(0, limit(max))
}

export type SearchOptions = {
  conversationId?: ConversationId
  limit?: number
  kinds?: string[]
  full?: boolean
}

export function searchHit(entry: EntryRecord, text: string, options: SearchOptions) {
  if (options.kinds && !options.kinds.includes(entry.kind)) return undefined
  const json = JSON.stringify(entry)
  const at = json.indexOf(text)
  if (at < 0) return undefined
  if (options.full) return entry
  const before = json.slice(0, at)
  const after = json.slice(at)
  const end = text.length + 120
  const time = entry.model?.[0]?.timestamp
  return {
    conversation: entry.conversationId,
    id: entry.id,
    kind: entry.kind,
    ...(typeof time === 'number' && { at: new Date(time).toISOString() }),
    excerpt: `${before.length > 80 ? '…' : ''}${sliceWholeEnd(before, 80)}${sliceWhole(after, end)}${after.length > end ? '…' : ''}`,
  }
}

export type EntriesOptions = { kinds?: string[]; limit?: number; before?: EntryId; full?: boolean }

const cut = (text: string, max: number) => (text.length > max ? `${sliceWhole(text, max)}…` : text)
const toolResultHeadAndExitStatusTail = (text: string) =>
  `${sliceWhole(text, 300)}\n…\n${sliceWholeEnd(text, 700)}`

export function compactEntry(entry: EntryRecord) {
  const message = entry.model?.[0] as
    | {
        role?: string
        content?: unknown
        timestamp?: number
        toolName?: string
        stopReason?: string
        errorMessage?: string
        isError?: boolean
      }
    | undefined
  const content = message?.content
  const blocks = (
    typeof content === 'string'
      ? [{ type: 'text', text: content }]
      : Array.isArray(content)
        ? content
        : []
  ) as { type?: string; text?: string; name?: string; arguments?: unknown }[]
  let text = blocks
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
  if (message?.role === 'toolResult' && text.length > 1000)
    text = toolResultHeadAndExitStatusTail(text)
  const tools = blocks
    .filter((block) => block.type === 'toolCall')
    .map((block) => ({ name: block.name, args: cut(JSON.stringify(block.arguments ?? {}), 200) }))
  const stop = message?.stopReason
  const error = message?.errorMessage ?? (message?.isError ? true : undefined)
  return {
    id: entry.id,
    kind: entry.kind,
    ...(typeof message?.timestamp === 'number' && {
      at: new Date(message.timestamp).toISOString(),
    }),
    ...(message?.role && { role: message.role }),
    ...(message?.toolName && { tool: message.toolName }),
    ...(text && { text }),
    ...(tools.length > 0 && { tools }),
    ...(stop && stop !== 'stop' && stop !== 'toolUse' && { stopReason: stop }),
    ...(error !== undefined && { error }),
    ...(entry.data !== undefined &&
      !entry.kind.startsWith('pi.') && { data: cut(JSON.stringify(entry.data), 500) }),
  }
}

export async function closedChapter(home: string, active: string, options: unknown) {
  if (
    !options ||
    typeof options !== 'object' ||
    !('chapter' in options) ||
    options.chapter === undefined
  )
    return undefined
  if ('project' in options && options.project !== undefined)
    throw new Error('chapter and project cannot be used together')
  const chapter = options.chapter
  if (typeof chapter !== 'string') throw new Error('chapter must be a name')
  const { chapters } = await readChapters(home)
  if (!chapters.some(({ name }) => name === chapter))
    throw new Error(
      `Unknown chapter ${chapter}. Chapters: ${chapters.map(({ name }) => name).join(', ')}`,
    )
  return chapter === active ? undefined : chapterFiles(home, chapter).database
}

let previousChapterRead: Promise<void> = Promise.resolve()

export function readChapterOffThread(
  database: string,
  op: HistoryRead,
  args: unknown[],
  signal?: AbortSignal,
) {
  if (signal?.aborted) return Promise.reject(signal.reason)
  const result = Promise.withResolvers<unknown>()
  let terminate: (() => void) | undefined
  const onAbort = () => {
    result.reject(signal!.reason)
    terminate?.()
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  const turn = previousChapterRead.then(async () => {
    try {
      if (signal?.aborted) return
      let worker: Worker
      try {
        worker = new Worker(new URL('./chapter-worker.ts', import.meta.url), {
          workerData: { database, op, args },
        })
      } catch (error) {
        result.reject(error)
        return
      }
      let stopping = false
      const done = Promise.withResolvers<void>()
      const finish = () => {
        if (stopping) return
        terminate = undefined
        done.resolve()
      }
      terminate = () => {
        if (stopping) return
        stopping = true
        done.resolve(settled(worker.terminate()))
      }
      worker.once('message', (value) => {
        result.resolve(value)
        finish()
      })
      worker.once('error', (error) => {
        result.reject(error)
        finish()
      })
      worker.once('exit', (code) => {
        result.reject(new Error(`Chapter read worker exited with code ${code} without an answer`))
        finish()
      })
      await done.promise
    } finally {
      signal?.removeEventListener('abort', onAbort)
      terminate = undefined
    }
  })
  previousChapterRead = settled(turn)
  return result.promise
}

export function readChapter(database: string, op: HistoryRead, args: unknown[]) {
  using chapter = openChapter(database)
  if (op === 'conversations') {
    const concluded = chapter.document('ultimate.ui', 1)?.['ext.conversations.concluded']
    const records = chapter.conversations()
    const done = concludedWithOwners(records, concluded)
    const busy = chapter.busyConversations()
    return conversationWindow(records, args[0] as ConversationsOptions).map((record) => {
      const metadata = chapter.document('ultimate.metadata', record.id) ?? {}
      const cwd = chapter.document('pi.agent', record.id)?.cwd
      const title = metadata.title ?? metadata.inputTitle
      return {
        ...record,
        ...(typeof title === 'string' && { title: shortTitle(title) }),
        ...(metadata.label !== undefined && { label: metadata.label }),
        ...(cwd !== undefined && { cwd }),
        busy: busy.has(record.id),
        ...(metadata.inputAt !== undefined && { inputAt: metadata.inputAt }),
        ...(done.has(record.id) && { concluded: true }),
      }
    })
  }
  const matches: unknown[] = []
  if (op === 'entries') {
    const options = (args[1] ?? {}) as EntriesOptions
    const count = limit(options.limit)
    for (const entry of chapter.entries(id(args[0]), options.before)) {
      if (!options.kinds || options.kinds.includes(entry.kind))
        matches.push(options.full ? entry : compactEntry(entry))
      if (matches.length === count) break
    }
  } else {
    const text = args[0]
    if (typeof text !== 'string' || !text) throw new Error('search text must be nonempty')
    const options = (args[1] ?? {}) as SearchOptions
    const count = limit(options.limit)
    const records =
      options.conversationId === undefined
        ? chapter.conversations()
        : [{ id: id(options.conversationId) }]
    for (const record of records) {
      for (const entry of chapter.entries(
        record.id,
        undefined,
        text.isWellFormed() ? text : undefined,
      )) {
        const hit = searchHit(entry, text, options)
        if (hit) matches.push(hit)
        if (matches.length === count) return matches
      }
    }
  }
  return matches
}
