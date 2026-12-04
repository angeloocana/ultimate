export function* markdownLines(markdown: string, fenceContent = (line: string) => line) {
  let fence: string | undefined
  for (const [index, line] of markdown.split('\n').entries()) {
    if (fence) {
      const closing = /^[ \t]*(`{3,}|~{3,})[ \t]*\r?$/.exec(line)?.[1]
      if (closing?.startsWith(fence)) fence = undefined
      yield { index, line, kind: fence ? 'code' : 'close' } as const
    } else {
      const opening = /^[ \t]*(?:(`{3,})[^`\r\n]*|(~{3,})[^\r\n]*)\r?$/.exec(fenceContent(line))
      fence = opening?.[1] ?? opening?.[2]
      yield { index, line, kind: fence ? 'open' : 'prose' } as const
    }
  }
}
