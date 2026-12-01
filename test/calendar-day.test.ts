import { expect, it } from 'vitest'
import { dueStatus, isCalendarDay, localDay } from '../lib/calendar-day.shared.ts'

it('names the local day, also a minute before and after midnight', () => {
  expect(localDay(new Date(2026, 0, 31, 23, 59).getTime())).toBe('2026-01-31')
  expect(localDay(new Date(2026, 1, 1, 0, 1).getTime())).toBe('2026-02-01')
  const early = new Date(2026, 2, 5)
  early.setFullYear(12)
  expect(localDay(early.getTime())).toBe('0012-03-05')
})

it('marks due days before today overdue and today as today', () => {
  expect(dueStatus(undefined, '2026-03-05')).toBeUndefined()
  expect(dueStatus('2026-03-04', '2026-03-05')).toBe('overdue')
  expect(dueStatus('2026-03-05', '2026-03-05')).toBe('today')
  expect(dueStatus('2026-03-06', '2026-03-05')).toBeUndefined()
})

it('accepts only real calendar days', () => {
  for (const day of ['2026-02-28', '2024-02-29', '2026-12-31', '0001-01-01'])
    expect(isCalendarDay(day)).toBe(true)
  for (const day of ['2026-02-30', '2025-02-29', '2026-13-01', '2026-00-10', '0000-01-01'])
    expect(isCalendarDay(day)).toBe(false)
  for (const value of ['2026-3-05', '2026-03-05T00:00', ' 2026-03-05', 20260305, undefined])
    expect(isCalendarDay(value)).toBe(false)
})
