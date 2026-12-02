export function worktreeOf(root: string | undefined) {
  const match = /\/\.ultimate\/projects\/(.+)-[\da-f]{8}\/worktrees\/(\d+)$/.exec(root ?? '')
  return match ? { project: match[1], id: match[2] } : undefined
}
