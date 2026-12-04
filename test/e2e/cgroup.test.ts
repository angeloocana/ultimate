import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { enterWork, ownerAlive, workSpawn } from '../../lib/cgroup.ts'
import { temp } from '../helpers.ts'

it('recognizes when a leaf owner exits, even without cgroup v2', async () => {
  const owner = workSpawn(spawn)('/bin/sh', ['-c', 'read -r _'])
  const closed = once(owner, 'close')
  const leaf = `${owner.pid}-leaf`
  try {
    expect(ownerAlive(leaf)).toBe(true)
  } finally {
    owner.stdin.end('done\n')
    expect(await closed).toEqual([0, null])
  }
  expect(ownerAlive(leaf)).toBe(false)
})

it.skipIf(process.platform !== 'linux')(
  'sweeps empty orphan leaves during Linux cgroup v2 setup',
  async () => {
    // Exercise the sweep against ordinary files, without touching the machine's live cgroups.
    const root = await temp('ultimate-cgroup-sweep-')
    const core = join(root, 'core')
    const work = join(root, 'work')
    const owned = `${process.pid}-owned`
    await mkdir(core)
    await mkdir(join(work, 'orphan'), { recursive: true })
    await mkdir(join(work, owned))
    const url = new URL('../../lib/cgroup.ts', import.meta.url).href
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { isolateWork } from ${JSON.stringify(url)};
       await isolateWork(process.argv[1], async () => 'max')`,
        core,
      ],
      { timeout: 2000 },
    )
    const leaves = (await readdir(work, { withFileTypes: true })).filter((file) =>
      file.isDirectory(),
    )
    expect(leaves.map((file) => file.name)).toEqual([owned])
  },
)

it('creates the work leaf with the system PATH without changing the workload PATH', async () => {
  const root = await temp('ultimate-cgroup-')
  const work = enterWork('/bin/sh', ['-c', 'printf %s "$PATH"'], root)
  const path = join(root, 'no-tools')
  expect(execFileSync(work.program, work.args, { env: { PATH: path }, encoding: 'utf8' })).toBe(
    path,
  )
})
