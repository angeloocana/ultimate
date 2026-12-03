import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { createSignal, flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { Tool, ToolContent, ToolHeader, ToolOutput } from '@/components/ai/tool.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { renderSolid } from './solid-dom-setup.ts'

const agent = createAgent()

function refFor(label: string) {
  const matches = agent.snapshot().filter((entry) => !entry.offPage && entry.label === label)
  expect(matches).toHaveLength(1)
  return matches[0].ref
}

it('opens tool output by the visible header label without activating the separate action', async ({
  onTestFinished,
}) => {
  const [open, setOpen] = createSignal(false)
  const opened = vi.fn<(next: boolean, source: string) => void>()
  const pressed = vi.fn<() => void>()
  const container = renderSolid(() => (
    <Tool
      onOpenChange={(next, details) => {
        opened(next, details.source)
        setOpen(next)
      }}
      open={open()}
    >
      <ToolHeader
        action={<Button onClick={pressed}>Copy report</Button>}
        name="Read report"
        state="done"
        title={<em>Summary</em>}
      />
      <ToolContent>
        <ToolOutput output={'\x1b[1;31mReport contents\x1b[0m <img>'} />
      </ToolContent>
    </Tool>
  ))
  const changes = vi.fn<Parameters<typeof agent.subscribe>[0]>()
  onTestFinished(agent.subscribe(changes))
  await settle()
  expect(container.querySelector('pre')).toBeNull()
  const trigger = container.querySelector('[data-slot="collapsible-trigger"]')
  expect(trigger?.nextElementSibling?.textContent).toBe('Copy report')

  const result = await agent.act({
    steps: [{ ref: refFor('Read report Summary'), action: 'setOpen', args: [true] }],
  })
  expect(result.ok).toBe(true)
  flush()
  await settle()
  const output = container.querySelector('[data-ui="tool"][data-open] pre')
  expect(output?.textContent).toBe('Report contents <img>')
  expect(output?.querySelector('img')).toBeNull()
  expect(output?.querySelector<HTMLElement>('span[style]')?.style.fontWeight).toBe('bold')
  expect(pressed).not.toHaveBeenCalled()
  expect(opened).toHaveBeenCalledExactlyOnceWith(true, 'agent')
  expect(changes).toHaveBeenCalledWith(
    expect.objectContaining({ key: 'open', value: true, source: 'agent' }),
  )
})

// ca295f0: the state description replaced a caller's aria-describedby instead of joining it.
it("keeps a caller's aria-describedby beside an error header's state description", () => {
  const container = renderSolid(() => (
    <Tool>
      <ToolHeader
        aria-describedby="caller-note"
        aria-label="Read report"
        name="Read"
        state="error"
      />
    </Tool>
  ))
  const ids = container
    .querySelector('[data-slot="collapsible-trigger"]')!
    .getAttribute('aria-describedby')!
    .split(' ')
  expect(ids[0]).toBe('caller-note')
  expect(ids).toHaveLength(2)
})
