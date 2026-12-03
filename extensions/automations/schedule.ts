import { isCalendarDay } from '../../lib/calendar-day.shared.ts'
import { formatDuration, plural } from '../../lib/format.shared.ts'
import type { Schedule } from './types.shared.ts'

function duration(text: string) {
  const match = /^(\d+(?:\.\d+)?)\s*(s|m|h|d)$/.exec(text)
  if (!match) throw new Error('Use a duration such as 30m, 2h, or 1d')
  return Number(match[1]) * { s: 1000, m: 60000, h: 3600000, d: 86400000 }[match[2]]!
}

function field(text: string, min: number, max: number) {
  const values = new Set<number>()
  for (const item of text.split(',')) {
    const match = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(item)
    if (!match) throw new Error(`Invalid cron field: ${text}`)
    const step = Number(match[2] ?? 1)
    const [start, end] =
      match[1] === '*'
        ? [min, max]
        : match[1].includes('-')
          ? match[1].split('-').map(Number)
          : [Number(match[1]), match[2] ? max : Number(match[1])]
    if (step < 1 || start < min || end > max || start > end)
      throw new Error(`Invalid cron field: ${text}`)
    for (let value = start; value <= end; value += step) values.add(value)
  }
  return values
}

const wildcardDay = (part: string) => /^\*(?:\/0*1)?$/.test(part)

function cron(expr: string) {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) throw new Error('Cron requires five fields')
  const [minutes, hours, days, months, weekdays] = parts.map((part, i) =>
    field(part, [0, 0, 1, 1, 0][i], [59, 23, 31, 12, 7][i]),
  )
  if (weekdays.has(7)) weekdays.add(0)
  const eitherDay = !wildcardDay(parts[2]) && !wildcardDay(parts[4])
  return {
    minutes: [...minutes].toSorted((a, b) => a - b),
    hours: [...hours].toSorted((a, b) => a - b),
    matchesDate: (date: Temporal.PlainDate) => {
      const day = days.has(date.day)
      const weekday = weekdays.has(date.dayOfWeek % 7)
      return months.has(date.month) && (eitherDay ? day || weekday : day && weekday)
    },
  }
}

export function parseSchedule(input: string | Schedule, now = Date.now()): Schedule {
  let schedule: Schedule
  if (typeof input !== 'string') schedule = { ...input }
  else if (input.startsWith('in ')) {
    const ms = duration(input.slice(3).trim())
    if (ms < 1000) throw new Error('Delay must be at least 1s')
    const time = new Date(now + ms).toJSON()
    if (time === null) throw new Error('Use a shorter delay')
    schedule = { kind: 'at', time }
  } else if (input.startsWith('every '))
    schedule = { kind: 'every', ms: duration(input.slice(6).trim()) }
  else if (input.startsWith('cron ')) {
    const match = /^cron\s+"([^"]+)"(?:\s+(\S+))?$/.exec(input)
    if (!match) throw new Error('Use cron "0 9 * * 1-5" Europe/Vienna')
    schedule = {
      kind: 'cron',
      expr: match[1],
      tz: match[2] ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    }
  } else schedule = { kind: 'at', time: input.replace(/^at\s+/, '') }
  if (schedule.kind === 'every') {
    if (!Number.isFinite(schedule.ms) || schedule.ms < 1000)
      throw new Error('Intervals must be at least 1s')
    nextAt(schedule, now)
  } else if (schedule.kind === 'at') {
    const text = schedule.time
    const time =
      typeof text === 'string' && text[10] === 'T' && isCalendarDay(text.slice(0, 10))
        ? Date.parse(text)
        : NaN
    if (!Number.isFinite(time)) throw new Error(`Use an ISO time (got ${text})`)
    schedule.time = new Date(time).toISOString()
  } else {
    schedule.tz ||= Intl.DateTimeFormat().resolvedOptions().timeZone
    cron(schedule.expr)
    Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(schedule.tz)
  }
  return schedule
}

const LEAP_DAY_SEARCH_YEARS = 8
export function nextAt(schedule: Schedule, after: number): number {
  if (schedule.kind === 'at') return Date.parse(schedule.time)
  if (schedule.kind === 'every') {
    const next = after + schedule.ms
    if (!Number.isFinite(new Date(next).getTime()))
      throw new Error(
        `Schedule "${describeSchedule(schedule)}" exceeds the date range; use a shorter interval`,
      )
    return next
  }
  const { minutes, hours, matchesDate } = cron(schedule.expr)
  const start = Temporal.Instant.fromEpochMilliseconds(after).toZonedDateTimeISO(schedule.tz)
  const firstDay = start.toPlainDate()
  const startMinute = start.hour * 60 + start.minute
  const end = firstDay.add({ days: LEAP_DAY_SEARCH_YEARS * 366 })
  for (let day = firstDay; Temporal.PlainDate.compare(day, end) <= 0; day = day.add({ days: 1 })) {
    if (!matchesDate(day)) continue
    for (const hour of hours) {
      for (const minute of minutes) {
        if (day === firstDay && hour * 60 + minute <= startMinute) continue
        const wall = day.toPlainDateTime({ hour, minute })
        const firstOccurrence = wall.toZonedDateTime(schedule.tz, { disambiguation: 'earlier' })
        if (
          firstOccurrence.epochMilliseconds > after &&
          firstOccurrence.toPlainDateTime().equals(wall)
        )
          return firstOccurrence.epochMilliseconds
      }
    }
  }
  throw new Error('Cron has no fire within 8 years')
}

export function describeSchedule(schedule: Schedule): string {
  if (schedule.kind === 'at') return `Once at ${schedule.time}`
  if (schedule.kind === 'cron') {
    const [minute, hour, day, month, weekday] = schedule.expr.trim().split(/\s+/)
    const clock =
      /^\d+$/.test(minute) && /^\d+$/.test(hour)
        ? `At ${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`
        : minute === '*' && hour === '*'
          ? 'Every minute'
          : `At minutes ${minute} of hours ${hour}`
    const days =
      weekday === '1-5'
        ? ' on weekdays'
        : wildcardDay(weekday)
          ? ''
          : ` on weekdays ${weekday} (Sunday=0)`
    const dates = wildcardDay(day) ? '' : ` on month days ${day}`
    const months = month === '*' ? '' : ` in months ${month}`
    return `${clock}${dates}${dates && days ? ' or' : ''}${days}${months} (${schedule.tz})`
  }
  for (const [unit, ms] of [
    ['day', 86400000],
    ['hour', 3600000],
    ['minute', 60000],
    ['second', 1000],
  ] as const)
    if (schedule.ms % ms === 0) {
      const n = schedule.ms / ms
      return `Every ${plural(n, unit)}`
    }
  return `Every ${schedule.ms / 1000} seconds`
}

export const describeNext = (at: number, now: number) =>
  `next: ${new Date(at).toISOString().slice(0, 19)}Z, in ${formatDuration(at - now)}`
