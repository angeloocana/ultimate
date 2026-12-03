import { expect, it } from 'vitest'
import { countdown } from '../looks.web.ts'
import { describeTrigger } from '../triggers.ts'
import type { Automation } from '../refs.ts'

// 1a359bc: a due run read "in 0ms", and a context trigger's idle threshold was rounded to "1d" for 24.5h.
it('says now for a due run, and a context trigger idle threshold exactly in hours', () => {
  expect([countdown(1_000, 1_000), countdown(1_999, 1_000), countdown(61_000, 1_000)]).toEqual([
    'now',
    'now',
    'in 1m',
  ])
  const condition = { metric: 'context', of: '@ultimate', above: 50, idleFor: 24.5 * 3_600_000 }
  expect(describeTrigger({ condition } as Automation)).toBe(
    "when @ultimate context ≥ 50% after 24.5h without the user's input",
  )
})
