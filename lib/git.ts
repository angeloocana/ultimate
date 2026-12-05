import { lstat, readdir, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { exec } from './exec.ts'
import { errorMessage, ignoring, isMissing, meansNone } from './errors.shared.ts'

export type Git = (...args: string[]) => Promise<string>

type GitOptions = { cwd: string; timeout?: number; maxBuffer?: number; signal?: AbortSignal }

export const slowGitTimeoutMs = 300_000

export async function git(cwd: string | GitOptions, ...args: string[]) {
  const { timeout = 30000, ...options } = typeof cwd === 'string' ? { cwd } : cwd
  const { stdout } = await exec('git', args, { maxBuffer: 1024 * 1024, ...options, timeout }).catch(
    async (error: Error & { killed?: boolean }) => {
      if (error.killed)
        throw new Error(
          `git ${args[0]} timed out after ${timeout / 1000} s in ${options.cwd}; run it there by hand to see how long it takes`,
          { cause: error },
        )
      const broken = isNoRepository(error) && (await gitEntryAbove(options.cwd))
      if (broken)
        throw new Error(
          `git ${args[0]}: ${broken} is not a valid repository (missing HEAD or objects); repair or remove it`,
          { cause: error },
        )
      throw error
    },
  )
  return stdout.trim()
}

async function gitEntryAbove(cwd: string) {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    const entry = join(dir, '.git')
    if (await lstat(entry).catch(ignoring(isMissing))) return entry
    if (dir === dirname(dir)) return undefined
  }
}

const isDetached = (error: unknown) => (error as { code?: unknown } | null)?.code === 1

export function checkedOutBranch(cwd: string | Git) {
  const run = typeof cwd === 'string' ? (...args: string[]) => git(cwd, ...args) : cwd
  return run('symbolic-ref', '--quiet', '--short', 'HEAD').catch(ignoring(isDetached))
}

export function currentBranch(cwd: string | Git) {
  return checkedOutBranch(cwd).catch(() => '')
}

export async function refFiles(cwd: string, branch?: string) {
  const [gitDir, common] = (
    await git(cwd, 'rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir')
  ).split('\n')
  const ref = branch
    ? `refs/heads/${branch}`
    : await git(cwd, 'symbolic-ref', '--quiet', 'HEAD').catch(meansNone)
  return [join(gitDir, 'HEAD'), join(common, 'packed-refs'), ...(ref ? [join(common, ref)] : [])]
}

export const isNoRepository = (error: unknown) =>
  /not a git repository \(or any (of the parent directories|parent up to mount point)/.test(
    errorMessage(error),
  )
export const isNoCommit = (error: unknown) =>
  /does not have any commits yet/.test(errorMessage(error))

export async function inWorkTree(cwd: string): Promise<boolean> {
  return (await gitEntryAbove(cwd)) !== undefined
}

export const noRepository = 'Isolation needs a Git repository'
export const noCommit = 'Isolation needs a first commit'

export async function empty(cwd: string) {
  const repositoryRootOrNewRepositoryFolder = await git(cwd, 'rev-parse', '--show-toplevel').catch(
    () => cwd,
  )
  return (await readdir(repositoryRootOrNewRepositoryFolder)).every((name) => name === '.git')
}

export async function isolatable(
  cwd: string,
): Promise<{ source: string; target: string } | { reason: string }> {
  const top = await git(cwd, 'rev-parse', '--show-toplevel').catch(meansNone)
  if (!top) return { reason: noRepository }
  const source = await realpath(top)
  const target = await currentBranch(source)
  if (!target) return { reason: 'Isolation needs a checked-out branch' }
  if (!(await git(source, 'rev-parse', '--verify', '--quiet', 'HEAD').catch(() => '')))
    return { reason: noCommit }
  const previewLandingBranch = process.env.ULTIMATE_PREVIEW_BRANCH
  const project = process.env.ULTIMATE_PROJECT
  if (
    previewLandingBranch &&
    project &&
    source === (await realpath(await git(project, 'rev-parse', '--show-toplevel')))
  )
    return { source, target: previewLandingBranch }
  return { source, target }
}
