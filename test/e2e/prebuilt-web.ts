import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import type { TestProject } from 'vitest/node'
import { createWeb } from '../../server/web.ts'
import { copySource } from '../source-copy.ts'
import { testTempPrefix } from '../sweep-temp.ts'

declare module 'vitest' {
  interface ProvidedContext {
    /** One source copy shared by servers that only serve it, and its production web bundle (`web` in a home). */
    prebuiltWeb?: { root: string; web: string; bundle: string }
  }
}

const usesBuild = /\bprebuilt(?:Server|Web)\(/

async function needed(project: TestProject) {
  if (project.vitest.config.watch) return true
  const files = project.vitest.state.getPaths()
  const sources = await Promise.all(files.map((file) => readFile(file, 'utf8')))
  return sources.some((source) => usesBuild.test(source))
}

export async function buildWeb(root: string, home: string, userHome: string) {
  const notices: string[] = []
  const web = await createWeb({
    ultimateRoot: root,
    projectRoot: root,
    userHome,
    home,
    watch: () => () => {},
    before: async () => {},
    held: () => false,
    pages: () => 1,
    changed: () => {},
    notice: (message) => notices.push(message),
  })
  try {
    await web.rebuild()
    const bundle = web.info().id
    if (notices.length || !bundle)
      throw new Error(`The web UI did not build: ${notices.join('\n')}`)
    return { root, web: join(home, 'web'), bundle }
  } finally {
    await web.close()
  }
}

/**
 * Build the default web UI once per run. Each fixture home otherwise ran its own 5 s production build on its first page load,
 * and under load (25 s and more) that build alone overran browser steps and 60 s tests. Vitest has collected the run's
 * files before a global setup runs, so a run whose files never call `prebuiltServer` or `prebuiltWeb` skips this build; a watch session
 * can select files its first run did not collect, so it always builds.
 */
export default async function buildOnce(project: TestProject) {
  if (!(await needed(project))) return undefined
  const folder = await realpath(await mkdtemp(join(tmpdir(), `${testTempPrefix}${process.pid}-`)))
  const root = join(folder, 'source')
  const userHome = join(folder, 'user')
  await copySource(root)
  new ProjectTrustStore(join(userHome, '.ultimate')).set(root, true)
  project.provide('prebuiltWeb', await buildWeb(root, folder, userHome))
  return () => rm(folder, { recursive: true, force: true })
}
