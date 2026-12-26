import type { ConversationId } from '@earendil-works/pi-durable'
import type { JSX } from '@solidjs/web'
import { definePoint } from '../../web/src/sdk/types.ts'
import type { Item, Priority } from './refs.ts'

export type InboxItem = {
  key: string
  at: number
  conversation?: ConversationId
  tag: string
  title: string
  heading?: () => JSX.Element
  gist?: string
  priority?: Priority
  due?: string
  pane: JSX.Element | (() => JSX.Element)
}

export const InboxItems = definePoint<null, InboxItem[] | undefined>('inbox.items')

export const TodoReferences = definePoint<{ id: number; text: string }, JSX.Element>(
  'todos.references',
)

export const TodoActions = definePoint<
  { item: Item; prompt: string; run: (action: Promise<unknown>) => Promise<unknown> },
  JSX.Element
>('inbox.todo-actions')
