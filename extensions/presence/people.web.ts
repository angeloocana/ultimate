import type { JsonValue } from '@earendil-works/chord/json'
import { sliceWhole } from '../../lib/format.shared.ts'
import { hashText } from '../../lib/hash.shared.ts'
import { isObject } from '../../lib/object.shared.ts'
import type { PresentPage } from '../../shared/protocol.ts'
import { viewerUiKey } from '../../shared/protocol.ts'

export type Person = {
  key: string
  name: string
  login?: string
  initials: string
  hue: number
  visible: boolean
  surface?: { id: string; title: string }
  conversation: number
}

export function initialsOf(name: string) {
  const words = name
    .split('@')[0]
    .split(/[\s._+-]+/)
    .filter(Boolean)
  const letters =
    words.length > 1
      ? sliceWhole(words[0], 1) + sliceWhole(words[1], 1)
      : sliceWhole(words[0] ?? '?', 2)
  return letters.toUpperCase()
}

const named = (name: string) => ({ name, initials: initialsOf(name) })

export function othersOf(
  pages: readonly PresentPage[],
  shared: Readonly<Record<string, JsonValue>> | undefined,
  own: string | undefined,
  machineUser: string,
  root: number,
): Person[] {
  const byView = new Map<string, Person>()
  for (const page of pages) {
    if (page.viewer === own) continue
    const key = page.viewer ?? ''
    const known = byView.get(key)
    if (known) {
      known.visible ||= page.visible
      if (!known.login && page.login) Object.assign(known, named(page.login), { login: page.login })
      continue
    }
    const read = (name: string) =>
      shared?.[page.viewer ? viewerUiKey(page.viewer, `shell.${name}`) : `shell.${name}`]
    const shown = read('shownSurface')
    const surface =
      isObject(shown) && typeof shown.id === 'string'
        ? { id: shown.id, title: typeof shown.title === 'string' ? shown.title : shown.id }
        : undefined
    const conversation = read('conversation')
    byView.set(key, {
      key,
      ...named(page.login ?? (page.viewer || machineUser)),
      ...(page.login ? { login: page.login } : {}),
      hue: hashText(key) % 360,
      visible: page.visible,
      ...(surface ? { surface } : {}),
      conversation: typeof conversation === 'number' ? conversation : root,
    })
  }
  return [...byView.values()].toSorted((a, b) => a.name.localeCompare(b.name))
}
