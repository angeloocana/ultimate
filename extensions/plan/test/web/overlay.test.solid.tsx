import type { JSX } from '@solidjs/web'
import { createRoot, createSignal, flush, untrack } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { writerNow } from '../../../../web/src/sdk/writer.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { Plan } from '../../refs.ts'
import { PLAN_OPEN } from '../../status.web.ts'
import type { PlanOpen } from '../../status.web.ts'
import facet from '../../web.solid.tsx'

const coordinator = parseConversationId(21)
const state = createRoot(() => {
  const [request, setRequest] = createSignal<PlanOpen>(null)
  const [plan, setPlan] = createSignal<Plan>()
  const [expanded, setExpanded] = createSignal(false)
  const writes: [string, unknown, string][] = []
  const recorded =
    <T,>(key: string, set: (value: T) => void) =>
    (value: T) => {
      writes.push([key, value, writerNow()])
      set(value)
    }
  return {
    request,
    setRequest: recorded(PLAN_OPEN, setRequest),
    plan,
    setPlan,
    expanded,
    setExpanded: recorded('plan.panel', setExpanded),
    writes,
  }
})

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  return {
    store: createStore(),
    uiState: createUiState(undefined),
    registry: createRegistry(),
    api: {},
  }
})
vi.mock('@/sdk/solid', async (original) => ({
  ...(await original<typeof import('@/sdk/solid')>()),
  useConversationId: () => () => coordinator,
  useDoc: () => state.plan,
  useDocOf: () => () => undefined,
  useUiState: (key: string) =>
    key === PLAN_OPEN ? [state.request, state.setRequest] : [state.expanded, state.setExpanded],
}))

it('opens a linked task when its plan arrives and keeps the row open through edits', () => {
  const slot = facet.slots!['composer.top'] as { component: () => JSX.Element }
  const Row = slot.component
  state.setRequest({ conversation: coordinator, key: 'E1.1' })
  const container = renderSolid(() => <Row />)
  expect(container.querySelector('[data-plan-panel]')).toBeNull()
  const initial: Plan = {
    next: 2,
    epics: {
      E1: {
        key: 'E1',
        title: 'Search history',
        body: 'A plan',
        status: 'in_progress',
        tasks: {
          'E1.1': {
            key: 'E1.1',
            title: 'Port panel',
            description: 'Preserve deep links.',
            role: 'worker',
            status: 'todo',
            deps: [],
            notes: [],
          },
        },
      },
    },
  }
  state.setPlan(initial)
  flush()
  expect(untrack(state.request)).toBeNull()
  // The deep link opens the panel, not the person: both writes are the app's and record no ui.changed.
  expect(state.writes.slice(-2)).toEqual([
    ['plan.panel', true, 'app'],
    [PLAN_OPEN, null, 'app'],
  ])
  const row = container.querySelector('[data-plan-task="E1.1"]')
  expect(row?.textContent).toContain('Preserve deep links.')
  const next = structuredClone(initial)
  next.epics.E1.tasks['E1.1'].status = 'done'
  next.epics.E1.tasks['E1.1'].description = 'Deep links preserved.'
  state.setPlan(next)
  flush()
  expect(container.querySelector('[data-plan-task="E1.1"]')).toBe(row)
  expect(row?.textContent).toContain('Deep links preserved.')
})

it('records the ?task= deep link request as the app and drops the parameter from the URL', () => {
  const Link = facet.slots!.overlay as () => JSX.Element
  history.replaceState(null, '', `/?conversation=${coordinator}&task=E1.2`)
  state.writes.length = 0
  renderSolid(() => <Link />)
  flush()
  expect(state.writes).toEqual([[PLAN_OPEN, { conversation: coordinator, key: 'E1.2' }, 'app']])
  expect(location.search).toBe(`?conversation=${coordinator}`)
})
