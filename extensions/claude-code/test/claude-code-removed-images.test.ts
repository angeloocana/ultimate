import { describe, expect, it } from 'vitest'
import type { Message } from '@earendil-works/pi-ai'
import { rewriteInitialRequest } from '@earendil-works/pi-claude-code/src/claude-cli.ts'
import { prepareFrames } from '@earendil-works/pi-claude-code/src/transcript.ts'

// Pi upstream: @earendil-works/pi-claude-code@0.1.0 src/claude-cli.ts — Claude Code 2.1.357 keeps a request within its
// size limit by putting a text note in the place of older images, and the replay rewrite failed with "lost a image
// block". Drop with the matching pnpm patch when upstream accepts the notes.
const text = (value: string) => ({ type: 'text', text: value })
const seen = text(
  "[media removed: request limit. You have already seen this, and what you concluded from it still stands. It made room for newer images and documents. Re-reading pushes out others and re-sends everything, so don't re-read them all.]",
)
const unseen = text(
  "[media removed: request limit. You have not seen this: it did not fit in the request. If you need it, get it again once, by itself. If it is dropped again, go on without it and say so. Re-reading pushes out others and re-sends everything, so don't re-read them all.]",
)
const reminder = text('<system-reminder>Repository context</system-reminder>')
const caption = text('Sample')
const pixels = (data: string) => ({ type: 'image', data, mimeType: 'image/png' })
const sent = (data: string) => ({
  type: 'image',
  source: { type: 'base64', media_type: 'image/png', data },
})

const rewrite = (history: unknown[], messages: unknown[]) => {
  const frames = prepareFrames(history as Message[])
  const before = structuredClone(frames)
  try {
    const body = Buffer.from(JSON.stringify({ messages }))
    return JSON.parse(rewriteInitialRequest(body, frames, undefined).toString()).messages
  } finally {
    expect(frames).toEqual(before)
  }
}

const toolResult = (own: unknown[], wire: unknown[], prefix: unknown[] = []) => {
  const result = { type: 'tool_result', tool_use_id: 'tool-1' }
  const messages = rewrite(
    [
      { role: 'user', content: 'Look', timestamp: 0 },
      {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'tool-1', name: 'look', arguments: {} }],
        stopReason: 'toolUse',
        timestamp: 0,
      },
      {
        role: 'toolResult',
        toolCallId: 'tool-1',
        toolName: 'look',
        content: own,
        isError: false,
        timestamp: 0,
      },
    ],
    [
      { role: 'user', content: [text('Look')] },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'tool-1', name: 'mcp__pi__look', input: {} }],
      },
      { role: 'user', content: [...prefix, { ...result, content: wire }] },
    ],
  )
  expect(messages[2].content).toHaveLength(1)
  return messages[2].content[0].content
}

describe("Claude Code's notes for images it removed from a tool result", () => {
  it('keeps each note in its image slot, and the images that remain', () => {
    const own = [pixels('AAAA'), caption, pixels('BBBB'), pixels('CCCC')]
    const wire = [seen, caption, unseen, sent('CCCC')]
    expect(toolResult(own, wire)).toEqual(wire)
    expect(toolResult(own, wire, [reminder])).toEqual(wire)
  })

  it.each([
    ['a missing note', [caption, pixels('AAAA')], [caption]],
    ['a note out of its slot', [pixels('AAAA'), caption], [caption, seen]],
    ['a note beside the wrong image', [pixels('AAAA'), pixels('BBBB')], [seen, sent('AAAA')]],
    ['one note for two images', [pixels('AAAA'), pixels('BBBB')], [seen]],
    ['changed text', [caption, pixels('AAAA')], [text('Other'), seen]],
    ['another note', [pixels('AAAA')], [text('[media removed: request limit.]')]],
    ['a note the tool returned itself', [pixels('AAAA'), seen], [seen, seen]],
  ])('still fails on %s', (_, own, wire) => {
    expect(() => toolResult(own, wire)).toThrow('lost a image block in user message 1')
  })

  it('leaves direct attachments alone', () => {
    const attached = (wire: unknown[]) =>
      rewrite(
        [{ role: 'user', content: [caption, pixels('AAAA')], timestamp: 0 }],
        [{ role: 'user', content: wire }],
      )[0].content
    expect(attached([reminder, caption, sent('AAAA')])).toEqual([caption, sent('AAAA')])
    expect(() => attached([caption, seen])).toThrow('lost a image block in user message 0')
  })
})
