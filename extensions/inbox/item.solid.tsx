import {
  AppWindow,
  Bot,
  Check,
  CircleAlert,
  Info,
  ListTodo,
  MessageCircleQuestionMark,
  Pencil,
} from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import type { JSX } from '@solidjs/web'
import { createSignal, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  cn,
  errorMessage,
  events,
  Provided,
  showSurface,
  switchConversation,
} from '@/sdk/solid'
import type { Look, Row } from './items.web.ts'
import { TodoActions } from './points.web.ts'
import { DoneAction } from './refs.ts'
import type { Item } from './refs.ts'

const todoPrompt = (item: Item) =>
  `${item.owner === 'user' ? 'Help me with' : 'Work on'} to-do #${item.id}: ${item.text}`

const doneWord = { todo: 'Done', notice: 'Dismiss', failure: 'Dismiss' }

export const looks: Record<Look, { icon: typeof Info; tone: string; rule: string; word: string }> =
  {
    question: {
      icon: MessageCircleQuestionMark,
      tone: 'text-brand',
      rule: 'border-l-brand/50',
      word: 'question',
    },
    preview: {
      icon: AppWindow,
      tone: 'text-brand',
      rule: 'border-l-brand/50',
      word: 'preview',
    },
    notice: {
      icon: Info,
      tone: 'text-warning',
      rule: 'border-l-warning/60',
      word: 'notice',
    },
    failure: {
      icon: CircleAlert,
      tone: 'text-destructive',
      rule: 'border-l-destructive/60',
      word: 'run failed',
    },
    todo: {
      icon: ListTodo,
      tone: 'text-brand',
      rule: 'border-l-brand/50',
      word: 'to-do · you',
    },
    delegated: {
      icon: Bot,
      tone: 'text-muted-foreground',
      rule: 'border-l-border',
      word: 'to-do · @ultimate',
    },
  }

export function openBranch({
  conversation,
  message,
  call,
}: Pick<Row, 'conversation' | 'message' | 'call'>) {
  if (conversation === undefined) return
  if (call !== undefined) events.emit('messages:open', { conversation, call })
  else if (message !== undefined) events.emit('messages:open', { conversation, message })
  showSurface('agent')
  switchConversation(conversation)
}

export function LookIcon(props: { look: Look | undefined; class?: string }) {
  return (
    <Show when={props.look}>
      {(look) => (
        <Dynamic
          aria-hidden="true"
          class={cn('size-3.5 shrink-0', looks[look()].tone, props.class)}
          component={looks[look()].icon}
        />
      )}
    </Show>
  )
}

export function attempts() {
  const [error, setError] = createSignal<string>()
  const attempt = (action: Promise<unknown>) => {
    setError(undefined)
    return action.then(
      () => true,
      (cause: unknown) => {
        setError(errorMessage(cause))
        return false
      },
    )
  }
  return { error, attempt }
}

export function Failure(props: { error: string | undefined }) {
  return (
    <Show when={props.error}>
      <p role="alert" class="w-full font-mono text-[0.6875rem] break-words text-error">
        {props.error}
      </p>
    </Show>
  )
}

export function ItemActions(props: { item: Item; onEdit?: () => void; children?: JSX.Element }) {
  const { error, attempt } = attempts()
  return (
    <div class="flex flex-wrap items-center gap-2" data-inbox-actions={props.item.id}>
      <Button
        aria-label={`${doneWord[props.item.kind]} #${props.item.id}: ${props.item.text}`}
        onClick={() => attempt(api.action(DoneAction, { id: props.item.id }))}
        size="sm"
        variant="outline"
      >
        <Check class="size-3.5" /> {doneWord[props.item.kind]}
      </Button>
      <Show when={props.item.kind === 'todo'}>
        <Show when={props.onEdit}>
          {(edit) => (
            <Button
              aria-label={`Edit #${props.item.id}`}
              class="text-muted-foreground"
              onClick={() => edit()()}
              size="sm"
              variant="ghost"
            >
              <Pencil class="size-3.5" /> Edit
            </Button>
          )}
        </Show>
        <Provided
          point={TodoActions}
          input={{ item: props.item, prompt: todoPrompt(props.item), run: attempt }}
        />
      </Show>
      <span class="ml-auto empty:hidden">{props.children}</span>
      <Failure error={error()} />
    </div>
  )
}
