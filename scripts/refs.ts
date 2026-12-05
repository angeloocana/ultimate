import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { markdownLines } from '../lib/markdown.shared.ts'
import { formatStaleRef, projectFiles, staleRefs } from '../lib/stale-refs.ts'

const instructions = /^(?:\.ultimate\/)?(?:agents\/[^/]+\.md|skills\/[^/]+\/SKILL\.md)$/
const actionExtension = /\btools\.action\(\s*\{\s*extension\s*:\s*(['"])([\w-]+)\1(?=\s*[,}])/g

export function missingActionExtensions(root: string, files: string[]): string[] {
  const tracked = new Set(files)
  const problems: string[] = []
  for (const file of files.filter((path) => instructions.test(path))) {
    for (const { index, line, kind } of markdownLines(readFileSync(join(root, file), 'utf8'))) {
      if (kind !== 'prose') continue
      for (const [, , name] of line.matchAll(actionExtension)) {
        if (
          !tracked.has(`extensions/${name}/server.ts`) &&
          !tracked.has(`.ultimate/extensions/${name}/server.ts`)
        )
          problems.push(
            `${file}:${index + 1}: tools.action names ${name}, which has no server facet in this repository; use an existing extension or remove the stale call`,
          )
      }
    }
  }
  return problems
}

if (import.meta.main) {
  const root = process.argv[2] ?? process.cwd()
  const files = await projectFiles(root)
  const stale = staleRefs(root, files)
  for (const ref of stale) console.warn(`warning: ${formatStaleRef(ref)}`)
  console.log(`refs: ${stale.length} stale reference${stale.length === 1 ? '' : 's'}`)
  const missing = missingActionExtensions(root, files)
  for (const problem of missing) console.error(`error: ${problem}`)
  if (missing.length) process.exitCode = 1
}
