import type { TaskGraphNode } from '@earendil-works/pi-durable'
import { expect, it, vi } from 'vitest'
import { parseConversationId, parseTaskId } from '../../../../lib/ids.shared.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { pause, refetchState, setCooldowns, setTasks, tick } from './status-harness.ts'
import { ScopedConversation, type EntryRecord } from '@/sdk/solid'
import { AutoPlayedNote, Cooldown, Held, Limit } from '../../entries.solid.tsx'
import { cooldownSignal } from '../../cooldown.shared.ts'
import type { CooldownNotice } from '../../refs.ts'
import { Hint, Item, Play } from '../../status.solid.tsx'

const origin = parseConversationId(42)
const other = parseConversationId(43)
const since = new Date(2026, 0, 5, 11)
const deadline = new Date(2026, 0, 6, 12, 1)
const notice: CooldownNotice = {
  scope: 'provider:claude-code/opus',
  episode: 'first',
  provider: 'claude-code',
  model: 'claude-opus',
  error: 'Rate limited. Please try again later.',
  at: since.getTime(),
  conversationId: origin,
}
const entry = (id: number, kind: string, data: unknown) =>
  ({ id, kind, conversationId: 1, data }) as EntryRecord
const task = (id: number, overrides: Partial<TaskGraphNode> = {}): TaskGraphNode => ({
  id: parseTaskId(id),
  kind: 'pi.generation',
  conversationId: origin,
  background: false,
  abortRequested: false,
  state: {
    status: 'sleeping',
    phase: 'request',
    signals: [{ signal: cooldownSignal, key: `${notice.scope}\n${id}` }],
  },
  conversations: [],
  ...overrides,
})
it('shows the scoped wait and reset time, with only the origin link on the cooldown card', async () => {
  vi.setSystemTime(since)
  await refetchState()
  const page = renderSolid(() => (
    <>
      <Item />
      <Play />
      <Cooldown entry={entry(12, 'pause.cooldown', notice)} />
    </>
  ))
  await tick()
  setCooldowns({ ...notice, retryAt: deadline.getTime(), window: 'seven_day_opus' })
  setTasks(task(1), task(2), task(3, { conversationId: other, background: true }))
  await tick()
  const card = page.querySelector('[data-pause-cooldown]')!
  expect(card.hasAttribute('data-attention')).toBe(true)
  expect(card.textContent).toContain('Claude rate limit')
  expect(card.textContent).toContain('claude-opus')
  expect(card.textContent).toContain('1 conversation waiting')
  expect(card.textContent).toContain('Retry after')
  expect(card.textContent).toContain('Opus weekly reset')
  expect(card.querySelector('time')?.dateTime).toBe(deadline.toISOString())
  expect(card.querySelectorAll('[data-conversation-ref="42"]')).toHaveLength(1)
  const links = card.querySelectorAll('a, button, [role="button"]')
  expect(links).toHaveLength(1)
  expect(links[0].getAttribute('href')).toBe('?conversation=42')
  expect(links[0].getAttribute('aria-label')).toBe('Open origin #42 (rate limit #12)')
  expect(page.querySelector('[data-pause="running"]')?.textContent).toBe('Pause')
  expect(page.querySelector('[data-pause-play]')).toBeNull()
})

it('keeps the schedule legible during the automatic probe, then shows the drain until it ends', async () => {
  vi.setSystemTime(since)
  const page = renderSolid(() => <Cooldown entry={entry(12, 'pause.cooldown', notice)} />)
  await tick()
  setCooldowns(notice)
  await tick()
  const card = page.querySelector('[data-pause-cooldown]')!
  expect(card.textContent).toContain('No conversations waiting')
  expect(card.textContent).toContain('Automatic retries are off')
  expect(card.textContent).toContain('Switch models or stop a waiting run.')

  vi.setSystemTime(deadline)
  setTasks(task(1), task(2, { conversationId: other }))
  setCooldowns({ ...notice, retryAt: deadline.getTime(), probeUntil: Date.now() + 1000 })
  await tick()
  expect(card.textContent).toContain('2 conversations waiting')
  expect(card.textContent).toContain('Trying one request')
  expect(card.textContent).toContain('Retry window open since')
  expect(card.querySelector('time')?.dateTime).toBe(deadline.toISOString())

  await tick(1000)
  expect(card.textContent).not.toContain('Trying one request')
  setCooldowns({ ...notice, recovering: true })
  await tick()
  expect(card.querySelector('time')).toBeNull()
  expect(card.textContent).toContain('Capacity confirmed. Resuming waiting runs…')
  expect(card.textContent).not.toContain('Automatic retries are off')

  setCooldowns({ ...notice, episode: 'later' })
  await tick()
  expect(card.hasAttribute('data-attention')).toBe(false)
  expect(card.textContent).toContain('Claude rate limit')
  expect(card.textContent).not.toContain('continued')
  expect(card.textContent).not.toContain('waiting')
})

it('shows a cooldown only in affected composers and defers to manual Pause', async () => {
  const page = renderSolid(() => (
    <>
      <Play />
      <div data-origin-composer>
        <ScopedConversation id={origin}>
          <Hint />
        </ScopedConversation>
      </div>
      <div data-other-composer>
        <ScopedConversation id={other}>
          <Hint />
        </ScopedConversation>
      </div>
      <Cooldown entry={entry(12, 'pause.cooldown', notice)} />
    </>
  ))
  await tick()
  setCooldowns(notice)
  setTasks(
    task(1),
    task(2, {
      conversationId: other,
      state: {
        status: 'sleeping',
        phase: 'request',
        signals: [{ signal: cooldownSignal, key: 'provider:claude-code/sonnet\n2' }],
      },
    }),
  )
  await tick()
  expect(
    page.querySelector('[data-origin-composer] [data-pause-cooldown-hint]')?.getAttribute('title'),
  ).toBe('Waiting on rate limit')
  expect(page.querySelector('[data-other-composer]')?.textContent).toBe('')
  expect(page.querySelector('[data-pause-play]')).toBeNull()

  pause()
  await tick()
  expect(page.querySelector('[data-pause-cooldown-hint]')).toBeNull()
  expect(page.querySelectorAll('[data-pause-hint]')).toHaveLength(2)
  expect(page.querySelector('[data-pause-play]')).not.toBeNull()
  expect(page.querySelector('[data-pause-cooldown]')?.textContent).toContain(
    'Manual Pause is active.',
  )
})

it('preserves the origin or child link on historical notices without promising that work continued', () => {
  const page = renderSolid(() => (
    <>
      <Limit entry={entry(1, 'pause.limit', notice)} />
      <Held entry={entry(2, 'pause.held', { ...notice, child: origin })} />
      <Held entry={entry(3, 'pause.cooldown-child', { ...notice, child: origin })} />
      <AutoPlayedNote
        entry={entry(4, 'pause.autoplay', { since: notice.at, at: deadline.getTime() })}
      />
    </>
  ))
  expect(page.querySelectorAll('[data-conversation-ref="42"]')).toHaveLength(3)
  expect(page.textContent).toContain(notice.error)
  expect(page.textContent).toContain('Automatic Play')
  expect(page.textContent).not.toMatch(/continued|Ultimate paused until Play/)
  expect(page.querySelector('[data-attention]')).toBeNull()
  expect(page.querySelectorAll('a[href="?conversation=42"]')).toHaveLength(3)
  expect(page.querySelector('button')).toBeNull()
})
