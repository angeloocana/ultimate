import { cp, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, inject, it } from 'vitest'
import { fauxServer, removeTemp, temp, until } from '../helpers.ts'

const homes: string[] = []
afterAll(async () => {
  for (const home of homes.splice(0)) await removeTemp(home)
})

it('builds outside project facets created while the host runs and rejects legacy web.tsx with migration instructions', async () => {
  const home = await temp()
  homes.push(home)
  const projectRoot = join(home, 'project')
  await mkdir(join(projectRoot, '.ultimate'), { recursive: true })
  const { root, web, bundle } = inject('prebuiltWeb')
  const stateWeb = join(home, 'state/web')
  await mkdir(stateWeb, { recursive: true })
  await cp(join(web, 'manifest.json'), join(stateWeb, 'manifest.json'))
  await symlink(join(web, bundle), join(stateWeb, bundle))
  const server = await fauxServer({
    ultimateRoot: root,
    projectRoot,
    userHome: home,
    home: join(home, 'state'),
  })
  try {
    const assets = async () => {
      const page = await (await fetch(server.url)).text()
      const sheet = /href="(\/assets\/[^"]+\.css)"/.exec(page)![1]
      const script = /src="(\/assets\/[^"]+\.js)"/.exec(page)![1]
      const [css, js] = await Promise.all([
        (await fetch(server.url + sheet)).text(),
        (await fetch(server.url + script)).text(),
      ])
      return { css, js }
    }
    expect((await assets()).css).not.toContain('37deg')
    const scratch = join(projectRoot, '.ultimate/extensions/scratch')
    const legacy = join(projectRoot, '.ultimate/extensions/legacy')
    await mkdir(scratch, { recursive: true })
    await mkdir(legacy, { recursive: true })
    await writeFile(join(legacy, 'web.tsx'), 'export default {}\n')
    await writeFile(
      join(scratch, 'web.solid.tsx'),
      'export const Chevron = () => <span class="rotate-[37deg]" />\n',
    )
    // No page is open: a page load after the change starts the build, and a later one gets the new bundle.
    let rebuilt = { css: '', js: '' }
    await until(async () => {
      rebuilt = await assets()
      return rebuilt.css.includes('37deg') && rebuilt.js.includes('extensions/legacy/web.tsx')
    })
    const bundles = await readdir(stateWeb)
    const manifest = JSON.parse(await readFile(join(stateWeb, 'manifest.json'), 'utf8'))
    expect(bundles).toContain(manifest.id)
    const error =
      /extensions\/legacy\/web\.tsx":\s*\(\)\s*=>\s*Promise\.reject\((?:new )?Error\((["'`])(.+?)\1\)\)/.exec(
        rebuilt.js,
      )?.[2]
    expect(error).toContain('rename web.tsx to web.solid.tsx')
    expect(error).toContain('Moving a React facet to Solid')
  } finally {
    await server.close()
  }
})
