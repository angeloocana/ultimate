import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { reactFacetRemoved } from '../lib/discovery.ts'

const clone = resolve(import.meta.dirname, '..')
const own = resolve('.ultimate/extensions')
const folders =
  process.argv.length > 2
    ? process.argv.slice(2).map((path) => resolve(path))
    : existsSync(own)
      ? readdirSync(own, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
          .map((entry) => join(own, entry.name))
      : []
if (!folders.length) {
  console.log(
    'No extensions to check: pass extension folders or run it in a project with .ultimate/extensions/.',
  )
  process.exit(0)
}
const reactFacets = folders.filter((folder) => existsSync(join(folder, 'web.tsx')))
if (reactFacets.length) {
  for (const folder of reactFacets)
    console.error(`${join(folder, 'web.tsx')}: ${reactFacetRemoved}`)
  process.exit(1)
}
for (const folder of folders)
  if (!['web.solid.tsx', 'server.ts'].some((file) => existsSync(join(folder, file)))) {
    console.error(`${folder} is not an extension folder (no web.solid.tsx or server.ts).`)
    process.exit(2)
  }
const names = folders.map((folder) => basename(folder))
const twice = names.find((name, index) => names.indexOf(name) !== index)
if (twice) {
  console.error(`Two folders are named ${twice}: only one of them loads; check them one at a time.`)
  process.exit(2)
}

const letTscExitBeforeRemovingTemp = () => {}
process.on('SIGINT', letTscExitBeforeRemovingTemp)
process.on('SIGTERM', letTscExitBeforeRemovingTemp)
const temp = mkdtempSync(join(tmpdir(), 'ultimate-check-extension-'))
let status = 1
try {
  symlinkSync(join(clone, 'node_modules'), join(temp, 'node_modules'))
  const scopes = new Map<string, string>()
  const links = folders.map((folder) => {
    const parent = dirname(folder)
    const config = dirname(parent)
    const root =
      basename(parent) === 'extensions' && basename(config) === '.ultimate'
        ? dirname(config)
        : parent
    let scope = scopes.get(root)
    if (scope === undefined) {
      scope = `scope-${scopes.size}`
      symlinkSync(root, join(temp, scope))
      scopes.set(root, scope)
    }
    return join(scope, relative(root, folder))
  })
  const cloneOptions = JSON.parse(
    readFileSync(join(clone, 'tsconfig.json'), 'utf8'),
  ).compilerOptions
  writeFileSync(
    join(temp, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        ...cloneOptions,
        paths: Object.fromEntries(
          Object.entries(cloneOptions.paths as Record<string, string[]>).map(([alias, targets]) => [
            alias,
            targets.map((target) => join(clone, target)),
          ]),
        ),
      },
      include: links.flatMap((link) => [join(link, 'web.solid.tsx'), join(link, 'server.ts')]),
    }),
  )
  const tsc = spawnSync(join(clone, 'node_modules/.bin/tsc'), ['-p', '.', '--pretty', 'false'], {
    cwd: temp,
    encoding: 'utf8',
  })
  let output = (tsc.stdout + tsc.stderr).replaceAll(temp + '/', '')
  for (const [root, scope] of scopes) output = output.replaceAll(`${scope}/`, `${root}/`)
  process.stdout.write(output)
  status = tsc.status ?? 1
  if (status === 0) console.log(`${folders.length} extension(s) type-check.`)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
process.exit(status)
