// Regression coverage for 2178fe0a (extensions/plan/web.solid.tsx, extensions/side-chat/frame.solid.tsx):
// on a narrow composer row the plan pill shrinks before the side-chat switch, and beside a docked sidebar
// the open plan panel stays within its composer row so its Close button is never pushed offscreen.
import { join } from 'node:path'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { chromium } from 'playwright-core'
import { afterEach, expect, it } from 'vitest'
import { browserBinary } from '../../extensions/browser/server.ts'
import { Plan } from '../../extensions/plan/server.ts'
import { Standing } from '../../extensions/subagents/api.ts'
import { context } from '../../server/harness.ts'
import { post, prebuiltServer, removeTemp, temp } from '../helpers.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) await close()
})

it('yields plan pill width to the side-chat switch and keeps the open plan within its composer row', async () => {
  const home = await temp('ultimate-plan-layout-')
  cleanup.push(() => removeTemp(home))
  const server = await prebuiltServer({
    userHome: home,
    home: join(home, 'state'),
    port: 0,
  })
  cleanup.push(() => server.close())
  server.host.faux!.setResponses([fauxAssistantMessage('Ready.')])
  const id = (await post(server, '/api/conversations', {})).data.id as ConversationId
  const conversation = (await server.harness.conversation(id, context))!
  await (await conversation.submit({ type: 'input', content: 'start' }, context)).wait(context)
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = id
    const plan = await tx.doc(Plan, id)
    plan.next = 3
    plan.epics = {
      E1: {
        key: 'E1',
        title: 'Earlier open epic',
        body: 'Request: keep working.',
        status: 'in_progress',
        tasks: {},
      },
      E2: {
        key: 'E2',
        title: 'Narrow composer layout epic',
        body: 'Request: check plan layout.',
        status: 'in_progress',
        tasks: Object.fromEntries(
          Array.from({ length: 12 }, (_, index) => {
            const key = `E2.${index + 1}`
            return [
              key,
              {
                key,
                title: `Task ${index + 1}`,
                role: 'worker' as const,
                description: 'Verify layout.',
                deps: [],
                status: index < 10 ? ('done' as const) : ('in_progress' as const),
                notes: [],
              },
            ]
          }),
        ),
      },
    }
  }, context)

  const browser = await chromium.launch({
    executablePath: await browserBinary(),
    headless: true,
    env: { ...process.env, TMPDIR: undefined },
  })
  cleanup.push(() => browser.close())

  // Tablet width (720 px) docks the sidebar beside the conversation so the composer row is narrower than 420 px.
  const page = await browser.newPage({ viewport: { width: 720, height: 800 } })
  await page.goto(`${server.url}/?conversation=${id}`)
  const pill = page.locator('[data-plan-pill]')
  const modeSwitch = page.locator('[data-ui="side-chat-switch"]')
  await pill.waitFor()
  await modeSwitch.waitFor()

  // Open the plan beside the docked sidebar: panel width and Close control must stay inside composer-top.
  await pill.click()
  const panel = page.locator('[data-plan-panel]')
  const close = panel.getByRole('button', { name: `Close the plan for #${id}` })
  await close.waitFor()
  const panelGeometry = await page.evaluate((closeLabel) => {
    const row = document.querySelector('[data-ui="composer-top"]')!.getBoundingClientRect()
    const box = document.querySelector('[data-plan-panel]')!.getBoundingClientRect()
    const button = document
      .querySelector(`button[aria-label="${closeLabel}"]`)!
      .getBoundingClientRect()
    return {
      rowWidth: Math.round(row.width),
      rowRight: Math.round(row.right),
      panelWidth: Math.round(box.width),
      panelRight: Math.round(box.right),
      closeRight: Math.round(button.right),
      viewport: innerWidth,
    }
  }, `Close the plan for #${id}`)
  expect(panelGeometry.rowWidth).toBeLessThan(420)
  expect(panelGeometry.panelWidth).toBeLessThanOrEqual(panelGeometry.rowWidth + 1)
  expect(panelGeometry.panelRight).toBeLessThanOrEqual(panelGeometry.rowRight + 1)
  expect(panelGeometry.closeRight).toBeLessThanOrEqual(panelGeometry.rowRight + 1)
  expect(panelGeometry.closeRight).toBeLessThanOrEqual(panelGeometry.viewport)
  await close.click()
  await panel.waitFor({ state: 'hidden' })

  // Shrink the viewport so the plan pill and side-chat controls compete for width in composer-top.
  await page.setViewportSize({ width: 260, height: 800 })
  await page.getByLabel('Resize sidebar').waitFor({ state: 'detached' })
  await page.waitForFunction(
    () =>
      document.querySelector('[data-ui="composer-top"]')!.getBoundingClientRect().right <=
      innerWidth,
  )
  const rowGeometry = await page.evaluate(() => {
    const row = document.querySelector('[data-ui="composer-top"]')!.getBoundingClientRect()
    const pillRect = document.querySelector('[data-plan-pill]')!.getBoundingClientRect()
    const switchElement = document.querySelector('[data-ui="side-chat-switch"]')!
    const switchRect = switchElement.getBoundingClientRect()
    const groupRect = switchElement.parentElement!.getBoundingClientRect()
    return {
      rowRight: Math.round(row.right),
      rowWidth: Math.round(row.width),
      pillRight: Math.round(pillRect.right),
      switchLeft: Math.round(switchRect.left),
      switchRight: Math.round(switchRect.right),
      groupLeft: Math.round(groupRect.left),
      groupRight: Math.round(groupRect.right),
      viewport: innerWidth,
    }
  })
  expect(rowGeometry.pillRight).toBeLessThanOrEqual(rowGeometry.switchLeft + 1)
  expect(rowGeometry.switchLeft).toBeGreaterThanOrEqual(rowGeometry.groupLeft - 1)
  expect(rowGeometry.switchRight).toBeLessThanOrEqual(rowGeometry.groupRight + 1)
  expect(rowGeometry.switchRight).toBeLessThanOrEqual(rowGeometry.rowRight + 1)
  expect(rowGeometry.switchRight).toBeLessThanOrEqual(rowGeometry.viewport)
})
