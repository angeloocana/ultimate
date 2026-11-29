import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { linkDependencies } from './source-copy.ts'

/** Source for a server test that does not edit built-ins or serve a web bundle. */
export async function linkServerSource(root: string, extensions: readonly string[]) {
  const builtin = join(root, 'extensions')
  await mkdir(builtin)
  await mkdir(join(root, 'web'))
  await Promise.all([
    symlink(resolve('agents'), join(root, 'agents')),
    linkDependencies(root),
    writeFile(join(root, 'package.json'), '{"type":"module"}\n'),
    writeFile(join(root, 'vite.config.ts'), 'export default { server: { watch: null } }'),
    ...extensions.map((name) => symlink(resolve('extensions', name), join(builtin, name))),
  ])
  return root
}
