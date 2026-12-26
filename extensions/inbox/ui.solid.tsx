/**
 * The inbox for Solid: everything that waits on the user, the points where other extensions add to it, and the box that
 * writes to an agent about an item.
 */
import { createMemo } from 'solid-js'
import { useAllProvided, ROOT, useDocOf } from '@/sdk/solid'
import { MessagesDoc } from '../messages/refs.ts'
import { emptyMessages } from '../messages/ui.solid.tsx'
import { closedItems, inboxItems, waitsOnUser } from './items.web.ts'
import { InboxItems } from './points.web.ts'
import { InboxDoc } from './refs.ts'

/**
 * The inbox, oldest first: open questions, other extensions' items and the inbox's own open items. `all` holds
 * @ultimate's to-dos too, `entries` only what waits on the user; `failures` holds the inline error card of each
 * provider that throws; `loaded` turns true once the open questions, the
 * inbox's own items and every provider's have arrived; `closed` reads what the user answered,
 * completed or dismissed, newest first.
 */
export function Waiting() {
  const log = useDocOf(() => ROOT, MessagesDoc)
  const own = useDocOf(() => ROOT, InboxDoc)
  const failures = (<span class="contents" />) as HTMLElement
  const provided = useAllProvided(InboxItems, () => null, failures)
  const messages = () => (log() ?? emptyMessages).messages
  const all = createMemo(() =>
    inboxItems(
      messages(),
      provided().filter((items) => items !== undefined),
      own()?.items,
    ),
  )
  const entries = createMemo(() => all().filter(waitsOnUser))
  const loaded = () =>
    log() !== undefined && own() !== undefined && provided().every((items) => items !== undefined)
  const closed = () => closedItems(messages(), own()?.items)
  return { all, entries, closed, failures, loaded }
}
/**
 * Every provider's waiting items, merged on the inbox and its counters. A provider returns undefined until its items are
 * loaded and an empty array when none wait.
 */
export { InboxItems } from './points.web.ts'
/**
 * A waiting item, whose unique key selects it from `?inbox=<key>` or `inbox:open { key }`; `at` is when it started
 * waiting, in epoch milliseconds. `due` is a local calendar date (YYYY-MM-DD); with `priority` it orders the list as for
 * a to-do. A function `pane` renders only when the item is shown.
 */
export type { InboxItem } from './points.web.ts'
/**
 * Extra buttons beside a to-do's own actions. A provider gets the `item`, the `prompt` that asks @ultimate to work on
 * it, and `run`, which clears the stale error and shows a rejection under the buttons.
 */
export { TodoActions } from './points.web.ts'
/** References shown under an open to-do's text (a file it names, say), given its `id` and `text`. */
export { TodoReferences } from './points.web.ts'
/**
 * An item's own prompt box: sends `context` and what the user writes to `to` as a follow-up, then shows where it went
 * and whether a reply arrived. `item` is the item's key and `at` its time, which name the draft; with `ask` the box
 * stays behind a button of that label, and with `focus` it takes the keyboard focus when shown.
 */
export { FollowUp } from './follow-up.solid.tsx'
/** A question's title as plain text, as its inbox row shows it. */
export { questionTitle } from './items.web.ts'
