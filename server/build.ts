import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { BuildInfo } from '../shared/protocol.ts'
import { inExtensionTests } from '../shared/extension-api.ts'

const coarseTimestampMarginNs = 25_000_000n

interface FileStamp {
  dev: bigint
  ino: bigint
  size: bigint
  mtimeNs: bigint
  ctimeNs: bigint
}

interface HashSnapshot {
  paths: string[]
  fullPaths: string[]
  stamps: FileStamp[]
  settled: boolean
  digest: string
}

function sameStamp(a: FileStamp, b: FileStamp) {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs
  )
}

function matchSnapshot(cached: HashSnapshot, paths: string[]): 'match' | 'changed' | 'missing' {
  if (!cached.settled || paths.length !== cached.paths.length) return 'changed'
  for (let index = 0; index < paths.length; index++)
    if (paths[index] !== cached.paths[index]) return 'changed'
  for (let index = 0; index < paths.length; index++) {
    const current = statSync(cached.fullPaths[index], {
      bigint: true,
      throwIfNoEntry: false,
    })
    if (!current) return 'missing'
    if (!sameStamp(current, cached.stamps[index])) return 'changed'
  }
  return 'match'
}

function files(root: string, path: string): string[] {
  if (!existsSync(join(root, path))) return []
  return readdirSync(join(root, path), { withFileTypes: true }).flatMap((entry) => {
    const child = `${path}/${entry.name}`
    if (['node_modules', '.git'].includes(entry.name)) return []
    return entry.isDirectory() ? files(root, child) : entry.isFile() ? [child] : []
  })
}
function hash(root: string, paths: string[]) {
  const digest = createHash('sha256')
  for (const path of paths.toSorted()) {
    const content = readFileSync(join(root, path))
    digest.update(`${path}\0${content.length}\0`).update(content)
  }
  return digest.digest('hex')
}
function cachedHash(root: string, listPaths: () => string[]) {
  let cached: HashSnapshot | undefined
  return () => {
    const paths = listPaths().toSorted()
    const snapshot = cached
    const match = snapshot ? matchSnapshot(snapshot, paths) : 'changed'
    if (snapshot && match === 'match') return snapshot.digest
    const activePaths = match === 'missing' ? listPaths().toSorted() : paths
    const fullPaths = activePaths.map((path) => join(root, path))
    const sampledAtNs = BigInt(Date.now()) * 1_000_000n
    const digest = createHash('sha256')
    const stamps: FileStamp[] = []
    let settled = true
    for (let index = 0; index < activePaths.length; index++) {
      const path = activePaths[index]
      const full = fullPaths[index]
      const current = statSync(full, { bigint: true })
      const content = readFileSync(full)
      digest.update(`${path}\0${content.length}\0`).update(content)
      if (
        current.size !== BigInt(content.length) ||
        sampledAtNs - current.mtimeNs <= coarseTimestampMarginNs ||
        sampledAtNs - current.ctimeNs <= coarseTimestampMarginNs
      )
        settled = false
      stamps.push({
        dev: current.dev,
        ino: current.ino,
        size: current.size,
        mtimeNs: current.mtimeNs,
        ctimeNs: current.ctimeNs,
      })
    }
    const hex = digest.digest('hex')
    cached = { paths: activePaths, fullPaths, stamps, settled, digest: hex }
    return hex
  }
}
export function createBuild(root: string) {
  const sources = cachedHash(root, () => [...files(root, 'server'), ...files(root, 'shared')])
  const bootSources = sources()
  const coreOnDisk = cachedHash(root, () => [
    ...files(root, 'server'),
    ...files(root, 'shared'),
    ...['package.json', 'pnpm-lock.yaml'].filter((path) => existsSync(join(root, path))),
  ])
  const core = coreOnDisk()
  const generation = Number(process.env.ULTIMATE_GENERATION ?? 1)
  let previous: BuildInfo | undefined = process.env.ULTIMATE_PREVIOUS_BUILD
    ? JSON.parse(process.env.ULTIMATE_PREVIOUS_BUILD)
    : undefined
  let value: BuildInfo
  const extensions: Record<string, string> = {}
  const history: BuildInfo['history'] = []
  return {
    current: () => value,
    bootCore: core,
    coreOnDisk,
    coreChanged: () => sources() !== bootSources,
    extension(name: string, path = join(root, 'extensions', name)) {
      extensions[name] = hash(
        path,
        files(path, '.').filter((file) => !inExtensionTests(`${name}${file.slice(1)}`)),
      )
    },
    remove(name: string) {
      delete extensions[name]
    },
    refresh(enablement: [string, boolean][] = []) {
      const sorted = Object.fromEntries(
        Object.entries(extensions).toSorted(([a], [b]) => a.localeCompare(b)),
      )
      const reloadedLibraryHash = hash(root, files(root, 'lib'))
      const id = createHash('sha256')
        .update(
          JSON.stringify([
            core,
            reloadedLibraryHash,
            sorted,
            enablement.toSorted(([a], [b]) => a.localeCompare(b)),
          ]),
        )
        .digest('hex')
        .slice(0, 12)
      if (value?.id === id) return
      const changed: string[] = []
      if (previous) {
        if (previous.core !== core) changed.push('core')
        if (previous.lib !== reloadedLibraryHash) changed.push('lib')
        for (const name of [
          ...new Set([...Object.keys(previous.extensions), ...Object.keys(sorted)]),
        ].toSorted())
          if (previous.extensions[name] !== sorted[name]) changed.push(`extensions/${name}`)
      }
      const entry = { id, at: new Date().toISOString(), generation, changed }
      history.push(entry)
      if (history.length > 20) history.shift()
      value = {
        ...entry,
        core,
        lib: reloadedLibraryHash,
        extensions: sorted,
        history: [...history],
      }
      previous = value
    },
  }
}
