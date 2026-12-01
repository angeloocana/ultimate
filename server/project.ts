import { basename, join } from 'node:path'
import { readFile, readdir } from 'node:fs/promises'
import type { ConversationSummary } from '../shared/protocol.ts'
import { alive, readOwner } from '../lib/lock.ts'
import { writeTextAtomically } from '../lib/json-file.ts'
import { debounce } from '../lib/timers.shared.ts'
import { parseJson } from '../lib/object.shared.ts'
import { rebuiltOnOpen, meansNone, settled } from '../lib/errors.shared.ts'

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
const readJsonOrNone = async <T>(path: string) =>
  (await readFile(path, 'utf8').then(parseJson, meansNone)) as T | undefined
export async function projects(userHome: string, currentHome: string): Promise<ProjectInfo[]> {
  const directory = join(userHome, '.ultimate/projects')
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
  const homes = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(directory, entry.name))
  if (!homes.includes(currentHome)) homes.push(currentHome)
  return Promise.all(
    homes.toSorted().map(async (home) => {
      const project = await readJsonOrNone<{ root: string; name: string; openedAt: number }>(
        join(home, 'project.json'),
      )
      const lock = await readOwner(join(home, 'ultimate.lock')).catch(meansNone)
      return {
        ...project,
        name: project?.name ?? basename(home),
        home,
        current: home === currentHome,
        ...(lock?.port && alive(lock.pid)
          ? { running: { pid: lock.pid, url: `http://127.0.0.1:${lock.port}` } }
          : {}),
        conversations:
          (await readJsonOrNone<ProjectConversation[]>(join(home, 'conversations.json'))) ?? [],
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
