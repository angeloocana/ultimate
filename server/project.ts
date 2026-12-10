import { basename, join } from 'node:path'
import { readdir } from 'node:fs/promises'
import type { ConversationSummary } from '../shared/protocol.ts'
import { alive, readOwner } from '../lib/lock.ts'
import { readJson, writeTextAtomically } from '../lib/json-file.ts'
import { debounce } from '../lib/timers.shared.ts'
import { isObject } from '../lib/object.shared.ts'
import {
  errorMessage,
  ignoring,
  isMissing,
  rebuiltOnOpen,
  meansNone,
  settled,
} from '../lib/errors.shared.ts'

type ProjectConversation = Pick<
  ConversationSummary,
  'id' | 'title' | 'label' | 'cwd' | 'inputAt' | 'answerAt'
>
export interface ProjectInfo {
  root?: string
  name: string
  home: string
  openedAt?: number
  current: boolean
  running?: { pid: number; url: string }
  conversations: ProjectConversation[]
}

export async function writeProject(home: string, root: string, name: string) {
  await writeTextAtomically(
    join(home, 'project.json'),
    JSON.stringify({ root, name, openedAt: Date.now() }) + '\n',
  )
}
async function readProjectFile<T>(
  path: string,
  valid: (value: unknown) => value is T,
  expected: string,
  report: (message: string) => void,
): Promise<T | undefined> {
  try {
    const value = await readJson<unknown>(path, undefined)
    if (value === undefined) return undefined
    if (!valid(value)) throw new Error(`expected ${expected}`)
    return value
  } catch (error) {
    report(`${path}: ${errorMessage(error)}`)
    return undefined
  }
}

export async function projects(
  userHome: string,
  currentHome: string,
  report: (message: string) => void = () => {},
): Promise<ProjectInfo[]> {
  const directory = join(userHome, '.ultimate/projects')
  const entries =
    (await readdir(directory, { withFileTypes: true }).catch(ignoring(isMissing))) ?? []
  const homes = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(directory, entry.name))
  if (!homes.includes(currentHome)) homes.push(currentHome)
  return Promise.all(
    homes.toSorted().map(async (home) => {
      const project = await readProjectFile(
        join(home, 'project.json'),
        (value): value is { root?: string; name?: string; openedAt?: number } => isObject(value),
        'a JSON object',
        report,
      )
      const lock = await readOwner(join(home, 'ultimate.lock')).catch(meansNone)
      const conversations = await readProjectFile(
        join(home, 'conversations.json'),
        (value): value is ProjectConversation[] => Array.isArray(value),
        'a JSON array',
        report,
      )
      return {
        ...project,
        name: project?.name ?? basename(home),
        home,
        current: home === currentHome,
        ...(lock?.port && alive(lock.pid)
          ? { running: { pid: lock.pid, url: `http://127.0.0.1:${lock.port}` } }
          : {}),
        conversations: conversations ?? [],
      }
    }),
  )
}

export function conversationIndex(home: string) {
  let latest = '[]'
  let written: string | undefined
  let serializedSnapshots = Promise.resolve()
  const publicIndexDebounceMs = 1000
  const schedule = debounce(publicIndexDebounceMs, () => {
    rebuiltOnOpen(
      'the next summary change rebuilds conversations.json',
      flush().catch((error: unknown) => console.error('Conversation index:', error)),
    )
  })
  const flush = () => {
    schedule.cancel()
    const next = serializedSnapshots.then(async () => {
      if (latest === written) return
      const value = latest
      await writeTextAtomically(join(home, 'conversations.json'), value + '\n')
      written = value
    })
    serializedSnapshots = settled(next)
    return next
  }
  return {
    update(summaries: ConversationSummary[]) {
      latest = JSON.stringify(
        summaries
          .filter(
            (item) => item.parentConversationId === undefined && item.ownerTaskId === undefined,
          )
          .map(({ id, title, label, cwd, inputAt, answerAt }) => ({
            id,
            title,
            label,
            cwd,
            inputAt,
            answerAt,
          })),
      )
      schedule()
    },
    flush,
  }
}
