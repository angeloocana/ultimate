import type { ImageContent, TextContent } from '@earendil-works/pi-ai'
import { messageTextBlocks } from '../../../lib/entries.shared.ts'

export function textOf(content: string | readonly (TextContent | ImageContent)[]) {
  return messageTextBlocks(content).join('\n')
}

export function skillInput(text: string) {
  const match =
    /^<skill name="([^"]+)" location="([^"]+)">\nReferences are relative to [^\n]*\n\n([\s\S]*?)\n<\/skill>(?:\n\n([\s\S]*))?$/.exec(
      text,
    )
  return match
    ? { name: match[1], location: match[2], body: match[3], request: match[4] ?? '' }
    : undefined
}
