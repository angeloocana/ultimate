import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { linkDependencies } from './source-copy.ts'

/** Source for a server test that does not edit built-ins or serve a web bundle. */
export async function linkServerSource(
  root: string,
  extensions: readonly string[],
  { watch = false } = {},
) {
  const builtin = join(root, 'extensions')
  const fixture = pathToFileURL(resolve('test/fixture-vite.ts')).href
  await mkdir(builtin)
  await mkdir(join(root, 'web'))
  await Promise.all([
    symlink(resolve('agents'), join(root, 'agents')),
    linkDependencies(root),
    writeFile(join(root, 'package.json'), '{"type":"module"}\n'),
    writeFile(
      join(root, 'vite.config.ts'),
      `const { serverSourceConfig } = await import(new URL(${JSON.stringify(fixture)}).href)\nexport default serverSourceConfig(${watch})\n`,
    ),
    ...extensions.map((name) => symlink(resolve('extensions', name), join(builtin, name))),
  ])
  return root
}
