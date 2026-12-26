import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function destination(path: string, cwd: string) {
  const named = path.replace(/^@/, '')
  if (named === '~' || named.startsWith('~/')) return join(homedir(), named.slice(1))
  if (named.startsWith('file://')) return fileURLToPath(named)
  return resolve(cwd, named)
}

function onDisk(path: string): string {
  if (existsSync(path)) return realpathSync.native(path)
  const parent = dirname(path)
  return parent === path ? path : join(onDisk(parent), basename(path))
}

const inside = (root: string, target: string) => {
  const rest = relative(root, target)
  return rest && !rest.startsWith('..') && !rest.startsWith('/') ? rest.split('/') : undefined
}

function allowed(target: string, roots: { project: string; userHome: string }) {
  if (target === join(roots.project, '.gitignore')) return true
  return [roots.project, roots.userHome].some((root) => {
    const [first, second, ...rest] = inside(root, target) ?? []
    if (first !== '.ultimate' || second === undefined) return false
    return !rest.length || !['extensions', 'projects'].includes(second.toLowerCase())
  })
}

export function isConfigPath(
  path: string,
  roots: { cwd: string; project: string; userHome: string },
) {
  const target = destination(path, roots.cwd)
  return (
    allowed(target, roots) &&
    allowed(onDisk(target), { project: onDisk(roots.project), userHome: onDisk(roots.userHome) })
  )
}

export const configPathRefusal = (path: string, roots: { project: string; userHome: string }) =>
  `@ultimate writes configuration only: ${join(roots.project, '.gitignore')}, and any path under ${join(roots.project, '.ultimate')}/ or ${join(roots.userHome, '.ultimate')}/ except their extensions/ and projects/. Settings, agent definitions, skills and helper scripts, and operational files (a systemd unit, a firewall rule, an install script) are all configuration. ${path} is outside them: write configuration there, and start a branch for code or content.`
