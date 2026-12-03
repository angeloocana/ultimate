export function* markdownLines(markdown: string) {
  let fence: string | undefined
  for (const [index, line] of markdown.split('\n').entries()) {
    if (fence) {
      const closing = /^[ \t]*(`{3,}|~{3,})[ \t]*\r?$/.exec(line)?.[1]
      if (closing?.startsWith(fence)) fence = undefined
      yield { index, line, kind: fence ? 'code' : 'close' } as const
    } else {
      fence = /^[ \t]*(`{3,}|~{3,})/.exec(line)?.[1]
      yield { index, line, kind: fence ? 'open' : 'prose' } as const
    }
  }
}
