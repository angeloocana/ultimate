import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { enterWork } from '../../lib/cgroup.ts'
import { temp } from '../helpers.ts'

it('creates the work leaf with the system PATH without changing the workload PATH', async () => {
  const root = await temp('ultimate-cgroup-')
  const work = enterWork('/bin/sh', ['-c', 'printf %s "$PATH"'], root)
  const path = join(root, 'no-tools')
  expect(execFileSync(work.program, work.args, { env: { PATH: path }, encoding: 'utf8' })).toBe(
    path,
  )
})
