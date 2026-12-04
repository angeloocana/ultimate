import { join } from 'node:path'
import type { JsonObject } from '@earendil-works/pi-durable'
import { errorMessage } from './errors.shared.ts'
import { readJson, updateJson } from './json-file.ts'
import { isObject } from './object.shared.ts'

export const userSettingsPath = (userHome: string) => join(userHome, '.ultimate/settings.json')

export async function readSettings(path: string): Promise<JsonObject> {
  let value: unknown
  try {
    value = await readJson<unknown>(path, {})
  } catch (error) {
    throw new Error(`${path}: ${errorMessage(error)}`, { cause: error })
  }
  if (!isObject(value)) throw new Error(`${path}: Settings must be a JSON object`)
  return value as JsonObject
}

export async function readUserSettingsWithNotice(
  host: { userHome: string; notice(message: string): void },
  reported: Map<string, string>,
): Promise<JsonObject> {
  const path = userSettingsPath(host.userHome)
  try {
    const settings = await readSettings(path)
    reported.delete(path)
    return settings
  } catch (error) {
    const message = errorMessage(error)
    if (reported.get(path) !== message) {
      reported.set(path, message)
      host.notice(message)
    }
    return {}
  }
}

export const updateSettings = (path: string, modify: (value: JsonObject) => void) =>
  updateJson(path, readSettings, modify)

export function extensionLists(value: JsonObject) {
  const extensions = value.extensions ?? {}
  if (!isObject(extensions)) throw new Error('extensions must be a JSON object')
  for (const key of ['enable', 'disable']) {
    const names = extensions[key]
    if (
      names !== undefined &&
      (!Array.isArray(names) || names.some((name) => typeof name !== 'string'))
    )
      throw new Error(`extensions.${key} must be an array of names`)
  }
  value.extensions = extensions
  return extensions
}

export function toggleExtension(extensions: JsonObject, name: string, enabled: boolean) {
  const key = enabled ? 'enable' : 'disable'
  const opposite = enabled ? 'disable' : 'enable'
  extensions[key] = [...new Set([...((extensions[key] as string[]) ?? []), name])]
  if (extensions[opposite] !== undefined)
    extensions[opposite] = (extensions[opposite] as string[]).filter((entry) => entry !== name)
}
