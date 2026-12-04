import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { exec } from '../../lib/exec.ts'
import { git } from '../../lib/git.ts'
import { temp } from '../helpers.ts'

it('prints a tracked filename containing a newline on one ranked row', async () => {
  const repo = await temp('ultimate-weigh-')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, 'heaviest\nfile.ts'), 'x'.repeat(400))
  await writeFile(join(repo, 'smaller.ts'), 'x'.repeat(40))
  await git(repo, 'add', '-A')
  await git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'files')

  const cli = fileURLToPath(new URL('../../scripts/weigh.ts', import.meta.url))
  const { stdout } = await exec(process.execPath, [cli], { cwd: repo })
  const ranked = stdout.split('\nheaviest files\n')[1]?.split('\n\nweekly trend')[0]
  expect(ranked?.split('\n').map((row) => row.trimStart())).toEqual([
    '100  heaviest\\u000afile.ts',
    '10  smaller.ts',
  ])
})

it('prints zero percent for a tracked area with no estimated tokens', async () => {
  const repo = await temp('ultimate-weigh-')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, 'empty.ts'), '')
  await git(repo, 'add', '-A')
  await git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'empty')

  const cli = fileURLToPath(new URL('../../scripts/weigh.ts', import.meta.url))
  const { stdout } = await exec(process.execPath, [cli], { cwd: repo })
  expect(stdout).toMatch(/^other\s+1\s+0\s+0%$/m)
})
