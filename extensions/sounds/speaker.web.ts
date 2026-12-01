import { isObject, parseJson } from '../../lib/object.shared.ts'
import { dropStored, readStored, writeStored } from '../../lib/storage.web.ts'
import { pace } from '../../lib/timers.shared.ts'
import type { Cue } from './cues.web.ts'
import { linesOf } from './narration.web.ts'
import type { Line } from './narration.web.ts'

const cueGatherMs = 1500

const unsaidSessionKey = 'ultimate.sounds.unsaid'

function readUnsaid(): Cue[] {
  const stored = readStored('sessionStorage', unsaidSessionKey)
  if (stored === undefined) return []
  const value = parseJson(stored)
  if (
    Array.isArray(value) &&
    value.every(
      (cue): cue is Cue =>
        isObject(cue) &&
        typeof cue.key === 'string' &&
        typeof cue.sound === 'string' &&
        (cue.subject === undefined || typeof cue.subject === 'string'),
    )
  )
    return value
  dropStored('sessionStorage', unsaidSessionKey)
  return []
}

export function speaker(say: (line: Line) => Promise<void>) {
  let unsaid = readUnsaid()
  let waiting: Cue[] = []
  let busy = false
  const persistUntilSpoken = (cues: Cue[]) => {
    unsaid = cues
    writeStored('sessionStorage', unsaidSessionKey, JSON.stringify(cues))
  }
  const speakSerialBatches = async () => {
    busy = true
    try {
      while (waiting.length) {
        await pace(cueGatherMs)
        const cues = waiting
        waiting = []
        for (const line of linesOf(cues)) {
          await say(line)
          const said = new Set(cues.filter((cue) => cue.sound === line.sound).map((cue) => cue.key))
          persistUntilSpoken(unsaid.filter((cue) => !said.has(cue.key)))
        }
      }
    } finally {
      busy = false
    }
  }
  const add = (cues: readonly Cue[]) => {
    const known = new Set(waiting.map((cue) => cue.key))
    const fresh = cues.filter((cue) => !known.has(cue.key))
    if (!fresh.length) return
    waiting.push(...fresh)
    persistUntilSpoken([...unsaid.filter((cue) => !fresh.some((f) => f.key === cue.key)), ...fresh])
    if (!busy)
      speakSerialBatches().catch((error: unknown) => console.warn('Narrator failed', error))
  }
  return {
    add,

    resume: (switched: boolean) => (switched ? add(unsaid) : persistUntilSpoken([])),
  }
}
