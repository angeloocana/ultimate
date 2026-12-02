import { CalendarClock, Radar, Timer, Zap } from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { createMemo, Show } from 'solid-js'
import {
  Tool,
  ToolContent,
  ToolDiagnostics,
  ToolHeader,
  ToolOutput,
  ToolSection,
} from '@/components/ai/tool.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  useToolDuration,
  api,
  openPanel,
  showSurface,
  switchConversation,
  type SolidToolProps,
} from '@/sdk/solid'
import { stringOrEmpty } from '../../lib/object.shared.ts'
import { openAutomation, openAutomationsPanel } from './navigation.web.ts'

const shell = { openPanel, showSurface, switchConversation }

function TextSection(props: { label: string; text: string }) {
  return (
    <Show when={props.text}>
      <ToolSection label={props.label}>
        <p class="font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-foreground/90">
          {props.text}
        </p>
      </ToolSection>
    </Show>
  )
}

export function AutomationCall(props: SolidToolProps) {
  const duration = useToolDuration(() => props.call)
  const args = () => props.call.args
  const action = () => stringOrEmpty(args().action) || '…'
  const id = createMemo(
    () =>
      stringOrEmpty(args().id) ||
      (/^(A\d+|[a-z][a-z0-9-]*) .+ — /.exec(props.call.output)?.[1] ?? ''),
  )
  const name = () => stringOrEmpty(args().name)
  const schedule = () => stringOrEmpty(args().schedule)
  const ask = () => stringOrEmpty(args().ask)
  const kind = () =>
    args().event || args().condition ? Zap : ask() ? Radar : schedule() ? CalendarClock : Timer
  const destination = () => (id() ? `Show ${id()} in Automations` : 'Show Automations')
  return (
    <Tool>
      <div class="flex items-center">
        <ToolHeader
          aria-label={`Toggle automation ${action()} call ${props.call.id}`}
          class="min-w-0 flex-1"
          meta={
            <>
              <Show when={schedule()}>
                <span class="max-w-48 truncate">{schedule()}</span>
              </Show>
              <Show when={ask()}>
                <span>{args().once === false ? 'watch' : 'watch once'}</span>
              </Show>
              <Show when={duration()}>
                <span>{duration()}</span>
              </Show>
            </>
          }
          name="automation"
          state={props.call.status}
          title={
            <>
              {action() === 'run' ? 'run now' : action()}
              <Show when={id()}>
                <span class="text-foreground/85"> {id()}</span>
              </Show>
              <Show when={name()}>
                <span class="text-foreground/85"> {name()}</span>
              </Show>
              {action() === 'abort' &&
                stringOrEmpty(args().runId) &&
                ` run ${stringOrEmpty(args().runId)}`}
              {stringOrEmpty(args().to) && ` → ${stringOrEmpty(args().to)}`}
            </>
          }
        />
        <Button
          aria-label={`${destination()} from call ${props.call.id}`}
          class="mr-1 h-6 shrink-0 gap-1 px-1.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
          onClick={() =>
            id() ? openAutomation(id(), shell, api.action) : openAutomationsPanel(shell)
          }
          size="sm"
          title={destination()}
          variant="ghost"
        >
          <Dynamic component={kind()} class="size-3" />
          {id() || 'automations'}
        </Button>
      </div>
      <ToolContent>
        <TextSection label="Watch for" text={ask()} />
        <TextSection label="Prompt" text={stringOrEmpty(args().prompt)} />
        <TextSection label="Reason" text={stringOrEmpty(args().reason)} />
        <ToolOutput isError={props.call.status === 'error'} output={props.call.output} />
        <ToolDiagnostics diagnostics={props.call.diagnostics} />
      </ToolContent>
    </Tool>
  )
}
