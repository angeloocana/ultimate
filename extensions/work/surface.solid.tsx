import { Briefcase, ChevronDown, ChevronRight, RefreshCw } from '@lucide/solid'
import { For, Show, createMemo, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import { Header, Sidebar, cn, formatAgo, formatTime, useNow } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { ProjectSwatch } from '../sidebar/ui.solid.tsx'
import { useWork } from './data.solid.tsx'
import { SECTIONS, sectionTitle } from './items.web.ts'
import type { Item, Section } from './items.web.ts'
import { useOpen } from './open.solid.tsx'

const amber = 'text-amber-700 dark:text-amber-300'
const day = new Intl.DateTimeFormat([], { weekday: 'short', day: 'numeric', month: 'short' })

function when(at: number, now: number) {
  const today = new Date(now).toDateString() === new Date(at).toDateString()
  return today ? formatTime(at) : `${day.format(at)} ${formatTime(at)}`
}

const Dot = () => (
  <span aria-hidden="true" class="text-muted-foreground/50">
    ·
  </span>
)

const ALL = 'all'
const HERE = 'here'
const PLAN: readonly Section[] = ['next', 'hold', 'ideas']
const urlOf = (item: Item) => item.project?.url ?? HERE

type Project = { url: string; name: string; label: string; family: string[] }

const ProjectLabel = (props: { project: Project }) => (
  <>
    <ProjectSwatch
      class="h-3 w-1 rounded-full"
      family={props.project.family}
      folder={props.project.name}
    />
    <span class="truncate">{props.project.label}</span>
  </>
)

const target = (item: Item) =>
  item.question !== undefined
    ? 'in Inbox'
    : item.kind === 'automation'
      ? 'in Automations'
      : item.conversation !== undefined
        ? `#${item.conversation}`
        : `to-do ${item.todos[0]}`

function Row(props: { item: Item; now: number; open: (item: Item) => void; project?: Project }) {
  return (
    <Button
      aria-label={`Open ${props.item.place ? `${props.item.place}. ` : ''}${props.item.title} (${props.project ? `${props.project.label} ` : ''}${target(props.item)})`}
      class={cn(
        'flex w-full flex-col items-stretch gap-1 px-3 py-2.5 text-left font-normal hover:bg-accent/40 focus-visible:ring-1',
        props.item.place && 'pl-9',
      )}
      data-work-row={props.item.key}
      onClick={() => props.open(props.item)}
      size={null}
      variant={null}
    >
      <span class="flex min-w-0 items-center gap-1.5 font-mono text-[0.6563rem] text-muted-foreground">
        <Show
          when={props.item.conversation}
          fallback={
            <>
              <Show when={props.project} fallback={props.item.kind === 'todo' && '@ultimate'}>
                {(project) => <ProjectLabel project={project()} />}
              </Show>
              <Show when={props.item.kind === 'todo'} fallback={props.item.kind}>
                <Dot />
                <span class="shrink-0">to-do {props.item.todos[0]}</span>
              </Show>
            </>
          }
        >
          {(id) => <ConversationRef class="min-w-0 text-muted-foreground/80" id={id()} />}
        </Show>
        <Show when={props.item.kind === 'branch' && props.item.todos.length}>
          <Dot />
          <span class="shrink-0">to-do {props.item.todos.join(', ')}</span>
        </Show>
        <Show when={props.item.priority}>
          {(priority) => (
            <>
              <Dot />
              <span class={cn('shrink-0', priority() === 'high' && amber)}>
                {priority()}
                <span class="sr-only"> priority</span>
              </span>
            </>
          )}
        </Show>
      </span>
      <span class="relative text-[0.8125rem] font-medium break-words whitespace-normal text-foreground">
        <Show when={props.item.place}>
          <span class="absolute -left-6 font-mono font-normal text-muted-foreground tabular-nums">
            {props.item.place}
          </span>
        </Show>
        <span class="line-clamp-3">{props.item.title}</span>
      </span>
      <span class="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[0.75rem] font-normal text-muted-foreground">
        <span
          class={cn(
            'min-w-0 wrap-anywhere whitespace-normal',
            props.item.reason.includes('No scheduled check') && amber,
          )}
        >
          {props.item.reason}
        </span>
        <Show
          when={props.item.next}
          fallback={
            <Show when={props.item.section !== 'scheduled'}>
              <span class="font-mono text-[0.6875rem] text-muted-foreground/70">
                {formatAgo(props.item.at, props.now)}
              </span>
            </Show>
          }
        >
          {(next) => (
            <span class="font-mono text-[0.6875rem] tabular-nums">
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
  project: (item: Item) => Project | undefined
}) {
  const heading = () => `${sectionTitle[props.section]} · ${props.items.length}`
  const rows = () => (
    <For
      each={props.items}
      fallback={
        <p class="px-3 py-2 text-[0.8125rem] text-muted-foreground">
          No approved outcomes in Next.
        </p>
      }
      keyed={(item) => item.key}
    >
      {(item) => (
        <Row item={item()} now={props.now} open={props.open} project={props.project(item())} />
      )}
    </For>
  )
  return (
    <section aria-label={sectionTitle[props.section]} data-work-section={props.section}>
      <Show
        when={props.section === 'ideas'}
        fallback={
          <>
            <h2 class="section-label px-3 pt-4 pb-1">{heading()}</h2>
            {rows()}
          </>
        }
      >
        <Collapsible>
          <h2 class="pt-2">
            <CollapsibleTrigger class="group/ideas flex w-full items-center gap-1.5 px-3 py-2 section-label outline-none hover:text-foreground focus-visible:ring-1 max-md:min-h-11">
              {heading()}
              <ChevronRight class="size-3 transition-transform group-data-open/ideas:rotate-90" />
            </CollapsibleTrigger>
          </h2>
          <CollapsibleContent>{rows()}</CollapsibleContent>
        </Collapsible>
      </Show>
    </section>
  )
}

export function Work() {
  const work = useWork()
  const now = useNow(60_000)
  const open = useOpen()
  const [picked, setPicked] = createSignal(ALL)
  const plans = () => work.other()?.plans()
  const shared = () => work.other()?.failed() || !!plans()?.length
  const projects = createMemo((): Project[] => {
    const all = [{ url: HERE, name: work.here() }, ...(plans() ?? []).map((plan) => plan.project)]
    const family = all.map(({ name }) => name)
    return all.map(({ url, name }) => {
      const repeated = family.indexOf(name) !== family.lastIndexOf(name)
      const suffix = url === HERE ? '(here)' : `:${new URL(url).port}`
      return { url, name, label: repeated ? `${name} ${suffix}` : name, family }
    })
  })
  const find = (url: string) => projects().find((project) => project.url === url)
  const chosen = () => find(picked())
  const inChosen = (url: string) => !chosen() || chosen()?.url === url
  const problem = () => {
    if (work.other()?.failed()) return 'Could not read other projects’ plans'
    const missing = plans()?.filter((plan) => 'unavailable' in plan && inChosen(plan.project.url))
    const names = missing?.map((plan) => find(plan.project.url)?.label).join(', ')
    return names && `Plan unavailable: ${names}`
  }
  const complete = () => !problem() && (!work.other() || !!plans())
  const groups = createMemo(() => {
    const items = work.items().filter((item) => item.kind !== 'todo' || inChosen(urlOf(item)))
    return SECTIONS.map((section) => ({
      section,
      items: items.filter((item) => item.section === section),
    })).filter(
      (group) =>
        group.items.length > 0 ||
        (group.section === 'next' && complete() && (work.items().length > 0 || shared())),
    )
  })
  const summary = () => (shared() ? 'Read-only · priority first' : 'Read-only · from live state')
  const firstLive = () => groups().find(({ section }) => !PLAN.includes(section))?.section
  return (
    <div class="flex min-h-0 flex-1">
      <Sidebar />
      <main class="flex min-w-0 flex-1 flex-col">
        <Header>
          <span class="flex shrink-0 items-center gap-2 text-[0.8125rem] font-medium">
            <Briefcase class="size-4 text-muted-foreground" />
            Work
          </span>
        </Header>
        <div class="min-h-0 flex-1 overflow-y-auto" data-private data-work-list>
          <div class="mx-auto w-full max-w-3xl px-2 pb-6">
            <div class="flex items-center justify-between gap-2 px-3 pt-4">
              <output class="section-label">
                {work.other()?.loading() ? 'Reading other projects…' : summary()}
              </output>
              <Show when={shared()} fallback={<span class="section-label">priority first</span>}>
                <div class="-my-2 -mr-2 flex min-w-0 items-center">
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      aria-label={`Filter plan: ${chosen()?.label ?? 'All projects'}`}
                      class="flex h-8 min-w-0 items-center gap-1.5 rounded-sm px-2 font-mono text-[0.6875rem] outline-none hover:bg-accent/40 focus-visible:ring-1 max-md:h-11"
                    >
                      <span class="truncate">{chosen()?.label ?? 'All projects'}</span>
                      <ChevronDown class="size-3 shrink-0 text-muted-foreground" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" data-private>
                      <DropdownMenuRadioGroup bind={[() => chosen()?.url ?? ALL, setPicked]}>
                        <DropdownMenuRadioItem closeOnSelect value={ALL}>
                          All projects
                        </DropdownMenuRadioItem>
                        <For each={projects()} keyed={(project) => project.url}>
                          {(project) => (
                            <DropdownMenuRadioItem closeOnSelect value={project().url}>
                              <ProjectLabel project={project()} />
                            </DropdownMenuRadioItem>
                          )}
                        </For>
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button
                    aria-label="Refresh plans"
                    class="size-8 text-muted-foreground max-md:size-11"
                    onClick={() => work.other()?.refresh()}
                    size="icon"
                    variant="ghost"
                  >
                    <RefreshCw class="size-3.5" />
                  </Button>
                </div>
              </Show>
            </div>
            <Show when={problem()}>
              <output class={cn('block px-3 pt-3 text-[0.75rem] wrap-anywhere', amber)}>
                {problem()}
              </output>
            </Show>
            <Show
              when={work.ready()}
              fallback={<p class="px-3 py-6 text-[0.8125rem] text-muted-foreground">Loading…</p>}
            >
              <Show
                when={groups().length > 0 || !complete()}
                fallback={
                  <p class="px-3 py-6 text-[0.8125rem] text-muted-foreground">
                    Nothing running or pending.
                  </p>
                }
              >
                <For each={groups()} keyed={(group) => group.section}>
                  {(group) => (
                    <>
                      <Show when={shared() && group().section === firstLive()}>
                        <p class="section-label mt-4 border-t border-border/70 px-3 pt-4">
                          Live activity · {work.here()} only
                        </p>
                      </Show>
                      <Group
                        items={group().items}
                        now={now()}
                        section={group().section}
                        open={open}
                        project={(item) =>
                          shared() && item.kind === 'todo' ? find(urlOf(item)) : undefined
                        }
                      />
                    </>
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
