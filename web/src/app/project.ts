import type { SystemInfo } from '../../../shared/protocol.ts'
import { worktreeOf } from '../../../lib/worktree.shared.ts'
import { shortenPath } from '../sdk/format.ts'

export const isPreview = (system: SystemInfo) =>
  !system.persistence.path.startsWith(`${system.machine.home}/.ultimate/projects/`)

export function projectTitle(system: SystemInfo | undefined) {
  if (!system) return undefined
  const worktree = worktreeOf(system.project.root)
  const project = worktree
    ? `${worktree.project} #${worktree.id}`
    : shortenPath(system.project.root, { home: system.machine.home })
  return isPreview(system) ? `preview · ${project}` : project
}

export function projectName(system: SystemInfo | undefined) {
  if (!system) return ''
  const worktree = worktreeOf(system.project.root)
  const name = worktree?.project ?? system.project.name
  const own = name.toLowerCase() === 'ultimate'
  return [own ? '' : name, worktree ? `#${worktree.id}` : ''].filter(Boolean).join(' ')
}
