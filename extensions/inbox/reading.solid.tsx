import { ArrowLeft, ExternalLink, GitBranch, RotateCcw } from '@lucide/solid'
import { createMemo, createSignal, Show } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { api, cn, column, formatAgo, Provided, useUiState, writerNow, writingAs } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { Answers, Body, MessageImages } from '../messages/ui.solid.tsx'
import type { JSX } from '@solidjs/web'
import {
  amber,
  asOneParagraph,
  closedWords,
  late,
  lead,
  linkingObsidian,
  lookOf,
  previewUrl,
  questionContext,
  SELECTED,
  sectionOf,
  senderOf,
  since,
  tagOf,
  titleOf,
  toRow,
  UNLOADED,
} from './items.web.ts'
import { PastQuestion } from './history.solid.tsx'
import { FollowUp } from './follow-up.solid.tsx'
import { attempts, Failure, ItemActions, LookIcon, looks, openBranch } from './item.solid.tsx'
import type { Entry, Look, Selection } from './items.web.ts'
import { TodoReferences } from './points.web.ts'
import { ReopenAction } from './refs.ts'
import type { Item } from './refs.ts'
import { TodoDetails, TodoFollowUp, TodoText, useKeepShown } from './todo.solid.tsx'

function Reopen(props: { item: Item; branch: () => JSX.Element }) {
  const { error, attempt } = attempts()
  const [, setSelected] = useUiState<Selection>(SELECTED, null)
  const reopen = async () => {
    const who = writerNow()
    const { id } = props.item
    if (await attempt(api.action(ReopenAction, { id })))
      writingAs(who, () => setSelected({ key: `todo:${id}`, at: UNLOADED, open: true }))
  }
  return (
    <div class="flex flex-wrap items-center gap-2">
      <Button
        aria-label={`Reopen #${props.item.id}: ${props.item.text}`}
        onClick={reopen}
        size="sm"
        variant="outline"
      >
        <RotateCcw class="size-3.5" /> Reopen
      </Button>
      <span class="ml-auto empty:hidden">{props.branch()}</span>
      <Failure error={error()} />
    </div>
  )
}

function OwnCard(props: {
  item: Item
  look: Look
  closed?: string
  now: number
  branch: () => JSX.Element
}) {
  const at = () => props.item.done ?? props.item.at
  const time = () => new Date(at())
  const todo = () => props.item.kind === 'todo'
  const openTodo = () => todo() && !props.closed
  const [editing, setEditing] = createSignal(false)
  const keepShown = useKeepShown(() => props.item)
  const edit = () => {
    keepShown()
    setEditing(true)
  }
  return (
    <>
      <section
        class={cn(
          'min-w-0 rounded-md border border-border border-l-2 bg-muted/20',
          props.closed ? 'border-l-border' : looks[props.look].rule,
        )}
        data-inbox-look={props.look}
      >
        <header class="flex min-w-0 items-center gap-2 border-b border-border/60 px-4 py-2 font-mono text-[0.6875rem] text-muted-foreground">
          <LookIcon look={props.look} />
          <span class="truncate">{looks[props.look].word}</span>
          <time
            class="ml-auto shrink-0 tabular-nums"
            datetime={time().toISOString()}
            title={
              props.closed
                ? `${props.closed} ${time().toLocaleString()}`
                : since(props.look, props.item.at)
            }
          >
            {props.closed && `${props.closed} `}
            {formatAgo(at(), props.now, { ago: true })}
          </time>
        </header>
        <Show
          when={openTodo() && editing()}
          fallback={
            <Markdown
              class="px-4 py-4 text-[0.9375rem] leading-6 text-foreground/90"
              text={linkingObsidian(asOneParagraph(props.item.text))}
              without={['img']}
            />
          }
        >
          <TodoText close={() => setEditing(false)} item={props.item} />
        </Show>
        <Show when={openTodo()}>
          <div class="px-4 pb-3 empty:hidden">
            <Provided input={{ id: props.item.id, text: props.item.text }} point={TodoReferences} />
          </div>
          <TodoDetails item={props.item} now={props.now} />
        </Show>
        <Show when={!props.closed || todo() || props.item.conversation !== undefined}>
          <footer class="border-t border-border/60 px-3 py-2">
            <Show
              when={!props.closed}
              fallback={
                <Show when={todo()} fallback={props.branch()}>
                  <Reopen branch={props.branch} item={props.item} />
                </Show>
              }
            >
              <ItemActions item={props.item} onEdit={todo() && !editing() ? edit : undefined}>
                {props.branch()}
              </ItemActions>
            </Show>
          </footer>
        </Show>
      </section>
      <Show when={openTodo()}>
        <div class="mt-3">
          <TodoFollowUp item={props.item} />
        </div>
      </Show>
    </>
  )
}

export function Reading(props: { entry: Entry; now: number; phone: boolean; onBack: () => void }) {
  const message = () => props.entry.message
  const text = createMemo(() => {
    const item = props.entry
    return item.message ? lead(item.message.text) : { title: titleOf(item), body: '' }
  })
  const preview = createMemo(() => message() && previewUrl(message()!.text))
  const images = createMemo(() => {
    const item = message()
    return item?.images && typeof item.from === 'number'
      ? { from: item.from, entry: item.images.entry }
      : undefined
  })
  const asker = () => {
    const from = message()?.from
    return typeof from === 'number' ? from : undefined
  }
  const sender = createMemo(() => senderOf(props.entry))
  const time = createMemo(() => new Date(props.entry.at))
  const providedPane = createMemo(() => props.entry.item?.pane)
  const renderPane = () => {
    const pane = providedPane()
    return typeof pane === 'function' ? pane() : pane
  }
  const branchButton = () => (
    <Show when={sender().conversation}>
      {(conversation) => (
        <Button
          class="text-muted-foreground"
          onClick={() => openBranch(toRow(props.entry))}
          size="sm"
          variant="ghost"
        >
          <GitBranch class="size-3.5" /> Open in branch #{conversation()}
        </Button>
      )}
    </Show>
  )
  const questionView = () => (
    <>
      <header class="flex min-w-0 flex-wrap items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
        <Show when={sender().conversation} fallback={sender().from}>
          {(conversation) => (
            <>
              <ConversationRef id={conversation()} />
              <span>·</span>
            </>
          )}
        </Show>
        <span class="shrink-0 rounded border border-border/70 px-1 font-mono text-[0.625rem] leading-4 text-muted-foreground">
          {tagOf(props.entry)}
        </span>
        <span class="ml-auto flex items-center gap-1">
          waited
          <time
            class={cn(
              'shrink-0 font-mono text-[0.6875rem] tabular-nums',
              late(lookOf(props.entry), props.entry.at, props.now) && amber,
            )}
            datetime={time().toISOString()}
            title={since(lookOf(props.entry), props.entry.at)}
          >
            {formatAgo(props.entry.at, props.now)}
          </time>
        </span>
      </header>
      <h2 class="mt-3 text-[1.0625rem] leading-7 font-semibold tracking-[-0.01em]">
        {props.entry.item?.heading?.() ?? (
          <Markdown text={asOneParagraph(text().title)} without={['img']} />
        )}
      </h2>
      <Show when={text().body}>
        {(body) => <Body class="mt-1 px-0 py-0 text-[0.9375rem] leading-6" text={body()} />}
      </Show>
      <Show when={images()}>
        {(image) => (
          <div class="mt-4 overflow-hidden rounded-lg border border-border/70 bg-card/60 [&>div]:border-t-0">
            <MessageImages conversation={image().from} entry={image().entry} />
          </div>
        )}
      </Show>
      <div class="mt-4 flex flex-wrap items-center gap-2">
        <Show when={preview()}>
          {(url) => (
            <Button
              render={(attrs) => (
                <a
                  {...attrs}
                  aria-label="Open preview"
                  href={url()}
                  rel="noreferrer"
                  target="_blank"
                />
              )}
              size="sm"
              variant="outline"
            >
              <ExternalLink class="size-3.5" /> Open preview
            </Button>
          )}
        </Show>
        {branchButton()}
      </div>
      <div class={props.phone ? 'mt-5' : 'mt-6'}>
        <Show when={message()} fallback={renderPane()}>
          {(question) => (
            <>
              <div class="overflow-hidden rounded-lg border border-border/70 bg-card/60">
                <Answers keys={!props.phone} message={question()} />
              </div>
              <Show when={asker()}>
                {(branch) => (
                  <div class="mt-3">
                    <FollowUp
                      ask={`Ask #${branch()} about this`}
                      at={question().at}
                      context={questionContext(question())}
                      item={props.entry.key}
                      label={`branch #${branch()}`}
                      placeholder="Ask a follow-up without answering yet…"
                      to={branch}
                    />
                  </div>
                )}
              </Show>
            </>
          )}
        </Show>
      </div>
    </>
  )
  return (
    <div
      class="flex min-h-0 min-w-0 flex-1 flex-col"
      data-image-group=""
      data-inbox-item={message()?.id ?? props.entry.key}
    >
      <Show when={props.phone}>
        <div class="flex h-10 shrink-0 items-center gap-2 border-b border-border/70 px-2">
          <Button
            aria-label="Back to the inbox"
            onClick={() => props.onBack()}
            size="icon"
            variant="ghost"
          >
            <ArrowLeft class="size-4" />
          </Button>
          <span class="section-label">Inbox</span>
        </div>
      </Show>
      <div class="relative min-h-0 flex-1 overflow-y-auto">
        <div
          class={
            props.phone
              ? 'px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]'
              : cn(column(), 'pt-8 pb-12')
          }
        >
          <Show
            when={props.entry.own}
            fallback={
              <Show when={props.entry.closed} fallback={questionView()}>
                <PastQuestion branch={branchButton} entry={props.entry} now={props.now} />
              </Show>
            }
          >
            {(item) => (
              <OwnCard
                branch={branchButton}
                closed={props.entry.closed && closedWords[sectionOf(props.entry)]}
                item={item()}
                look={lookOf(props.entry)!}
                now={props.now}
              />
            )}
          </Show>
        </div>
      </div>
    </div>
  )
}
