import { markdownLines } from '../../lib/markdown.shared.ts'

const firstSectionChars = 250
const sectionChars = 1200

export function sections(markdown: string): string[] {
  const blocks: string[] = []
  let block: string[] = []
  const flush = () => {
    if (block.join('').trim()) blocks.push(block.join('\n'))
    block = []
  }
  for (const { line, kind } of markdownLines(markdown)) {
    if (kind === 'open' || (kind === 'prose' && !line.trim())) flush()
    if (kind !== 'prose' || line.trim()) block.push(line)
    if (kind === 'close') flush()
  }
  flush()
  const parts: string[] = []
  let current = ''
  for (const piece of blocks.flatMap(sentencesWithin)) {
    const limit = parts.length ? sectionChars : firstSectionChars
    if (current && current.length + piece.length > limit) {
      parts.push(current)
      current = piece
    } else current = current ? `${current}\n\n${piece}` : piece
  }
  if (current) parts.push(current)
  return parts
}

function sentencesWithin(block: string): string[] {
  if (/^\s*(```|~~~|\|)/.test(block)) return [block]
  return block.split(/\n(?=\s*(?:[-*+]|\d+[.)])\s)/).flatMap((item) => {
    if (item.length <= firstSectionChars) return [item]
    const pieces: string[] = []
    let current = ''
    for (const sentence of item.match(/(?:^[.!?]*)?[^.!?]+(?:[.!?]+["')\]]*\s*|$)/g) ?? [item]) {
      if (current && current.length + sentence.length > firstSectionChars) {
        pieces.push(current.trim())
        current = ''
      }
      current += sentence
    }
    if (current.trim()) pieces.push(current.trim())
    return pieces
  })
}

function linkLabels(text: string) {
  const links = [...text.matchAll(/!?\[([^\]]*)\]\(/g)]
  if (!links.length) return text
  const openings: number[] = []
  const closings = new Map<number, number>()
  for (const { 0: paren, index } of text.matchAll(/\\[\\()]|[()]/g)) {
    if (paren === '(') openings.push(index)
    else if (paren === ')' && openings.length) closings.set(openings.pop()!, index)
  }
  const angleDestination = /<(?:[^<>\n\\]|\\.)*>[^()]*\)/y
  let plain = ''
  let from = 0
  for (const { 0: prefix, 1: label, index } of links) {
    angleDestination.lastIndex = index + prefix.length
    const end = angleDestination.test(text)
      ? angleDestination.lastIndex - 1
      : closings.get(index + prefix.length - 1)
    if (index < from || end === undefined) continue
    plain += text.slice(from, index) + label
    from = end + 1
  }
  return plain + text.slice(from)
}

export function plainSpeech(markdown: string): string {
  const prose = Array.from(markdownLines(markdown))
    .flatMap(({ line, kind }) => (kind === 'prose' ? [line] : kind === 'open' ? [''] : []))
    .join('\n')
    .replace(/^[ \t]*\|?[ \t:|-]+\|[ \t:|-]*$/gm, '')
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, cells: string) =>
      cells
        .split('|')
        .map((cell) => cell.trim())
        .filter(Boolean)
        .join(', '),
    )
  return linkLabels(prose)
    .replace(/https?:\/\/\S+/g, '')
    .replace(/`([^`]*)`/g, (_, code: string) => (unspeakable(code) ? '' : code))
    .replace(/(^|[\s(])#\d+(\/\d+)?\b/g, '$1')
    .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g, '')
    .replace(/^[ \t]*#{1,6}[ \t]+(.*)$/gm, '$1.')
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(.*)$/gm, '$1')
    .replace(/(\*\*|__|\*|_|~~)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/(?<!\n)[ \t]*\n(?!\n)/g, (_match, offset: number, text: string) =>
      /[.!?:;,]$/.test(text.slice(0, offset).trimEnd()) ? ' ' : '. ',
    )
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/([.!?])[.,]+/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{2,}/g, '\n\n')
    .trim()
}

function unspeakable(code: string) {
  return (
    /[/\\]/.test(code) ||
    /\.\w{1,5}$/.test(code) ||
    /^[0-9a-f]{7,40}$/.test(code) ||
    /[(){}=<>;]/.test(code) ||
    code.length > 40
  )
}

export const words = (text: string) => text.split(/\s+/).filter(Boolean).length
