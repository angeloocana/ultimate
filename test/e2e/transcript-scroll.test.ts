// The transcript's own scroll-to-bottom (web/src/app/follow.ts) must follow a streaming reply, let the reader scroll up and stay there, take a wheel inside a tool's output
// without unpinning, return with the scroll button or a sent message, and keep the row the reader looks at in place
// when earlier history arrives above it.
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { Page } from 'playwright-core'
import { afterEach, expect, it } from 'vitest'
import { context } from '../../server/harness.ts'
import { prebuiltServer, post, temp, until } from '../helpers.ts'
import { launchTestBrowser } from './browser.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((close) => close()))
})

const paragraph = (n: number) =>
  `## Part ${n}\n\n${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(10)}`

const settled = (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready
    const content = document.querySelector('[data-ui="transcript"]')
    const scroll = content?.parentElement
    if (!content || !scroll) return false
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    await frame()
    let moved = false
    const before = {
      height: scroll.scrollHeight,
      client: scroll.clientHeight,
      top: scroll.scrollTop,
    }
    const onScroll = () => {
      moved = true
    }
    const seen = new Map<Element, number>()
    const resize = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const height = entry.contentRect.height
        const prior = seen.get(entry.target)
        if (prior === undefined) seen.set(entry.target, height)
        else if (prior !== height) moved = true
      }
    })
    const mutations = new MutationObserver(() => {
      moved = true
    })
    scroll.addEventListener('scroll', onScroll, { passive: true })
    resize.observe(scroll)
    resize.observe(content)
    mutations.observe(content, { childList: true, subtree: true })
    await frame()
    await frame()
    scroll.removeEventListener('scroll', onScroll)
    resize.disconnect()
    mutations.disconnect()
    return (
      !moved &&
      scroll.scrollHeight === before.height &&
      scroll.clientHeight === before.client &&
      scroll.scrollTop === before.top
    )
  })

it('follows, escapes, returns and keeps the read row in place while history pages in', async () => {
  const home = await temp('ultimate-transcript-scroll-')
  const server = await prebuiltServer({
    userHome: join(home, 'user'),
    home: join(home, 'state'),
    port: 0,
  })
  cleanup.push(() => server.close())
  let release: (() => void) | undefined
  const route: FauxResponseFactory = async (transcript) => {
    server.host.faux!.appendResponses([route])
    const last = transcript.messages.at(-1)!
    const asked = last.role === 'user' && typeof last.content === 'string' ? last.content : ''
    if (asked === 'output')
      return fauxAssistantMessage([fauxToolCall('bash', { command: `seq 1 400` })], {
        stopReason: 'toolUse',
      })
    if (asked === 'stream') {
      await new Promise<void>((resume) => (release = resume))
      return fauxAssistantMessage(Array.from({ length: 6 }, (_, n) => paragraph(n)).join('\n\n'))
    }
    return fauxAssistantMessage(last.role === 'toolResult' ? 'Done.' : paragraph(0))
  }
  server.host.faux!.setResponses([route])
  const id = (await post(server, '/api/conversations', {})).data.id as ConversationId
  const conversation = (await server.harness.conversation(id, context))!
  const say = async (content: string) =>
    (await conversation.submit({ type: 'input', content }, context)).wait(context)
  for (let n = 0; n < 60; n++) await say(`turn ${n}`)
  await say('output')
  await server.harness.commit(
    (tx) => tx.appendEntry(id, { kind: 'conversations.identity', data: {} }),
    context,
  )

  const { browser, close } = await launchTestBrowser()
  cleanup.push(close)
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`${server.url}/?conversation=${id}`)
  await page.locator('[data-ui="transcript"] [data-ui="tool"]').last().waitFor()
  // A row a renderer leaves empty (conversations' renderer of its identity note returns null) is hidden, and no
  // row is shown with nothing in it.
  const blank = await page.evaluate(
    () =>
      [...document.querySelectorAll('[data-ui="transcript"] > [data-entry-id]')].filter(
        (row) =>
          getComputedStyle(row).display !== 'none' && row.getBoundingClientRect().height === 0,
      ).length,
  )
  expect(blank).toBe(0)
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll('[data-ui="transcript"] > [data-entry-id]')].some(
        (row) => getComputedStyle(row).display === 'none',
      ),
    ),
  ).toBe(true)
  const place = () =>
    page.evaluate(() => {
      const scroll = document.querySelector('[data-ui="transcript"]')!.parentElement!
      return {
        top: scroll.scrollTop,
        distance: scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight,
        button: !!document.querySelector('[aria-label="Scroll to bottom"]'),
      }
    })
  await until(async () => (await place()).distance <= 1, 10_000)

  // A wheel up that a tool's own scrolling output takes leaves the transcript following.
  const tool = page.locator('[data-ui="transcript"] [data-ui="tool"]').last()
  await tool.locator('[data-slot="collapsible-trigger"]').click()
  const output = tool.locator('pre').last()
  await output.hover()
  const outputBottom = await output.evaluate((element) => {
    element.scrollTop = element.scrollHeight
    return element.scrollTop
  })
  await page.mouse.wheel(0, -200)
  await until(
    async () => (await output.evaluate((element) => element.scrollTop)) < outputBottom,
    5_000,
  )
  await until(() => settled(page), 5_000)
  expect(await output.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  expect((await place()).button).toBe(false)

  // A streaming reply keeps the view at its end.
  const streamed = say('stream')
  await until(async () => release !== undefined, 10_000)
  release!()
  await until(async () => (await page.locator('text=Part 5').count()) > 0, 10_000)
  await until(async () => (await place()).distance <= 1, 5_000)
  await streamed

  // The reader scrolls up: the view stays, the button shows, and it brings the end back.
  await page.locator('[data-ui="transcript"]').hover()
  await page.mouse.wheel(0, -600)
  await until(async () => (await place()).button, 5_000)
  const held = (await place()).top
  const shownRows = await page.locator('[data-ui="transcript"] > [data-entry-id]').count()
  await say('after')
  await until(
    async () =>
      (await page.locator('[data-ui="transcript"] > [data-entry-id]').count()) >= shownRows + 2,
    10_000,
  )
  await until(() => settled(page), 5_000)
  expect((await place()).top).toBe(held)
  await page.locator('[aria-label="Scroll to bottom"]').click()
  await until(async () => (await place()).distance <= 1 && !(await place()).button, 5_000)

  // Earlier history pages in above the row the reader looks at without moving it.
  let releaseHistory: (() => void) | undefined
  await page.route('**/api/conversations/*/history*', async (request) => {
    await new Promise<void>((resume) => (releaseHistory = resume))
    await request.continue()
  })
  await page.locator('[data-ui="transcript"]').hover()
  await page.mouse.wheel(0, -100_000)
  await until(async () => releaseHistory !== undefined, 5_000)
  await until(async () => (await place()).top < 50, 5_000)
  const read = await page.evaluate(() => {
    const row = [...document.querySelectorAll('[data-ui="transcript"] > [data-entry-id]')].find(
      (element) => element.getBoundingClientRect().top > 150,
    )!
    return { row: row.getAttribute('data-entry-id'), top: row.getBoundingClientRect().top }
  })
  const rows = await page.locator('[data-ui="transcript"] > [data-entry-id]').count()
  releaseHistory!()
  await until(
    async () => (await page.locator('[data-ui="transcript"] > [data-entry-id]').count()) > rows,
    8_000,
  )
  await until(() => settled(page), 5_000)
  const drift = await page.evaluate(
    ({ row, top }) =>
      document
        .querySelector(`[data-ui="transcript"] > [data-entry-id="${row}"]`)!
        .getBoundingClientRect().top - top,
    read,
  )
  expect(Math.abs(drift)).toBeLessThan(2)
  await page.unroute('**/api/conversations/*/history*')

  // A sent message brings the view back to its end.
  await page.locator('textarea').fill('last')
  await page.keyboard.press('Enter')
  await until(async () => (await place()).distance <= 1, 10_000)
})

// A tab left open kept every entry that streamed past the window as history, so it only grew: on a long branch
// conversation it reached 48,664 DOM nodes and 85,000 accessibility nodes, and Chrome's browser process, which mirrors
// the accessibility tree whenever an assistive app is running, held about 80 MB more for that one tab.
it('lets go of history far above the end while it follows, and pages it back in', async () => {
  const home = await temp('ultimate-transcript-let-go-')
  const server = await prebuiltServer({
    userHome: home,
    home: join(home, 'state'),
    port: 0,
  })
  cleanup.push(() => server.close())
  const answer: FauxResponseFactory = async () => {
    server.host.faux!.appendResponses([answer])
    return fauxAssistantMessage(paragraph(1))
  }
  server.host.faux!.setResponses([answer])
  const id = (await post(server, '/api/conversations', {})).data.id as ConversationId
  const conversation = (await server.harness.conversation(id, context))!
  const say = async (content: string) =>
    (await conversation.submit({ type: 'input', content }, context)).wait(context)
  await say('turn 0')

  const { browser, close } = await launchTestBrowser()
  cleanup.push(close)
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`${server.url}/?conversation=${id}`)
  const turn = (n: number) =>
    page.locator('[data-ui="transcript"]').getByText(`turn ${n}`, { exact: true })
  await turn(0).waitFor()
  const distance = () =>
    page.evaluate(() => {
      const scroll = document.querySelector('[data-ui="transcript"]')!.parentElement!
      return scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight
    })

  // 120 turns stream past the open tab, more than its window holds: the first one goes, and the view stays at the end.
  for (let n = 1; n <= 120; n++) await say(`turn ${n}`)
  await turn(120).waitFor()
  await until(async () => (await turn(0).count()) === 0, 10_000)
  await until(async () => (await distance()) <= 1, 10_000)
  expect(await turn(120).isVisible()).toBe(true)

  // Scrolling up pages it all back in. The pointer rests on the scroll viewport, whose box stays put: hovering the
  // growing transcript made Playwright scroll it into view by its end, which brought the follow back.
  const view = (await page.locator('[data-ui="transcript"] >> xpath=..').boundingBox())!
  await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2)
  await until(async () => {
    await page.mouse.wheel(0, -100_000)
    return (await turn(0).count()) > 0
  }, 20_000)
  expect(await turn(60).count()).toBe(1)
})

// Letting go of rows above a selection the reader is still dragging moved the text under the pointer.
it('keeps history while the reader selects text, and lets go once the pointer is up', async () => {
  const home = await temp('ultimate-transcript-let-go-selecting-')
  const server = await prebuiltServer({
    userHome: home,
    home: join(home, 'state'),
    port: 0,
  })
  cleanup.push(() => server.close())
  const answer: FauxResponseFactory = async () => {
    server.host.faux!.appendResponses([answer])
    return fauxAssistantMessage(paragraph(1))
  }
  server.host.faux!.setResponses([answer])
  const id = (await post(server, '/api/conversations', {})).data.id as ConversationId
  const conversation = (await server.harness.conversation(id, context))!
  const say = async (content: string) =>
    (await conversation.submit({ type: 'input', content }, context)).wait(context)
  await say('turn 0')

  const { browser, close } = await launchTestBrowser()
  cleanup.push(close)
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`${server.url}/?conversation=${id}`)
  const turn = (n: number) =>
    page.locator('[data-ui="transcript"]').getByText(`turn ${n}`, { exact: true })
  await turn(0).waitFor()

  const text = (await page.locator('[data-ui="transcript"] h2').last().boundingBox())!
  await page.mouse.move(text.x + 2, text.y + text.height / 2)
  await page.mouse.down()
  await page.mouse.move(text.x + text.width - 2, text.y + text.height / 2, { steps: 5 })
  expect(await page.evaluate(() => getSelection()!.toString())).not.toBe('')

  for (let n = 1; n <= 120; n++) await say(`turn ${n}`)
  await turn(120).waitFor({ state: 'attached' })
  expect(await turn(0).count()).toBe(1)

  await page.mouse.up()
  await say('turn 121')
  await until(async () => (await turn(0).count()) === 0, 10_000)
})

// Rows that settle their size after a conversation shows (a summary row hiding, a card measuring late) once moved the
// view up before the follow saw them, and the follow took that for the reader leaving: a warm revisit stayed 95 px
// short of the end on real data.
it('opens every conversation at its end, cold and warm, until the reader scrolls', async () => {
  const home = await temp('ultimate-transcript-open-')
  const server = await prebuiltServer({
    userHome: join(home, 'user'),
    home: join(home, 'state'),
    port: 0,
  })
  cleanup.push(() => server.close())
  const answer: FauxResponseFactory = async () => {
    server.host.faux!.appendResponses([answer])
    return fauxAssistantMessage(paragraph(1))
  }
  server.host.faux!.setResponses([answer])
  const ids: ConversationId[] = []
  for (const turns of [2, 9, 30]) {
    const id = (await post(server, '/api/conversations', {})).data.id as ConversationId
    const conversation = (await server.harness.conversation(id, context))!
    for (let n = 0; n < turns; n++) {
      await (
        await conversation.submit({ type: 'input', content: `turn ${n}` }, context)
      ).wait(context)
      await server.harness.commit(
        (tx) =>
          tx.appendEntry(id, {
            kind: 'conversations.title-changed',
            data: { from: '', to: `Turn ${n}` },
          }),
        context,
      )
    }
    ids.push(id)
  }

  const { browser, close } = await launchTestBrowser()
  cleanup.push(close)
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`${server.url}/?conversation=${ids[0]}`)
  const distance = () =>
    page.evaluate(() => {
      const scroll = document.querySelector('[data-ui="transcript"]')!.parentElement!
      return scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight
    })
  let previous = ids[0]
  for (const id of [...ids, ...ids, ...ids.toReversed()]) {
    const reconciled =
      id === previous
        ? Promise.resolve()
        : page.waitForResponse((response) => {
            if (response.request().method() !== 'POST' || !response.url().includes('/api/events/'))
              return false
            const raw = response.request().postData()
            if (!raw) return false
            const body = JSON.parse(raw) as {
              subscribe?: { conversation?: number; view?: boolean }[]
            }
            return !!body.subscribe?.some((spec) => spec.conversation === id && spec.view !== false)
          })
    await page.evaluate((shown) => {
      history.pushState(null, '', `/?conversation=${shown}`)
      dispatchEvent(new PopStateEvent('popstate'))
    }, id)
    await reconciled
    await page
      .locator(`[data-ui="transcript"] [data-conversation-id="${id}"]`)
      .last()
      .waitFor({ state: 'attached' })
    await until(() => settled(page), 5_000)
    expect({ id, distance: await distance() }).toEqual({ id, distance: 0 })
    expect(await page.locator('[aria-label="Scroll to bottom"]').count()).toBe(0)
    previous = id
  }
})
