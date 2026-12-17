import { Briefcase } from '@lucide/solid'
import { For, Show, createMemo } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Header,
  ROOT,
  Sidebar,
  cn,
  events,
  formatAgo,
  formatTime,
  notify,
  showSurface,
  switchConversation,
  useDocOf,
  useNow,
} from '@/sdk/solid'
import { useOpenAutomation } from '../automations/ui.solid.tsx'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { StandingDoc } from '../subagents/refs.ts'
import { useWork } from './data.solid.tsx'
import { SECTIONS, sectionTitle } from './items.web.ts'
import type { Item, Section } from './items.web.ts'

const tagClass = 'shrink-0 rounded border border-border/70 px-1 font-mono text-[10px] leading-4'
const amber = 'text-amber-700 dark:text-amber-300'
const day = new Intl.DateTimeFormat([], { weekday: 'short', day: 'numeric', month: 'short' })

function when(at: number, now: number) {
  const today = new Date(now).toDateString() === new Date(at).toDateString()
  return today ? formatTime(at) : `${day.format(at)} ${formatTime(at)}`
}

function useOpen() {
  const standing = useDocOf(() => ROOT, StandingDoc)
  const openAutomation = useOpenAutomation()
  return (item: Item) => {
    if (item.question !== undefined) {
      events.emit('inbox:open', { key: `message:${item.question}` })
      return
    }
    if (item.automation !== undefined) {
      openAutomation(item.automation, () => standing()?.ultimate)
      return
    }
    const id = item.conversation ?? standing()?.ultimate
    if (id === undefined) {
      notify({
        level: 'error',
        message: '@ultimate has not started yet: open it from the sidebar, then try again.',
      })
      return
    }
    showSurface('agent')
    switchConversation(id)
  }
}

const target = (item: Item) =>
  item.question !== undefined
    ? 'in Inbox'
    : item.kind === 'automation'
      ? 'in Automations'
      : item.conversation !== undefined
        ? `#${item.conversation}`
        : '@ultimate'

function Row(props: { item: Item; now: number; open: (item: Item) => void }) {
  return (
    <Button
      aria-label={`Open ${props.item.title} (${target(props.item)})`}
      class="flex w-full flex-col items-stretch gap-1 px-3 py-2.5 text-left focus-visible:ring-1"
      data-work-row={props.item.key}
      onClick={() => props.open(props.item)}
      size={null}
      variant={null}
    >
      <span class="flex min-w-0 items-center gap-2">
        <Show
          when={props.item.conversation}
          fallback={
            <span class="truncate font-mono text-[10.5px] text-muted-foreground/70">
              {props.item.kind === 'todo'
                ? `@ultimate · to-do ${props.item.todos[0]}`
                : props.item.kind}
            </span>
          }
        >
          {(id) => (
            <ConversationRef
              class="overflow-hidden font-mono text-[10.5px] text-muted-foreground/70"
              id={id()}
            />
          )}
        </Show>
        <span class="ml-auto flex shrink-0 items-center gap-1">
          <Show when={props.item.kind === 'branch' && props.item.todos.length}>
            <span class={cn(tagClass, 'text-muted-foreground')}>
              to-do {props.item.todos.join(', ')}
            </span>
          </Show>
          <Show when={props.item.priority}>
            {(priority) => (
              <span
                class={cn(
                  tagClass,
                  'capitalize',
                  priority() === 'high' ? amber : 'text-muted-foreground',
                )}
              >
                <span class="sr-only">Priority: </span>
                {priority()}
              </span>
            )}
          </Show>
        </span>
      </span>
      <span class="line-clamp-2 text-[13px] font-medium break-words text-foreground">
        {props.item.title}
      </span>
      <span class="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12px] font-normal text-muted-foreground">
        <span class={cn(props.item.reason.includes('No scheduled check') && amber)}>
          {props.item.reason}
        </span>
        <Show
          when={props.item.next}
          fallback={
            <Show when={props.item.section !== 'scheduled'}>
              <span class="font-mono text-[11px] text-muted-foreground/70">
                {formatAgo(props.item.at, props.now)}
              </span>
            </Show>
          }
        >
          {(next) => (
            <span class="font-mono text-[11px] tabular-nums">
              · {next().label} ·{' '}
              <time datetime={new Date(next().at).toISOString()}>{when(next().at, props.now)}</time>
            </span>
          )}
        </Show>
      </span>
    </Button>
  )
}

function Group(props: {
  section: Section
  items: readonly Item[]
  now: number
  open: (item: Item) => void
}) {
  return (
    <section aria-label={sectionTitle[props.section]} data-work-section={props.section}>
      <h2 class="section-label px-3 pt-4 pb-1">
        {sectionTitle[props.section]} · {props.items.length}
      </h2>
      <For each={props.items} keyed={(item) => item.key}>
        {(item) => <Row item={item()} now={props.now} open={props.open} />}
      </For>
    </section>
  )
}

export function Work() {
  const work = useWork()
  const now = useNow(60_000)
  const open = useOpen()
  const groups = createMemo(() =>
    SECTIONS.map((section) => ({
      section,
      items: work.items().filter((item) => item.section === section),
    })).filter((group) => group.items.length > 0),
  )
  return (
    <div class="flex min-h-0 flex-1">
      <Sidebar />
      <main class="flex min-w-0 flex-1 flex-col">
        <Header>
          <span class="flex shrink-0 items-center gap-2 text-[13px] font-medium">
            <Briefcase class="size-4 text-muted-foreground" />
            Work
          </span>
        </Header>
        <div class="min-h-0 flex-1 overflow-y-auto" data-work-list>
          <div class="mx-auto w-full max-w-3xl px-2 pb-6">
            <div class="flex items-center justify-between px-3 pt-4">
              <span class="section-label">Read-only · from live state</span>
              <span class="section-label">priority first</span>
            </div>
            <Show
              when={work.ready()}
              fallback={<p class="px-3 py-6 text-[13px] text-muted-foreground">Loading…</p>}
            >
              <Show
                when={groups().length > 0}
                fallback={
                  <p class="px-3 py-6 text-[13px] text-muted-foreground">
                    Nothing running or pending.
                  </p>
                }
              >
                <For each={groups()} keyed={(group) => group.section}>
                  {(group) => (
                    <Group
                      items={group().items}
                      now={now()}
                      section={group().section}
                      open={open}
                    />
                  )}
                </For>
              </Show>
            </Show>
          </div>
        </div>
      </main>
    </div>
  )
}
