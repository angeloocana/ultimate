const units = [
  [86400, 'd'],
  [3600, 'h'],
  [60, 'm'],
  [1, 's'],
] as const

export function formatDuration(ms: number): string {
  if (!(ms >= 1000)) return `${Math.max(0, Math.floor(ms))}ms`
  if (ms < 10_000) return `${(Math.floor(ms / 100) / 10).toFixed(1)}s`
  const seconds = Math.floor(ms / 1000)
  const index = units.findIndex(([size]) => seconds >= size)
  const [size, unit] = units[index]
  const major = `${Math.floor(seconds / size)}${unit}`
  const next = units[index + 1]
  const minor = next ? Math.floor((seconds % size) / next[0]) : 0
  return minor ? `${major} ${minor}${next[1]}` : major
}

export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function formatAgo(at: number, now = Date.now(), { ago = false } = {}): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60000)
  const unit = (value: number, suffix: string) => `${value}${suffix}${ago ? ' ago' : ''}`
  if (minutes < 1) return ago ? 'just now' : 'now'
  if (minutes < 60) return unit(minutes, 'm')
  if (minutes < 60 * 24) return unit(Math.floor(minutes / 60), 'h')
  if (minutes < 60 * 24 * 7) return unit(Math.floor(minutes / 60 / 24), 'd')
  const date = new Date(at)
  return date.toLocaleDateString(
    undefined,
    date.getFullYear() === new Date(now).getFullYear()
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', year: '2-digit' },
  )
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

const utf8Encoder = new TextEncoder()

export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength
}

export function sliceWhole(text: string, max: number): string {
  const cut = text.slice(0, max)
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
}

export function sliceWholeEnd(text: string, max: number): string {
  const cut = text.slice(Math.max(0, text.length - max))
  return /^[\uDC00-\uDFFF]/.test(cut) ? cut.slice(1) : cut
}

export function sliceUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return ''
  const whole = text.toWellFormed()
  const { read } = utf8Encoder.encodeInto(
    whole,
    new Uint8Array(Math.min(maxBytes, whole.length * 3)),
  )
  return whole.slice(0, read)
}

export function shortenPath(path: string, options: { cwd?: string; home?: string } = {}): string {
  const { cwd, home } = options
  if (cwd && path.startsWith(cwd.replace(/\/$/, '') + '/'))
    return path.slice(cwd.replace(/\/$/, '').length + 1)
  if (home && (path === home || path.startsWith(home + '/'))) return '~' + path.slice(home.length)
  return path
}
