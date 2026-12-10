import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { git } from '../lib/git.ts'
import {
  formatStaleRef,
  ignoreFile,
  projectFiles,
  staleRefs,
  touchedBy,
} from '../lib/stale-refs.ts'
import { missingActionExtensions } from '../scripts/refs.ts'

async function project(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), 'stale-refs-'))
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, dirname(path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return { root, files: Object.keys(files) }
}

it('warns about the lander definition cfd0e93b deleted while skills and READMEs still named it', async () => {
  const { root, files } = await project({
    'agents/worker.md': 'Runs tasks.\n',
    'skills/adopt/SKILL.md': [
      'The lander overlay is `agents/lander.md` (`onFailure: fix`).',
      'Workers follow [the worker](../../agents/worker.md) and `agents/worker.md`.',
      'Models look like `openai-codex/gpt-6` and live in `~/.ultimate/agents/`.',
      'Embed it as `![](preview.png)`.',
      '```sh',
      'cat agents/missing.md `agents/missing.md`',
      '```',
    ].join('\n'),
    'extensions/workspaces/README.md': 'See [the lander](../../agents/lander.md#fix).\n',
  })
  const stale = staleRefs(root, files)

  expect(stale.map(formatStaleRef)).toEqual([
    'skills/adopt/SKILL.md:1: `agents/lander.md` does not exist; fix the path, or add it to .ultimate/refs-ignore',
    'extensions/workspaces/README.md:1: `../../agents/lander.md` does not exist; fix the path, or add it to .ultimate/refs-ignore',
  ])
  expect(touchedBy(stale, ['agents/lander.md'])).toHaveLength(2)
  expect(touchedBy(stale, ['extensions/workspaces/README.md'])).toHaveLength(1)
  expect(touchedBy(stale, ['agents/worker.md'])).toEqual([])
})

it('rejects the outside-PR skill’s reference to pr-triage from before ec3b902c1', async () => {
  const { root, files } = await project({
    '.ultimate/skills/assess-outside-pr/SKILL.md': [
      "Store the draft on the PR's record with codemode `tools.action({extension: 'pr-triage', action: 'set', args: {number,",
      'draft}})`.',
    ].join('\n'),
    'agents/ultimate.md': [
      'Use `tools.action({ extension: "update", action: "update" })`.',
      'Use `tools.action({extension: "project-app", action: "status"})`.',
      '```js',
      'tools.action({extension: "example", action: "run"})',
      '```',
    ].join('\n'),
    'extensions/update/server.ts': '',
    '.ultimate/extensions/project-app/server.ts': '',
  })
  expect(missingActionExtensions(root, files)).toEqual([
    '.ultimate/skills/assess-outside-pr/SKILL.md:1: tools.action names pr-triage, which has no server facet in this repository; use an existing extension or remove the stale call',
  ])
})

it('ignores references in nested fence examples and still checks the prose that follows', async () => {
  const { root, files } = await project({
    'agents/worker.md': 'Runs tasks.',
    'AGENTS.md': [
      '````md',
      '```',
      '`agents/missing.md`',
      '```',
      '~~~~',
      '`agents/missing.md`',
      '`````',
      'See [the old agent](agents/stale.md).',
    ].join('\n'),
  })

  expect(staleRefs(root, files).map(({ line, ref }) => [line, ref])).toEqual([
    [8, 'agents/stale.md'],
  ])
})

it('checks the full path in an angle-bracket link destination with spaces', async () => {
  const { root, files } = await project({
    'AGENTS.md': '[Documentation](<docs/with spaces.md>)\n[Old](<docs/old docs.md>)',
    'docs/with spaces.md': 'Current documentation.',
  })
  expect(staleRefs(root, files).map(({ ref }) => ref)).toEqual(['docs/old docs.md'])
})

it('accepts a reference or a whole file listed in the ignore file', async () => {
  const { root, files } = await project({
    'AGENTS.md': 'Write `.ultimate/worktree-setup.sh` and `agents/gone.md`.\n',
    'agents/example.md': 'Copy `agents/template.md`.\n',
    [ignoreFile]: '# examples\n.ultimate/worktree-setup.sh\nagents/example.md\n',
  })

  expect(staleRefs(root, files).map(({ ref }) => ref)).toEqual(['agents/gone.md'])
})

it('lists only the files it checks, so a huge repository never overflows the listing', async () => {
  const { root } = await project({
    'AGENTS.md': 'See `lib/gone.ts`, `../outside/x.md` and `.git/FETCH_HEAD`.\n',
    'lib/kept.ts': '',
    'src/app/README.md': '',
    'skills/adopt/SKILL.md': 'Run `lib/kept.ts`.\n',
  })
  await git(root, 'init', '-q')
  await git(root, 'add', 'AGENTS.md', 'lib', 'src')
  await git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x')

  const files = await projectFiles(root)
  expect(files.toSorted()).toEqual(['AGENTS.md', 'lib', 'skills', 'skills/adopt/SKILL.md', 'src'])
  expect(staleRefs(root, files).map(({ ref }) => ref)).toEqual(['lib/gone.ts'])
})
