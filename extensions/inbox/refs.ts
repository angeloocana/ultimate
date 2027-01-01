/** The inbox in the browser: what waits on the user and @ultimate beside the open questions. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'
import { defineEvent } from '../../shared/events.ts'
import type { SubmitRequest } from '../../shared/protocol.ts'

/** How much a to-do matters; an item without one counts as normal. */
export type Priority = 'high' | 'normal' | 'low'
/**
 * One inbox item: a to-do, a server notice or a failed run. `done` is when it was ticked or dismissed, epoch ms;
 * absent while it is open. `conversation` is the one it is about: the failed run's, or the branch that carries a
 * to-do's work, set explicitly and never read from the text.
 */
export type Item = {
  id: number
  kind: 'todo' | 'notice' | 'failure'
  text: string
  owner: 'user' | 'ultimate'
  /** When it was added, epoch ms. */
  at: number
  conversation?: ConversationId
  /** The decision authorizing this outcome, recorded by @ultimate. No reference means no approval. */
  approved?: { conversation: number; entry: number }
  /** What must happen before this work can proceed, even if already approved. */
  hold?: string
  done?: number
  priority?: Priority
  /** Local calendar date (YYYY-MM-DD), without a time or zone. */
  due?: string
}
/** `{ next, items }` on conversation 1: every open item, the last 50 done to-dos and the last 50 dismissed notices and failures, oldest first. */
export const InboxDoc = docRef<{ next: number; items: Item[] }>('todos')

type Details = Pick<Item, 'priority' | 'due' | 'conversation'>
/**
 * `{ text, owner, key?, priority?, due?, conversation? }` → the new to-do. @ultimate uses its `todo` tool, server code `append`. `key` makes a retry
 * safe: a key among the newest 500 returns the to-do it first filed instead of adding another.
 */
export const AddAction = actionRef<
  { text: string; owner: Item['owner']; key?: string } & Details,
  Item
>('inbox', 'add')
/**
 * `{ id, text?, priority?, due?, conversation? }` → the changed open to-do. A field left out stays as it is; `null`
 * clears `due` or `conversation`.
 */
export const UpdateAction = actionRef<
  {
    id: number
    text?: string
    priority?: Priority
    due?: string | null
    conversation?: ConversationId | null
  },
  Item
>('inbox', 'update')
/** `{ id }` → the item, ticked or dismissed. */
export const DoneAction = actionRef<{ id: number }, Item>('inbox', 'done')
/** `{ id }` → the to-do, open again. */
export const ReopenAction = actionRef<{ id: number }, Item>('inbox', 'reopen')

/**
 * A run failed and was reported; the inbox keeps it as a failure item. `owner` is 'user' when no agent was told of
 * it (@ultimate's own failed run), else 'ultimate'. Emit it in the commit that records the report.
 */
export const RunFailed = defineEvent<{
  conversation: ConversationId
  text: string
  owner: 'user' | 'ultimate'
}>('inbox.failed')

/** The latest prompt sent about an inbox item: who got it, as which input, and when (epoch ms). */
export type FollowUpReceipt = { to: ConversationId; submissionId: number; at: number }
/** The latest receipt per item key, on conversation 1, recorded in the commit that admits the prompt. */
export const FollowUpsDoc = docRef<{ items: Record<string, FollowUpReceipt> }>('inbox.follow-ups')
/** `{ item, text, images? }` on the receiving conversation → the receipt: queues the prompt behind its current run. */
export const SubmitFollowUpAction = actionRef<
  { item: string; text: string; images?: SubmitRequest['images'] },
  FollowUpReceipt
>('inbox', 'submitFollowUp')
/** `{ submissionId }` on the receiving conversation → whether that prompt got its reply. */
export const FollowUpStatusAction = actionRef<
  { submissionId: number },
  { status: 'pending' | 'replied' | 'no-reply' }
>('inbox', 'followUpStatus')
