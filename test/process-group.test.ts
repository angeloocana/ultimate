// fast-test-reason: child_process inspection is mocked; no subprocesses are started.
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { afterEach, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { temp } from './helpers.ts'
import { killProcessTree } from '@earendil-works/pi-claude-code/src/claude-cli.ts'
import { groupAlive, groupTarget, readPidFile } from '../lib/process-group.ts'
import { signalGroup } from '../lib/process-group-signals.ts'

const platform = process.platform
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform })
  vi.restoreAllMocks()
  syncBuiltinESMExports()
})

// #562356: a test's fake Claude Code child had pid 1, and the provider's process.kill(-1, 'SIGKILL') ended the user's
// desktop session. test/no-group-signals.ts already keeps this file from signalling anything real.
it('never turns a pid that names no group into a group signal', () => {
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
  expect(() => groupAlive(1)).toThrow('Not a process group')
  for (const pid of [1, 0, -1, -42, 1.5, Number.NaN]) {
    expect(() => groupTarget(pid)).toThrow('Not a process group')
    // Pi upstream: @earendil-works/pi-claude-code@0.1.0 src/claude-cli.ts — killProcessTree ends such a child alone.
    const child = Object.assign(new EventEmitter(), {
      pid,
      exitCode: null,
      kill: vi.fn<(signal: string) => boolean>(),
    })
    killProcessTree(child as never)
    expect(child.kill).toHaveBeenCalledWith('SIGKILL')
  }
  expect(kill).not.toHaveBeenCalled()

  expect(groupTarget(42)).toBe(-42)
  const child = Object.assign(new EventEmitter(), {
    pid: 42,
    exitCode: null,
    kill: vi.fn<(signal: string) => boolean>(),
  })
  killProcessTree(child as never)
  expect(kill.mock.calls).toEqual([[-42, 'SIGKILL']])
  expect(child.kill).not.toHaveBeenCalled()
})

it('recognizes Darwin zombie and exiting groups beside unrelated unknown states without hiding a target permission failure', () => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  const denied = Object.assign(new Error('kill EPERM'), { code: 'EPERM' })
  vi.spyOn(process, 'kill').mockImplementation(() => {
    throw denied
  })
  const inspect = vi.spyOn(childProcess, 'execFileSync')
  syncBuiltinESMExports()
  for (const state of ['?', '?s']) {
    inspect.mockReturnValue(`  999 ${state}\n   42 Z\n`)
    expect(groupAlive(42)).toBe(false)

    inspect.mockReturnValue(`  999 Z\n   42 ${state}\n`)
    expect(() => groupAlive(42)).toThrow(denied)
  }
  // A group killed a moment ago answers EPERM while its members still exit (ps state ?E); the browser e2e test threw
  // here at the d26c5af landing.
  inspect.mockReturnValue(`   42 ?Es\n   42 ?E\n`)
  expect(groupAlive(42)).toBe(false)
  inspect.mockReturnValue(`   42 ?E\n   42 S\n`)
  expect(() => groupAlive(42)).toThrow(denied)
})

it('treats macOS EPERM as ended for zombie or vanished groups in signalGroup and groupAlive, and rethrows for live ones', () => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  const denied = Object.assign(new Error('kill EPERM'), { code: 'EPERM' })
  const missing = Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
  const kill = vi.spyOn(process, 'kill')
  const inspect = vi.spyOn(childProcess, 'execFileSync')
  syncBuiltinESMExports()

  kill.mockImplementation(() => {
    throw denied
  })
  inspect.mockReturnValue('  999 S\n   42 Z\n   42 Z+\n')
  expect(() => signalGroup(42, 'SIGTERM')).not.toThrow()
  expect(groupAlive(42)).toBe(false)
  expect(inspect).toHaveBeenCalledWith('ps', ['-A', '-o', 'pgid=,stat='], { encoding: 'utf8' })

  inspect.mockReturnValue('  999 S\n')
  kill.mockImplementationOnce(() => {
    throw denied
  })
  kill.mockImplementationOnce(() => {
    throw missing
  })
  expect(() => signalGroup(42, 'SIGTERM')).not.toThrow()
  kill.mockImplementationOnce(() => {
    throw denied
  })
  kill.mockImplementationOnce(() => {
    throw missing
  })
  expect(groupAlive(42)).toBe(false)

  kill.mockImplementation(() => {
    throw denied
  })
  inspect.mockReturnValue('   42 Z\n   42 S\n')
  expect(() => signalGroup(42, 'SIGTERM')).toThrow(denied)
  expect(() => groupAlive(42)).toThrow(denied)

  kill.mockImplementation(() => {
    throw missing
  })
  expect(() => signalGroup(42, 'SIGTERM')).not.toThrow()

  Object.defineProperty(process, 'platform', { value: 'linux' })
  inspect.mockClear()
  kill.mockImplementation(() => {
    throw denied
  })
  expect(() => signalGroup(42, 'SIGTERM')).toThrow(denied)
  expect(inspect).not.toHaveBeenCalled()
})

it('refuses a pid file that would make a stop signal init or every user process', async () => {
  const dir = await temp('ultimate-pid-file-')
  const pidFile = join(dir, 'pid')
  expect(await readPidFile(pidFile)).toBeUndefined()
  await writeFile(pidFile, '4242\n')
  expect(await readPidFile(pidFile)).toBe(4242)
  for (const pid of ['0', '1', '-5', '1.5', 'abc']) {
    await writeFile(pidFile, pid)
    await expect(readPidFile(pidFile)).rejects.toThrow(`Invalid pid file ${pidFile}`)
  }
})
