import { createEffect, createSignal } from 'solid-js'
import { api, usePageVisible } from '@/sdk/solid'
import { meansNone } from '../../lib/errors.shared.ts'
import { deadline } from '../../lib/timers.shared.ts'
import { projectHref } from '../projects/ui.solid.tsx'
import { AskAction } from './refs.ts'
import type { PlanGrant, PlanProject, PlanTodo } from './refs.ts'

export type ProjectPlan = { project: PlanProject } & (
  | { todos: PlanTodo[] }
  | { unavailable: 'no-answer' | 'no-address' | 'not-opened' }
)

const READ_MS = 10_000
const DELIVERY_AFTER_LOAD_MS = 2_000

function isTodo(value: unknown): value is PlanTodo {
  const { id, text, at, priority, approved, hold } = (value ?? {}) as Record<string, unknown>
  const decision = approved as PlanTodo['approved'] | null
  return (
    Number.isSafeInteger(id) &&
    typeof text === 'string' &&
    Number.isFinite(at) &&
    ['high', 'normal', 'low'].includes(priority as string) &&
    (decision === undefined ||
      (Number.isSafeInteger(decision?.conversation) && Number.isSafeInteger(decision?.entry))) &&
    (hold === undefined || typeof hold === 'string')
  )
}

export function receivePlan(origin: string, { grant, proof }: PlanGrant, signal: AbortSignal) {
  return new Promise<PlanTodo[] | undefined>((resolve) => {
    const frame = document.createElement('iframe')
    frame.hidden = true
    frame.dataset.private = ''
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.src = `${origin}/?handoff=${encodeURIComponent(grant)}`
    const finish = (todos?: PlanTodo[]) => {
      cancel()
      window.removeEventListener('message', receive)
      signal.removeEventListener('abort', stop)
      frame.remove()
      resolve(todos)
    }
    const stop = () => finish()
    const receive = ({ source, data }: MessageEvent) => {
      if (source !== frame.contentWindow || data?.proof !== proof) return
      finish(Array.isArray(data.value) && data.value.every(isTodo) ? data.value : undefined)
    }
    let cancel = deadline(READ_MS, stop)
    frame.addEventListener('load', () => {
      cancel()
      cancel = deadline(DELIVERY_AFTER_LOAD_MS, stop)
    })
    window.addEventListener('message', receive)
    signal.addEventListener('abort', stop)
    document.body.append(frame)
  })
}

async function readPlans(signal: AbortSignal): Promise<ProjectPlan[]> {
  const asked = await api.action(AskAction, { audience: location.origin }, { signal })
  return Promise.all(
    asked.map(async ({ project, offer }): Promise<ProjectPlan> => {
      const href = projectHref({ ...project, current: false }, location)
      if (!href) return { project, unavailable: 'no-address' }
      if (!offer) return { project, unavailable: 'no-answer' }
      const todos = await receivePlan(new URL(href).origin, offer, signal)
      return todos ? { project, todos } : { project, unavailable: 'not-opened' }
    }),
  )
}

export function usePlans() {
  const visible = usePageVisible()
  const [state, setState] = createSignal<{
    plans?: readonly ProjectPlan[]
    failed: boolean
    loading: boolean
  }>({ failed: false, loading: true })
  let reading: AbortController | undefined
  async function refresh() {
    reading?.abort()
    const { signal } = (reading = new AbortController())
    setState((previous) => ({ ...previous, loading: true }))
    const plans = await readPlans(signal).catch(meansNone)
    if (!signal.aborted) setState({ plans: plans ?? [], failed: !plans, loading: false })
  }
  createEffect(visible, (shown) => {
    if (!shown) return undefined
    void refresh()
    return () => reading?.abort()
  })
  return {
    plans: () => state().plans,
    failed: () => state().failed,
    loading: () => state().loading,
    refresh,
  }
}
