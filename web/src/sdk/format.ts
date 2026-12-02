// Pi upstream: @earendil-works/pi-coding-agent@1.7.0 src/modes/interactive/components/footer.ts — copied formatTokens helper, not exported; here the unit is picked after rounding. Drop when Pi exports formatTokens.
/** Compact token counts, as Pi's footer prints them: 950, 1.2k, 18k, 1.4M. */
export function formatTokens(count: number): string {
  if (count < 1000) return count.toString()
  if (count < 9950) return `${(count / 1000).toFixed(1)}k`
  if (count < 999500) return `${Math.round(count / 1000)}k`
  if (count < 9950000) return `${(count / 1000000).toFixed(1)}M`
  return `${Math.round(count / 1000000)}M`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1023.95 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1023.95 * 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

/** How long ago a time was (`5m`, `3d`) and how long something took in its two largest units (`420ms`, `3.2s`, `1m 4s`, `3d 4h`); in lib/ so server code (model text, receipts) says it the same way. */
export { formatAgo, formatDuration } from '../../../lib/format.shared.ts'

/** Show `path` relative to `cwd` when inside it, else with `~` for `home` (`system.machine.home`). */
export function shortenPath(path: string, options: { cwd?: string; home?: string } = {}): string {
  const { cwd, home } = options
  if (cwd && path.startsWith(cwd.replace(/\/$/, '') + '/'))
    return path.slice(cwd.replace(/\/$/, '').length + 1)
  if (home && (path === home || path.startsWith(home + '/'))) return '~' + path.slice(home.length)
  return path
}

function elideMiddle(text: string, max: number): string {
  if (text.length <= max) return text
  if (max <= 1) return '…'.slice(0, Math.max(0, max))
  const keep = max - 1
  const start = Math.ceil(keep / 2)
  const end = keep - start
  return `${text.slice(0, start)}…${end > 0 ? text.slice(-end) : ''}`
}

/** Elide the middle of a path to at most `max` characters, keeping its first and last segments. */
export function elidePath(path: string, max = 40): string {
  if (path.length <= max) return path
  const parts = path.split('/')
  const headCount = parts[0] === '~' || parts[0] === '' ? 2 : 1
  if (parts.length <= headCount + 1) return elideMiddle(path, max)
  const ellipsis = '/…/'
  let head = parts.slice(0, headCount).join('/')
  let tail = parts.at(-1) ?? ''
  for (let index = parts.length - 2; index > headCount; index--) {
    const next = `${parts[index]}/${tail}`
    if (head.length + next.length + ellipsis.length > max) break
    tail = next
  }
  const headMax = max - tail.length - ellipsis.length
  if (headMax < 1) {
    const prefix = parts[0] === '' ? '/…/' : parts[0] === '~' ? '~/…/' : '…/'
    if (prefix.length + tail.length <= max) return `${prefix}${tail}`
    return elideMiddle(path, max)
  }
  head = (head.length > headMax ? head.slice(0, headMax) : head).replace(/\/+$/, '')
  return `${head}${ellipsis}${tail}`
}

export function prettyName(folder: string) {
  return folder
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ')
}

/** `1 page`, `3 pages`: a count with its noun, plural by `s`; in lib/ so a shared `.ts` helper says it the same way. */
export { plural } from '../../../lib/format.shared.ts'

/** What to show for a thrown value: an Error's message, anything else as a string. */
export { errorMessage } from '../../../lib/errors.shared.ts'

const clock = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const clockWithSeconds = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** The app's one clock format, 24-hour: `21:45`, or `21:45:08` with seconds. */
export function formatTime(at: number | string | Date, seconds = false): string {
  const date = new Date(at)
  return Number.isNaN(date.getTime())
    ? date.toString()
    : (seconds ? clockWithSeconds : clock).format(date)
}
