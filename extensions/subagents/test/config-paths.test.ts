import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { configPathRefusal, isConfigPath } from '../config-paths.ts'

const roots = { cwd: '/work/my-app', project: '/work/my-app', userHome: homedir() }
const scratch = { ...roots, userHome: '/tmp/scratch-home' }
const allowed = (path: string) => isConfigPath(path, roots)

it('lets @ultimate write configuration and refuses code', () => {
  expect(allowed('~/.ultimate/settings.json')).toBe(true)
  expect(allowed(`${homedir()}/.ultimate/skills/deploy/SKILL.md`)).toBe(true)
  expect(isConfigPath('~/.ultimate/settings.json', scratch)).toBe(false)
  expect(isConfigPath('/tmp/scratch-home/.ultimate/settings.json', scratch)).toBe(true)
  expect(allowed('.ultimate/agents/reviewer.md')).toBe(true)
  expect(allowed('file:///work/my-app/.ultimate/settings.json')).toBe(true)
  expect(allowed('.gitignore')).toBe(true)
  expect(allowed(`${homedir()}/.gitignore`)).toBe(false)
  expect(allowed('/work/my-app/src/index.ts')).toBe(false)
  expect(allowed('.ultimate/extensions/deploys/server.ts')).toBe(false)
  expect(allowed('.ultimate/./extensions/deploys/server.ts')).toBe(false)
  expect(allowed(`${homedir()}/.ultimate/projects/my-app/worktrees/12/src/index.ts`)).toBe(false)
})

it('refuses code directories named in another case, which APFS resolves to the same folder', () => {
  expect(allowed('.ultimate/Extensions/deploys/server.ts')).toBe(false)
  expect(allowed('.ultimate/EXTENSIONS/deploys/server.ts')).toBe(false)
  expect(allowed(`${homedir()}/.ultimate/Projects/my-app/worktrees/1/src/a.ts`)).toBe(false)
  expect(allowed('~/.ultimate/pRojects/my-app/worktrees/1/src/a.ts')).toBe(false)
  expect(allowed('.ultimate/extenſions/deploys/server.ts')).toBe(false)
  expect(allowed('.ultimate/Settings.json')).toBe(true)
})

it('refuses configuration paths that a symlink points at code', () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'config-paths-')))
  const linked = { cwd: project, project, userHome: '/tmp/scratch-home' }
  mkdirSync(join(project, '.ultimate/extensions/deploys'), { recursive: true })
  mkdirSync(join(project, 'src'))
  symlinkSync(join(project, '.ultimate/extensions/deploys'), join(project, '.ultimate/skills'))
  symlinkSync(join(project, 'src'), join(project, '.ultimate/agents'))
  symlinkSync(join(project, 'src/new.ts'), join(project, '.ultimate/dangling.ts'))
  expect(isConfigPath('.ultimate/skills/server.ts', linked)).toBe(false)
  expect(isConfigPath('.ultimate/agents/index.ts', linked)).toBe(false)
  expect(isConfigPath('.ultimate/settings.json', linked)).toBe(true)
  expect(isConfigPath('.ultimate/dangling.ts', linked)).toBe(false)
  expect(isConfigPath('.gitignore', linked)).toBe(true)
  rmSync(project, { recursive: true })
})

it('states the rule as trees with two exceptions, so an operations file reads as configuration', () => {
  expect(allowed('.ultimate/ops/ultimate.service')).toBe(true)
  const refusal = configPathRefusal('/work/my-app/src/index.ts', roots)
  expect(refusal).toContain('/work/my-app/.gitignore')
  expect(refusal).toContain('/work/my-app/.ultimate/')
  expect(refusal).toContain(`${homedir()}/.ultimate/`)
  expect(refusal).toContain('except their extensions/ and projects/')
  expect(refusal).toContain('a systemd unit')
})
