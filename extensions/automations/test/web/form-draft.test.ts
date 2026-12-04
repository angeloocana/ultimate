import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { draftOf, scheduleOf } from '../../form-draft.web.ts'
import { parseSchedule } from '../../schedule.ts'

beforeEach(() => vi.stubEnv('TZ', 'America/Toronto'))
afterEach(() => vi.unstubAllEnvs())

it('sends an impossible local date as entered so the server rejects it', () => {
  const at = '2026-02-30 09:00'
  const schedule = scheduleOf({ ...draftOf(), mode: 'at', at })!
  expect(schedule).toBe(`at ${at}`)
  expect(() => parseSchedule(schedule)).toThrow(`Use an ISO time (got ${at})`)
})

it('keeps the second 01:30 and its milliseconds when editing an unrelated field', () => {
  const saved = { kind: 'at', time: '2026-11-01T06:30:00.500Z' } as const
  const draft = draftOf({
    id: 'A1',
    name: 'Reminder',
    enabled: true,
    createdAt: 0,
    updatedAt: 0,
    schedule: saved,
    subscribers: [],
    runs: [],
    fires: 0,
  })
  expect(draft.at).toBe('2026-11-01 01:30')
  expect(parseSchedule(scheduleOf({ ...draft, name: 'Renamed' })!)).toEqual(saved)
  expect(parseSchedule(scheduleOf({ ...draft, at: '2026-11-01 02:30' })!)).toEqual({
    kind: 'at',
    time: '2026-11-01T07:30:00.000Z',
  })
})
