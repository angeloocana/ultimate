import { sliceUtf8 } from '../../lib/format.shared.ts'

const MAX_OUTPUT_BYTES = 50 * 1024
const MAX_OUTPUT_LINES = 2_000
const TRUNCATION_NOTICE = '\n[Output truncated to 50KB / 2000 lines.]'

export function truncateToolOutput(text: string): string {
  text = text.toWellFormed()
  const lines = text.split('\n')
  if (lines.length <= MAX_OUTPUT_LINES && Buffer.byteLength(text, 'utf8') <= MAX_OUTPUT_BYTES) {
    return text
  }

  const byteBudget = MAX_OUTPUT_BYTES - Buffer.byteLength(TRUNCATION_NOTICE, 'utf8')
  const kept: string[] = []
  let bytes = 0

  for (const line of lines.slice(0, MAX_OUTPUT_LINES - 1)) {
    const separatorBytes = kept.length === 0 ? 0 : 1
    const available = byteBudget - bytes - separatorBytes
    if (available <= 0) break

    const length = Buffer.byteLength(line, 'utf8')
    if (length <= available) {
      kept.push(line)
      bytes += separatorBytes + length
      continue
    }

    const clipped = sliceUtf8(line, available)
    if (clipped) kept.push(clipped)
    break
  }

  return `${kept.join('\n')}${TRUNCATION_NOTICE}`
}
