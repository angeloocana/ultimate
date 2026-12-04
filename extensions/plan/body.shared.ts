import { markdownLines } from '../../lib/markdown.shared.ts'

const labels = [
  'Request',
  'Selected approach',
  'Intent',
  'Scope',
  'Acceptance criteria',
  'Implementation',
  'Verification',
  'Risks',
]
const sectionHeading = new RegExp(
  `^\\*{0,2}(${labels.join('|')})( in| \\(in/out\\))?\\*{0,2}:\\*{0,2}[ \\t]*(.*)$|^#{1,4}[ \\t]+(${labels.join('|')}):?[ \\t]*$`,
  'i',
)
const canonical = (label: string) =>
  labels.find((known) => known.toLowerCase() === label.toLowerCase()) ?? label

type Section = { label?: string; text: string }
const item = /^\s*(?:\d+[.)]|[-*+])\s+(?:\[[ xX]\]\s+)?(.*)$/
const itemContent = (line: string) => item.exec(line)?.[1] ?? line
const sectionContent = (line: string) => itemContent(sectionHeading.exec(line)?.[3] ?? line)

export function sectionsOf(body: string, lines = markdownLines): Section[] | undefined {
  const sections: Section[] = []
  let current: Section = { text: '' }
  for (const { line: text, kind } of lines(body, sectionContent)) {
    const match = kind !== 'code' && kind !== 'close' && sectionHeading.exec(text)
    if (!match) {
      current.text += `${text}\n`
      continue
    }
    if (current.label || current.text.trim()) sections.push(current)
    const suffix = match[2]?.trim().replace(/^\(|\)$/g, '')
    current = {
      label: canonical(match[1] ?? match[4]),
      text: match[3] ? `${suffix ? `${suffix}: ` : ''}${match[3]}\n` : '',
    }
  }
  sections.push(current)
  if (!sections.some((section) => section.label)) return undefined
  return sections.map((section) => ({ ...section, text: section.text.trim() }))
}

export function verbatim(text: string) {
  let fenced = false
  return text
    .split('\n')
    .map((row, index, rows) => {
      if (/^\s*(```|~~~)/.test(row)) {
        fenced = !fenced
        return row
      }
      if (fenced) return row
      const escaped = row
        .split(/(`[^`]*`)/)
        .map((part, i) => (i % 2 ? part : part.replace(/</g, '&lt;')))
        .join('')
      const next = rows[index + 1]
      return next?.trim() && row.trim() ? `${escaped}  ` : escaped
    })
    .join('\n')
}

export function criteriaOf(text: string, lines = markdownLines): string[] | undefined {
  const items: string[] = []
  for (const { line: row, kind } of lines(text, itemContent)) {
    if (!row.trim()) continue
    const match = kind !== 'code' && kind !== 'close' && item.exec(row)
    if (match) items.push(match[1].trim())
    else if (items.length > 0) items[items.length - 1] += ` ${row.trim()}`
    else if (kind === 'prose') return undefined
  }
  return items.length > 0 ? items : undefined
}

function* unfencedLines(body: string) {
  for (const [index, line] of body.split('\n').entries())
    yield { index, line, kind: 'prose' } as const
}

export function criteriaBeforeFenceFix(body: string) {
  const section = sectionsOf(body, unfencedLines)?.find(
    (part) => part.label === 'Acceptance criteria',
  )
  return section ? criteriaOf(section.text, unfencedLines) : undefined
}
