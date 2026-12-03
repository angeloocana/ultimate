import { exec } from './exec.ts'
import { errorMessage, ignoring, meansNone } from './errors.shared.ts'
import { git, isNoCommit, isNoRepository } from './git.ts'

export type GithubRepo = {
  key: string
  name: string
  url: string
  visibility?: 'public' | 'private' | 'internal'
}

export async function readGithubRepo(key: string): Promise<GithubRepo> {
  const withoutVisibility: GithubRepo = {
    key,
    name: key.slice('github.com/'.length),
    url: `https://${key}`,
  }
  try {
    const { stdout } = await exec(
      'gh',
      ['repo', 'view', withoutVisibility.name, '--json', 'nameWithOwner,visibility'],
      { timeout: 15_000 },
    )
    const { nameWithOwner, visibility } = JSON.parse(stdout) as Record<string, unknown>
    const lower = typeof visibility === 'string' ? visibility.toLowerCase() : undefined
    return {
      ...withoutVisibility,
      name: typeof nameWithOwner === 'string' ? nameWithOwner : withoutVisibility.name,
      visibility:
        lower === 'public' || lower === 'private' || lower === 'internal' ? lower : undefined,
    }
  } catch {
    return withoutVisibility
  }
}

export function projectKey(remote: string): string | undefined {
  const match =
    /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/]+@)?(?:ssh\.)?github\.com(?:-[\w-]+)?(?::\d+\/|[:/])([\w.-]+)\/([\w.-]+?)(?:\.git)?\/*$/i.exec(
      remote.trim(),
    )
  return match ? `github.com/${match[1]}/${match[2]}`.toLowerCase() : undefined
}

export const githubRepo = (projectRoot: string) =>
  git(projectRoot, 'remote', 'get-url', 'origin').then(projectKey).catch(meansNone)

const isNoOrigin = (error: unknown) => /No such remote 'origin'/.test(errorMessage(error))

export async function projectIdentity(
  root: string,
): Promise<{ key: string; rootCommit: string } | undefined> {
  const remote = await git(root, 'remote', 'get-url', 'origin').catch(
    ignoring(isNoRepository, isNoOrigin),
  )
  const key = remote && projectKey(remote)
  if (!key) return undefined
  const roots = await git(root, 'log', '--max-parents=0', '--format=%H').catch(ignoring(isNoCommit))
  if (!roots) return undefined
  const rootsNewestFirst = roots.split('\n')
  return { key, rootCommit: rootsNewestFirst.at(-1)! }
}
