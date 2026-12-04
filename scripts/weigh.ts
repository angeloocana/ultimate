import { git } from '../lib/git.ts'
import { areas, filesAt, tokensOf } from '../lib/token-weight.ts'
import { formatTokens } from '../web/src/sdk/format.ts'

const cwd = process.cwd()
const rev = process.argv[2] ?? 'HEAD'
const files = await filesAt(cwd, rev)
const sum = (list: { bytes: number }[]) =>
  tokensOf(list.reduce((total, file) => total + file.bytes, 0))
const total = sum(files)
const row = (...cells: string[]) =>
  cells[0].padEnd(12) +
  cells
    .slice(1)
    .map((cell) => cell.padStart(8))
    .join('')

console.log(row('area', 'files', 'tokens', 'share'))
for (const area of areas) {
  const own = files.filter((file) => file.area === area)
  if (own.length) {
    const tokens = sum(own)
    const share = total ? Math.round((tokens / total) * 100) : 0
    console.log(row(area, String(own.length), formatTokens(tokens), `${share}%`))
  }
}
console.log(row('total', String(files.length), formatTokens(total), ''))

console.log('\nheaviest files')
for (const file of files.toSorted((a, b) => b.bytes - a.bytes).slice(0, 10)) {
  const path = file.path.replace(/[\\\p{Cc}\u2028\u2029]/gu, (char) =>
    char === '\\' ? '\\\\' : `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
  console.log(`${formatTokens(tokensOf(file.bytes)).padStart(6)}  ${path}`)
}

console.log('\nweekly trend')
const weeks: string[] = []
for (let at = Date.now(); weeks.length < 8; at -= 7 * 24 * 3600 * 1000) {
  const day = new Date(at).toISOString().slice(0, 10)
  const commit = await git(cwd, 'rev-list', '-1', `--before=${day} 23:59`, rev)
  if (!commit) break
  const then = sum(await filesAt(cwd, commit))
  weeks.unshift(`${day}  ${formatTokens(then).padStart(6)}`)
}
for (const week of weeks) console.log(week)
