import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { writeJson } from '../../lib/json-file.ts'
import { defaultOff } from '../../shared/extension-api.ts'
import { fauxServer, sourceCopy, temp } from '../helpers.ts'
import { buildWeb } from './prebuilt-web.ts'

it('builds the production web UI with every facet', async () => {
  const home = await temp('ultimate-web-all-facets-')
  const ultimateRoot = await sourceCopy(home)
  await writeJson(join(ultimateRoot, '.ultimate/settings.json'), {
    extensions: { enable: defaultOff },
  })
  expect((await buildWeb(ultimateRoot, home, home)).bundle).toBeTruthy()
})

it('boots and serves a web bundle from a read-only source directory', async () => {
  const folder = await temp('ultimate-read-only-source-')
  const ultimateRoot = join(folder, 'source')
  const nodeModules = join(ultimateRoot, 'node_modules')
  const webRoot = join(ultimateRoot, 'web')
  await mkdir(webRoot, { recursive: true })
  await mkdir(nodeModules)
  await writeFile(join(ultimateRoot, 'package.json'), '{"type":"module"}\n')
  await writeFile(join(ultimateRoot, 'vite.config.ts'), 'export default {}\n')
  await writeFile(
    join(webRoot, 'index.html'),
    '<html><head><title>Read-only source</title></head></html>',
  )
  await chmod(ultimateRoot, 0o555)
  try {
    await chmod(nodeModules, 0o555)
    const server = await fauxServer({
      ultimateRoot,
      home: join(folder, 'state'),
      userHome: join(folder, 'user'),
    })
    try {
      const response = await fetch(server.url)
      const html = await response.text()
      expect(server.web.info().error).toBeUndefined()
      expect(response.status).toBe(200)
      expect(html).toContain('<title>Read-only source</title>')
    } finally {
      await server.close()
    }
  } finally {
    await chmod(ultimateRoot, 0o755)
    await chmod(nodeModules, 0o755)
  }
})
