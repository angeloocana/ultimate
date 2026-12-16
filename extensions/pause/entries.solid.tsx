import type { ConversationId } from '@earendil-works/pi-durable'
import { Hourglass, Play, RotateCw } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { Show, createMemo, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Card,
  ROOT,
  api,
  errorMessage,
  formatDuration,
  formatTime,
  switchConversation,
  useDocOf,
  useNow,
  useTasks,
  writingAs,
  type EntryRecord,
} from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { cooldownWaiters } from './parked.web.ts'
import { unwrappedProviderError } from './provider-error.web.ts'
import { CooldownDoc, PauseDoc, RetryLimitAction } from './refs.ts'
import type { AutoPlayed, CooldownNotice, HeldNote, PauseNote, RateLimit } from './refs.ts'

const providerName = (provider: string) =>
  provider === 'claude-code' ? 'Claude' : provider === 'openai-codex' ? 'Codex' : provider

function Divider(props: { kind: 'note' | 'held' | 'autoplayed'; children: JSX.Element }) {
  return (
    <div
      class="flex min-w-0 items-center gap-3 font-mono text-[11px] text-muted-foreground/80 before:h-px before:flex-1 before:bg-warning/25 after:h-px after:flex-1 after:bg-warning/25"
      data-pause-autoplayed={props.kind === 'autoplayed' || undefined}
      data-pause-held={props.kind === 'held' || undefined}
      data-pause-note={props.kind === 'note' || undefined}
    >
      <span class="flex min-w-0 items-center gap-1.5">
        {props.kind === 'held' ? (
          <Hourglass aria-hidden="true" class="size-3 shrink-0 text-warning" />
        ) : (
          <Play aria-hidden="true" class="size-3 shrink-0 text-warning" />
        )}
        {props.children}
      </span>
    </div>
  )
}

function OpenConversation(props: { id: ConversationId; label: string }) {
  return (
    <Button
      aria-label={props.label}
      class="min-w-0 shrink justify-start text-left font-[inherit] text-foreground underline-offset-2 hover:underline"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        switchConversation(props.id)
      }}
      render={(attributes) => (
        <a {...attributes} href={`?conversation=${props.id}`}>
          <ConversationRef id={props.id} />
        </a>
      )}
      size={null}
      variant={null}
    />
  )
}

export function Note(props: { entry: EntryRecord }) {
  const note = () => (props.entry.data ?? {}) as Partial<PauseNote>
  return (
    <Show when={note().since !== undefined && note().until !== undefined}>
      <Divider kind="note">
        <span class="text-warning">Paused for {formatDuration(note().until! - note().since!)}</span>
        <span class="truncate">
          ·{' '}
          {note().finished
            ? 'after its last answer'
            : note().auto
              ? 'played by itself'
              : 'continued after Play'}
        </span>
      </Divider>
    </Show>
  )
}

export function Held(props: { entry: EntryRecord }) {
  const data = () => props.entry.data as Pick<HeldNote, 'child' | 'provider' | 'model'> | undefined
  return (
    <Show when={data()}>
      {(run) => (
        <Divider kind="held">
          <OpenConversation
            id={run().child}
            label={`Open rate-limited run #${run().child} (note #${props.entry.id})`}
          />
          <span
            class="min-w-0 truncate text-warning"
            title={`${providerName(run().provider)} · ${run().model}`}
          >
            hit a {providerName(run().provider)} rate limit
          </span>
        </Divider>
      )}
    </Show>
  )
}

const retryDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const windowLabels = new Map([
  ['seven_day', 'weekly'],
  ['seven_day_opus', 'Opus weekly'],
  ['seven_day_sonnet', 'Sonnet weekly'],
  ['five_hour', '5-hour'],
])

function RetrySchedule(props: { at?: number; window?: string; now: number }) {
  return (
    <Show when={props.at !== undefined} fallback="Manual retry only">
      <Show when={props.at! > props.now} fallback="Retry window open">
        <span class="font-medium text-foreground">
          Retry after{' '}
          <time class="tabular-nums" datetime={new Date(props.at!).toISOString()}>
            {formatTime(props.at!)}
            {' · '}
            {retryDay.format(props.at)}
          </time>
        </span>
        <span class="text-muted-foreground">
          {props.window
            ? `${windowLabels.get(props.window) ?? props.window.replaceAll('_', ' ')} reset`
            : 'retry delay'}
        </span>
      </Show>
    </Show>
  )
}

function LimitHeading(props: { provider: string; model: string }) {
  return (
    <header class="flex items-start gap-2 px-3 py-2">
      <Hourglass aria-hidden="true" class="mt-0.5 size-3.5 shrink-0 text-warning" />
      <div class="min-w-0">
        <div class="text-[13px] leading-5 font-medium wrap-anywhere">
          {providerName(props.provider)} rate limit
        </div>
        <div class="font-mono text-[11px] wrap-anywhere text-muted-foreground">{props.model}</div>
      </div>
    </header>
  )
}

function Origin(props: { conversationId: ConversationId; entryId: EntryRecord['id'] }) {
  return (
    <div class="flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
      <span class="shrink-0">First hit in</span>
      <OpenConversation
        id={props.conversationId}
        label={`Open origin #${props.conversationId} (rate limit #${props.entryId})`}
      />
    </div>
  )
}

export function Limit(props: { entry: EntryRecord }) {
  const limit = () => props.entry.data as RateLimit | undefined
  return (
    <Show when={limit()}>
      {(data) => (
        <Card class="border-l-warning/60" data-pause-limit>
          <LimitHeading model={data().model} provider={data().provider} />
          <div class="space-y-2 px-3 pb-2">
            <p class="text-[12px] wrap-anywhere whitespace-pre-wrap text-muted-foreground">
              {unwrappedProviderError(data().error)}
            </p>
            <Origin conversationId={data().conversationId} entryId={props.entry.id} />
          </div>
        </Card>
      )}
    </Show>
  )
}

export function Cooldown(props: { entry: EntryRecord }) {
  const notice = () => props.entry.data as CooldownNotice | undefined
  const cooldowns = useDocOf(() => ROOT, CooldownDoc)
  const pause = useDocOf(() => ROOT, PauseDoc)
  const graph = useTasks()
  const [error, setError] = createSignal<string>()
  const active = createMemo(() => {
    const data = notice()
    if (!data) return undefined
    const current = cooldowns()?.cooldowns[data.scope]
    return current?.episode === data.episode ? current : undefined
  })
  const waiting = createMemo(() => {
    const scope = active()?.scope
    return scope === undefined ? 0 : (cooldownWaiters(graph()).get(scope)?.size ?? 0)
  })
  const now = useNow(
    1000,
    () => active()?.retryAt !== undefined || active()?.probeUntil !== undefined,
  )
  const probing = () => (active()?.probeUntil ?? 0) > now()
  const canRetry = () => waiting() > 0 && !active()?.recovering && !probing() && !pause()?.paused
  const open = () => !!active() && (!active()?.recovering || waiting() > 0)
  return (
    <Show when={notice()}>
      {(data) => (
        <Card
          attention={open()}
          class={open() ? 'border-warning/40 border-l-warning bg-warning/5' : 'border-l-warning/60'}
          data-pause-cooldown
        >
          <LimitHeading model={data().model} provider={data().provider} />
          <div class="px-3 pb-2">
            <Show when={open()}>
              <p class="mb-1 text-[12px] text-muted-foreground" aria-live="polite">
                {waiting() === 0
                  ? 'No conversations waiting'
                  : `${waiting()} ${waiting() === 1 ? 'conversation' : 'conversations'} waiting`}
                <Show when={probing()}> · Trying one request…</Show>
              </p>
            </Show>
            <Origin conversationId={data().conversationId} entryId={props.entry.id} />
          </div>
          <Show when={open() && active()}>
            {(current) => (
              <footer class="space-y-1.5 border-t border-warning/20 px-3 py-2">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex min-w-0 flex-col text-[12px] wrap-anywhere text-muted-foreground">
                    <Show
                      when={!current().recovering}
                      fallback="Capacity confirmed. Resuming waiting runs…"
                    >
                      <RetrySchedule at={current().retryAt} now={now()} window={current().window} />
                    </Show>
                  </div>
                  <Button
                    aria-label={`Try again after ${providerName(data().provider)} rate limit #${props.entry.id}`}
                    data-agent-confirm="Tries one waiting request for this limit without changing models."
                    class="pointer-coarse:min-h-9"
                    disabled={!canRetry()}
                    focusableWhenDisabled
                    onClick={(_event, { source }) => {
                      setError(undefined)
                      const { scope, episode } = data()
                      return api
                        .action(RetryLimitAction, { scope, episode }, { conversationId: ROOT })
                        .catch((failure: unknown) =>
                          writingAs(source, () => setError(errorMessage(failure))),
                        )
                    }}
                    pendingAnnouncement="Requesting a retry"
                    size="sm"
                    variant="outline"
                  >
                    <RotateCw aria-hidden="true" class="size-3 in-data-pending:animate-spin" />
                    Try again
                  </Button>
                </div>
                <Show when={pause()?.paused}>
                  <p class="text-[12px] text-muted-foreground">
                    Retry unavailable during manual Pause.
                  </p>
                </Show>
                <Show when={error()}>
                  <p class="text-[12px] wrap-anywhere text-error" role="alert">
                    {error()}
                  </p>
                </Show>
              </footer>
            )}
          </Show>
        </Card>
      )}
    </Show>
  )
}

export function AutoPlayedNote(props: { entry: EntryRecord }) {
  const data = () => (props.entry.data ?? {}) as Partial<AutoPlayed>
  return (
    <Show when={data().since !== undefined && data().at !== undefined}>
      <Divider kind="autoplayed">
        <span class="text-warning">Automatic Play</span>
        <span class="truncate">
          · {formatDuration(data().at! - data().since!)} after the rate limit ·{' '}
          {formatTime(data().at!)}
        </span>
      </Divider>
    </Show>
  )
}
