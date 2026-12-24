/** To-dos in the browser: the project's short list of open loops, each owned by the user or @ultimate. Browser-safe. */
import { actionRef, docRef } from '../../shared/extension-api.ts'

export type TodoPriority = 'high' | 'normal' | 'low'

/** One to-do. `done` is when it was ticked, epoch ms; absent while it is open. */
export type Todo = {
  id: number
  text: string
  owner: 'user' | 'ultimate'
  /** When it was added, epoch ms. */
  at: number
  done?: number
  /** Absent means normal priority. */
  priority?: TodoPriority
  /** Local calendar date (YYYY-MM-DD), without a time or zone. */
  due?: string
  /** The conversation that carries this to-do's work, set explicitly; never read from the text. */
  conversation?: number
}
/** `{ next, items }` on conversation 1: every open to-do and the last 50 done ones, oldest first. */
export const TodosDoc = docRef<{ next: number; items: Todo[] }>('todos')

export type AddTodoArgs = Pick<Todo, 'text' | 'owner' | 'priority' | 'due' | 'conversation'> & {
  key?: string
}
export type UpdateTodoArgs = Pick<Todo, 'id' | 'priority'> & {
  text?: string
  due?: string | null
  conversation?: number | null
}

/**
 * `{ text, owner, key?, priority?, due?, conversation? }` → the new to-do, or the one `key` already added. User-only;
 * @ultimate uses its `todo` tool, server code `TodosApi`.
 */
export const AddAction = actionRef<AddTodoArgs, Todo>('todos', 'add')
/**
 * `{ id, text?, priority?, due?, conversation? }` → the updated to-do. Omit a field to keep it; `due: null` or
 * `conversation: null` clears it. User-only.
 */
export const UpdateAction = actionRef<UpdateTodoArgs, Todo>('todos', 'update')
/** `{ id }` → the to-do, ticked. User-only. */
export const DoneAction = actionRef<{ id: number }, Todo>('todos', 'done')
/** `{ id }` → the to-do, open again. User-only. */
export const ReopenAction = actionRef<{ id: number }, Todo>('todos', 'reopen')
