import { execFileSync } from 'node:child_process'
import { isNoProcess, isPermissionDenied } from './errors.shared.ts'

export function groupTarget(pid: number) {
  const wouldSignalInitOrEveryUserProcess = !Number.isSafeInteger(pid) || pid <= 1
  if (wouldSignalInitOrEveryUserProcess) throw new Error(`Not a process group: ${pid}`)
  return -pid
}

function darwinEnded(pid: number, originalPermissionFailure: unknown) {
  if (process.platform !== 'darwin' || !isPermissionDenied(originalPermissionFailure)) return false
  try {
    const output = execFileSync('ps', ['-A', '-o', 'pgid=,stat='], { encoding: 'utf8' })
    let found = false
    for (const line of output.trim().split('\n')) {
      const row = /^(\d+)\s+([?IRSTUZ][+<>AELNSsVWX]*)$/.exec(line.trim())
      if (!row) return false
      if (Number(row[1]) !== pid) continue
      found = true
      if (!row[2].startsWith('Z') && !row[2].includes('E')) return false
    }
    if (found) return true
    try {
      process.kill(groupTarget(pid), 0)
    } catch (error) {
      if (isNoProcess(error)) return true
      throw error
    }
  } catch (cause) {
    Object.assign(originalPermissionFailure as Error, { cause })
  }
  return false
}

export function groupAlive(pid?: number) {
  if (!pid) return false
  const target = groupTarget(pid)
  try {
    process.kill(target, 0)
    return true
  } catch (error) {
    if (isNoProcess(error) || darwinEnded(pid, error)) return false
    throw error
  }
}

export function signalGroup(pid: number, name?: NodeJS.Signals | number) {
  const target = groupTarget(pid)
  try {
    process.kill(target, name)
  } catch (error) {
    if (!isNoProcess(error) && !darwinEnded(pid, error)) throw error
  }
}
