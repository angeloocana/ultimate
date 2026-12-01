import { expect, it } from 'vitest'
import { highest, STALE, stale } from '../../chip.solid.tsx'

const now = 10 * STALE

it('turns red for any limited open window, not only the most used one, and skips reset windows', () => {
  expect(
    highest(
      {
        'claude-code': {
          at: now,
          windows: [
            { name: 'seven_day', used: 60 },
            { name: 'seven_day_opus', used: 20, limited: true },
          ],
        },
        'openai-codex': {
          at: now,
          windows: [{ name: 'five_hour', used: 99, limited: true, resetsAt: now - 1 }],
        },
      },
      now,
    ),
  ).toEqual({ used: 60, limited: true })
})

it('keeps dimming a stale reading when a fresh failed reading has no windows', () => {
  const old = { at: now - STALE - 1, windows: [{ name: 'seven_day', used: 40 }] }
  expect(
    stale({ 'claude-code': old, 'openai-codex': { at: now, windows: [], error: 'HTTP 500' } }, now),
  ).toBe(true)
  expect(stale({ 'claude-code': { ...old, at: now } }, now)).toBe(false)
})
