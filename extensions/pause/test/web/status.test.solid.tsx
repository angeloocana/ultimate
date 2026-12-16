import { expect, it } from 'vitest'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { act, actions, agent, approval, pause, refetchState, tick } from './status-harness.ts'
import { Item, Play } from '../../status.solid.tsx'

async function mountStatus() {
  await refetchState()
  const container = renderSolid(() => (
    <>
      <Item />
      <Play />
    </>
  ))
  await tick()
  return container
}

async function openPause() {
  await act('Pause or continue all work', 'setOpen', [true])
  await expectDistinctAgentNames(agent)
}

it('lets an agent open Pause, set retry delay, and pause the host', async () => {
  const container = await mountStatus()
  expect(
    agent
      .snapshot()
      .filter((entry) => !entry.offPage)
      .map((entry) => entry.component),
  ).toEqual(['popover'])
  await openPause()
  expect(container.querySelector('[data-pause-autoplay]')).not.toBeNull()
  approval.given = false
  await act('Retry delay in minutes', 'setValue', [45], false)
  expect(actions.filter((call) => call.name === 'autoPlay')).toEqual([])
  approval.given = true
  await act('Retry delay in minutes', 'setValue', [45])
  expect(actions).toContainEqual({ name: 'autoPlay', args: { minutes: 45 }, source: 'agent' })
  approval.given = false
  await act('Retry automatically', 'setChecked', [false], false)
  expect(actions.filter((call) => call.name === 'autoPlay')).toHaveLength(1)
  approval.given = true
  await act('Retry automatically', 'setChecked', [false])
  expect(actions).toContainEqual({ name: 'autoPlay', args: { minutes: null }, source: 'agent' })
  await act('Pause: stop starting new work', 'press')
  expect(actions).toContainEqual({ name: 'pause', args: null, source: 'agent' })
  expect(container.querySelector('[data-pause="paused"]')).not.toBeNull()
})

it('lets an agent continue all work from the Play chip only with a person’s approval', async () => {
  const container = await mountStatus()
  pause()
  await tick()
  expect(container.querySelector('[data-pause-play]')).not.toBeNull()
  await openPause()
  approval.given = false
  await act('Play paused work', 'press', undefined, false)
  expect(actions.filter((call) => call.name === 'play')).toEqual([])
  approval.given = true
  await act('Play paused work', 'press')
  expect(actions).toContainEqual({ name: 'play', args: null, source: 'agent' })
  expect(container.querySelector('[data-pause-play]')).toBeNull()
})

it('continues paused work from the popover for an agent only once a person approves', async () => {
  await mountStatus()
  pause()
  await tick()
  await openPause()
  approval.given = false
  await act('Play: continue paused work', 'press', undefined, false)
  expect(actions.filter((call) => call.name === 'play')).toEqual([])
  approval.given = true
  await act('Play: continue paused work', 'press')
  expect(actions).toContainEqual({ name: 'play', args: null, source: 'agent' })
})
