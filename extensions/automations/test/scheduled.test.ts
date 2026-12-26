import { expect, it } from 'vitest'
import { parseConversationId } from '../../../lib/ids.shared.ts'
import { nextTimer } from '../../../lib/waits.web.ts'
import { scheduledRuns } from '../armed.web.ts'
import type { AutomationListItem } from '../refs.ts'

it('lists recurring and one-shot runs by who they wake, soonest first for a conversation', () => {
  const seven = parseConversationId(7)
  const base = { enabled: true, createdAt: 0, updatedAt: 0, fires: 0, trigger: '' }
  const list: AutomationListItem[] = [
    { ...base, id: 'A1', name: 'Nightly', nextAt: 300, subscribers: ['ultimate', seven] },
    { ...base, id: 'A2', name: 'Recheck', nextAt: 200, subscribers: [seven] },
    { ...base, id: 'A3', name: 'Paused', nextAt: 100, subscribers: [seven], enabled: false },
    { ...base, id: 'A4', name: 'On an event', subscribers: [seven] },
  ]
  const runs = scheduledRuns(list, { ultimate: 5 })
  expect(runs).toEqual([
    { id: 'A1', name: 'Nightly', nextAt: 300, subscribers: [5, 7] },
    { id: 'A2', name: 'Recheck', nextAt: 200, subscribers: [7] },
  ])
  expect(nextTimer(7, runs)?.id).toBe('A2')
  expect(nextTimer(9, runs)).toBeUndefined()
})
