import { parseJson } from './object.shared.ts'

export type AttachedFile = {
  name: string
  size: string
  mimeType: string
  path: string
  line?: string
}

const plainTextAttachmentReference =
  /^Attached file: (?:`(?<name>[^`\n]+)`|(?<nameFence>`{2,}) (?<escapedName>[^\n]+?) \k<nameFence>|(?<quotedName>"(?:[^"\\\n]|\\.)*")) \((?<size>[^,\n]+), (?<mimeType>[^)\n]+)\) at (?:`(?<path>[^`\n]+)`|(?<pathFence>`{2,}) (?<escapedPath>[^\n]+?) \k<pathFence>)$/
const videoReference =
  /^Attached video: `([^`\n]+)` \(([^)\n]+)\), id `v_[a-f0-9]+`; ask about it with video_ask$/

function quoteField(value: string) {
  const runs = value.match(/`+/g)
  if (!runs) return `\`${value}\``
  const fence = '`'.repeat(1 + Math.max(...runs.map((run) => run.length)))
  return `${fence} ${value} ${fence}`
}

export const attachmentLine = (file: AttachedFile) =>
  file.line ??
  `Attached file: ${/[\r\n]/.test(file.name) ? JSON.stringify(file.name) : quoteField(file.name)} (${file.size}, ${file.mimeType || 'application/octet-stream'}) at ${quoteField(file.path)}`

function parsed(entry: string): AttachedFile | undefined {
  const file = plainTextAttachmentReference.exec(entry)?.groups
  if (file) {
    const name = file.name ?? file.escapedName ?? parseJson(file.quotedName)
    if (typeof name === 'string')
      return { name, size: file.size, mimeType: file.mimeType, path: file.path ?? file.escapedPath }
  }
  const video = videoReference.exec(entry)
  if (video) return { name: video[1], size: video[2], mimeType: 'video/', path: '', line: entry }
  return undefined
}

export function splitAttachments(text: string): { text: string; files: AttachedFile[] } {
  const files: AttachedFile[] = []
  const rest = text.split('\n').filter((entry) => {
    const file = parsed(entry)
    if (file) files.push(file)
    return !file
  })
  return files.length ? { text: rest.join('\n').trim(), files } : { text, files }
}

export function splitTrailingAttachments(value: string): { text: string; files: AttachedFile[] } {
  const lines = value.split('\n')
  let at = lines.length
  while (at > 0 && parsed(lines[at - 1])) at--
  if (at === lines.length || (at > 0 && lines[at - 1] !== '')) return { text: value, files: [] }
  const split = {
    text: at === 0 ? '' : lines.slice(0, at - 1).join('\n'),
    files: lines.slice(at).map((line) => parsed(line)!),
  }
  return withAttachments(split.text, split.files) === value ? split : { text: value, files: [] }
}

export const withAttachments = (text: string, files: readonly AttachedFile[]) =>
  [text, files.map(attachmentLine).join('\n')].filter(Boolean).join('\n\n')

export function textForTitle(raw: string): string {
  const { text, files } = splitAttachments(raw)
  if (text.trim()) return text
  if (!files.length) return ''
  return files.length === 1 ? files[0].name : `${files[0].name} (+${files.length - 1})`
}
