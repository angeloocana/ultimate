import { X } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import type { Accessor } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Input, Textarea } from '@/components/ui/input.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { api, useUiState, writerNow, writingAs } from '@/sdk/solid'
import { dueStatus, localDay } from '../../lib/calendar-day.shared.ts'
import { StandingAction } from '../subagents/refs.ts'
import { FollowUp } from './follow-up.solid.tsx'
import { attempts, Failure } from './item.solid.tsx'
import { dueTone, dueWords, SELECTED } from './items.web.ts'
import type { Selection } from './items.web.ts'
import { UpdateAction } from './refs.ts'
import type { Item, Priority } from './refs.ts'

const priorities = ['low', 'normal', 'high'] as const satisfies readonly Priority[]

export function PriorityControl(props: {
  label: string
  value: Priority
  onChange: (priority: Priority) => void
  class?: string
}) {
  return (
    <SegmentedControl
      aria-label={props.label}
      bind={[() => props.value, (priority) => props.onChange(priority)]}
      class={props.class}
    >
      <For each={priorities}>
        {(priority) => (
          <SegmentedControlItem class="max-md:h-9 max-md:px-2.5" value={priority}>
            {priority}
          </SegmentedControlItem>
        )}
      </For>
    </SegmentedControl>
  )
}

export function DueControl(props: {
  label: string
  value: string
  now: number
  onChange: (due: string) => void
}) {
  let typing = false
  const [typed, setTyped] = createSignal<string>()
  const commitTyped = () => {
    const due = typed()
    typing = false
    setTyped(undefined)
    if (due !== undefined && due !== props.value) props.onChange(due)
  }
  const today = () => localDay(props.now)
  return (
    <span class="flex min-w-0 items-center gap-1.5 font-mono text-[0.6875rem] text-muted-foreground">
      due
      <Input
        aria-label={props.label}
        class="w-36 max-md:h-9"
        onBlur={commitTyped}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === 'Enter') commitTyped()
          else typing = true
        }}
        onPointerDown={commitTyped}
        onValueChange={(due, details) => {
          const field = details.event?.target
          if (field instanceof HTMLInputElement && field.validity.badInput) return
          if (typing && details.source !== 'agent') setTyped(due)
          else props.onChange(due)
        }}
        type="date"
        value={typed() ?? props.value}
      />
      <Show when={props.value}>
        {(due) => (
          <>
            <Button
              aria-label={`Clear ${props.label}`}
              class="text-muted-foreground max-md:size-9"
              onClick={() => props.onChange('')}
              size="icon-xs"
              variant="ghost"
            >
              <X class="size-3.5" />
            </Button>
            <Show when={dueStatus(due(), today())}>
              <span class={dueTone(due(), today())}>{dueWords(due(), today())}</span>
            </Show>
          </>
        )}
      </Show>
    </span>
  )
}

function useSavedField<T extends string>(
  stored: Accessor<T>,
  save: (value: T) => Promise<boolean>,
): [Accessor<T>, (next: T) => void] {
  const settled = createMemo(stored)
  const [value, setValue] = createSignal<T>(() => settled())
  let latest = 0
  let queue: Promise<unknown> = Promise.resolve()
  const change = (chosen: T) => {
    const who = writerNow()
    const turn = ++latest
    setValue(() => chosen)
    queue = queue.then(async () => {
      if (turn !== latest) return
      const saved = await writingAs(who, () => save(chosen))
      if (!saved && turn === latest) setValue(() => settled())
    })
  }
  return [value, change]
}

export function useKeepShown(item: Accessor<Item>) {
  const [, setSelected] = useUiState<Selection>(SELECTED, null)
  return () => setSelected({ key: `todo:${item().id}`, at: item().at, open: true })
}

export function TodoDetails(props: { item: Item; now: number }) {
  const { error, attempt } = attempts()
  const keepShown = useKeepShown(() => props.item)
  const update = (change: { priority?: Priority; due?: string | null }) =>
    attempt(api.action(UpdateAction, { id: props.item.id, ...change }))
  const keeping =
    <T extends string>(change: (next: T) => void) =>
    (next: T) => {
      keepShown()
      change(next)
    }
  const [priority, setPriority] = useSavedField<Priority>(
    () => props.item.priority ?? 'normal',
    (next) => update({ priority: next }),
  )
  const [due, setDue] = useSavedField<string>(
    () => props.item.due ?? '',
    (next) => update({ due: next || null }),
  )
  return (
    <div
      class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border/60 px-3 py-2"
      data-todo-details={props.item.id}
    >
      <PriorityControl
        label={`Priority of #${props.item.id}`}
        onChange={keeping(setPriority)}
        value={priority()}
      />
      <DueControl
        label={`Due date of #${props.item.id}`}
        now={props.now}
        onChange={keeping(setDue)}
        value={due()}
      />
      <Failure error={error()} />
    </div>
  )
}

export function TodoText(props: { item: Item; close: () => void }) {
  const { error, attempt } = attempts()
  const [draft, setDraft] = createSignal<string>()
  const text = () => draft() ?? props.item.text
  const save = async () => {
    const { item, close } = props
    const next = text().trim()
    if (
      next === item.text ||
      (await attempt(api.action(UpdateAction, { id: item.id, text: next })))
    )
      close()
  }
  return (
    <Form class="grid gap-2 px-3 py-3">
      <Textarea
        aria-label={`Text of #${props.item.id}`}
        autoResize
        class="min-h-16 resize-none text-[0.9375rem]"
        maxlength={300}
        onValueChange={setDraft}
        submitShortcut="mod+enter"
        value={text()}
      />
      <div class="flex items-center gap-2">
        <Button disabled={!text().trim()} onClick={save} size="sm" type="submit" variant="outline">
          Save text
        </Button>
        <Button
          class="text-muted-foreground"
          onClick={() => props.close()}
          size="sm"
          variant="ghost"
        >
          Cancel
        </Button>
      </div>
      <Failure error={error()} />
    </Form>
  )
}

export function TodoFollowUp(props: { item: Item }) {
  const mine = () => props.item.owner === 'user'
  return (
    <FollowUp
      at={props.item.at}
      context={`${mine() ? 'About my' : 'Work on your'} to-do #${props.item.id}: ${props.item.text}`}
      item={`todo:${props.item.id}`}
      label="@ultimate"
      placeholder={mine() ? 'Ask @ultimate about this to-do…' : 'Tell @ultimate how to start…'}
      to={() => api.action(StandingAction, { name: 'ultimate' })}
    />
  )
}
