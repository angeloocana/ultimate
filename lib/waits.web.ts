import { openQuestion } from './message-state.shared.ts'

export type Wait = { on: 'work' } | { on: 'user' } | { on: 'timer'; name: string; at: number }

export type WaitFacts = {
  working?: boolean
  messages: readonly {
    from: number | 'user' | 'remote'
    to: number | 'user' | 'remote'
    reply: boolean
    state: string
  }[]
  automations?: readonly { name: string; nextAt?: number; subscribers: readonly number[] }[]
}

export function waitsOn(id: number, facts: WaitFacts): Wait | undefined {
  if (facts.working) return { on: 'work' }
  if (facts.messages.some((m) => m.from === id && openQuestion(m))) return { on: 'user' }
  const timer = nextTimer(id, facts.automations)
  if (timer) return { on: 'timer', name: timer.name, at: timer.nextAt }
  return undefined
}

type Timer = NonNullable<WaitFacts['automations']>[number]

export function nextTimer<T extends Timer>(id: number, automations: readonly T[] | undefined) {
  return (automations ?? [])
    .flatMap((a) =>
      a.nextAt !== undefined && a.subscribers.includes(id) ? [{ ...a, nextAt: a.nextAt }] : [],
    )
    .toSorted((a, b) => a.nextAt - b.nextAt)[0]
}
