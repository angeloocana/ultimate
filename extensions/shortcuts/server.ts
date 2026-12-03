import { defineExtension } from '@earendil-works/pi-durable'
import type { JsonObject } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionAction } from '../../server/actions.ts'
import { ListAction, ResetAction, SetAction } from './refs.ts'
import type { Shortcuts } from './refs.ts'

export const reloadOnSettings = true

export default function shortcuts() {
  return defineExtension({ name: 'shortcuts' })
}

function stored(settings: JsonObject): JsonObject {
  const value = settings.shortcuts === undefined ? {} : settings.shortcuts
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('"shortcuts" in ~/.ultimate/settings.json must be an object')
  return value
}

const modifiers = new Set([
  'mod',
  'ctrl',
  'control',
  'alt',
  'option',
  'opt',
  'shift',
  'meta',
  'cmd',
  'command',
])

const keyNames = new Set([
  'backspace',
  'delete',
  'del',
  'enter',
  'return',
  'escape',
  'esc',
  'tab',
  'space',
  'up',
  'down',
  'left',
  'right',
  'arrowup',
  'arrowdown',
  'arrowleft',
  'arrowright',
  'home',
  'end',
  'pageup',
  'pagedown',
  'insert',
  ...Array.from({ length: 24 }, (_, index) => `f${index + 1}`),
])

const keysProblem = (keys: string) => {
  const parts = keys.split('+')
  const key = parts.pop()!
  if (
    !key ||
    modifiers.has(key.toLowerCase()) ||
    parts.some((part) => !modifiers.has(part.toLowerCase()))
  )
    return 'keys must be modifiers (mod, ctrl, alt, shift, meta) and one key, such as mod+shift+j, or null to turn it off'
  if (key.length > 1 && !keyNames.has(key.toLowerCase()))
    return `"${key}" in ${keys} is not a key: use one character or a key name (${[...keyNames].filter((name) => !/^f\d/.test(name)).join(', ')}, f1–f24)`
  return undefined
}

const usable = (value: JsonObject): Shortcuts =>
  Object.fromEntries(
    Object.entries(value).flatMap(([id, keys]): [string, string | null][] =>
      keys === null
        ? [[id, null]]
        : typeof keys === 'string' && !keysProblem(keys.trim())
          ? [[id, keys.trim()]]
          : [],
    ),
  )

async function change(userHome: string, modify: (map: JsonObject) => void) {
  let next: JsonObject = {}
  await updateSettings(userSettingsPath(userHome), (settings) => {
    next = { ...stored(settings) }
    modify(next)
    settings.shortcuts = next
  })
  return usable(next)
}

const commandId = (value: unknown) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error('id must be a command id')
  return value.trim()
}

export const actions: Record<string, ExtensionAction> = {
  list: implementAction(ListAction, async (_args, { host }) =>
    usable(stored(await readSettings(userSettingsPath(host.userHome)))),
  ),
  set: implementAction(SetAction, async (args, { host }) => {
    const input = args as { id?: unknown; keys?: unknown } | null
    const id = commandId(input?.id)
    const keys = input?.keys
    const trimmed = typeof keys === 'string' ? keys.trim() : ''
    const problem = keys === null ? undefined : keysProblem(trimmed)
    if (problem) throw new Error(problem)
    return change(host.userHome, (map) => {
      map[id] = keys === null ? null : trimmed
    })
  }),
  reset: implementAction(ResetAction, async (args, { host }) => {
    const input = args as { id?: unknown } | null
    const fields =
      input && typeof input === 'object' && !Array.isArray(input) ? Object.keys(input) : undefined
    if (!fields || fields.some((field) => field !== 'id'))
      throw new Error('reset takes {} for every command or { id } for one')
    if (fields.length === 0)
      return change(host.userHome, (map) => {
        for (const id of Object.keys(usable(map))) delete map[id]
      })
    const id = commandId(input?.id)
    return change(host.userHome, (map) => {
      delete map[id]
    })
  }),
}
