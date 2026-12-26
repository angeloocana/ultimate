import { createMemo, type Accessor } from 'solid-js'
import type { ConversationId } from '@earendil-works/pi-durable'
import {
  ROOT,
  api,
  attention,
  defineWebExtension,
  getState,
  formatTime,
  ParkedRuns,
  provide,
  RunWaitLabel,
  useDocOf,
  useTasks,
} from '@/sdk/solid'
import { AutoPlayedNote, Cooldown, Held, Limit, Note } from './entries.solid.tsx'
import { cooldownWaiters, parkedConversations } from './parked.web.ts'
import { CooldownDoc, PauseAction, PauseDoc, PlayAction } from './refs.ts'
import { Hint, Item, Play } from './status.solid.tsx'

const paused = () => getState().docsOf[ROOT]?.[PauseDoc.kind]?.paused === true

function parked() {
  const pause = useDocOf(() => ROOT, PauseDoc)
  const graph = useTasks()
  return createMemo(() => parkedConversations(graph(), pause()?.paused === true))
}

function waiting(id: Accessor<ConversationId | undefined>) {
  const graph = useTasks()
  const cooldowns = useDocOf(() => ROOT, CooldownDoc)
  return createMemo(() => {
    const current = id()
    const scopes = cooldowns()?.cooldowns
    if (current === undefined || !scopes) return undefined
    for (const [scope, conversations] of cooldownWaiters(graph())) {
      const retryAt = scopes[scope]?.retryAt
      if (scopes[scope] && conversations.has(current))
        return retryAt === undefined
          ? 'waiting on rate limit'
          : `waiting on rate limit · retry ${formatTime(retryAt)}`
    }
    return undefined
  })
}

export default defineWebExtension({
  provides: [provide(ParkedRuns, parked), provide(RunWaitLabel, waiting)],
  slots: {
    'statusline.right': [
      { component: Item, order: -3, phone: true },
      { component: Play, order: -3, phone: true },
    ],
    'composer.status': [{ component: Hint, order: -1 }],
  },
  entries: {
    'pause.note': Note,
    'pause.limit': Limit,
    'pause.autoplay': AutoPlayedNote,
    'pause.held': Held,
    'pause.cooldown': attention(Cooldown),
    'pause.cooldown-child': Held,
  },
  commands: [
    {
      id: 'pause.pause',
      title: 'Pause: stop starting new work',
      group: 'Ultimate',
      when: () => !paused(),
      run: () => api.action(PauseAction),
    },
    {
      id: 'pause.play',
      title: 'Play: continue paused work',
      group: 'Ultimate',
      when: paused,
      run: () => api.action(PlayAction),
    },
  ],
})
