import { execFileSync } from 'node:child_process'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import {
  defineExtension,
  GenerationTask,
  hook,
  InboxDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, JsonObject } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { context } from '../../../../server/harness.ts'
import { linkServerSource } from '../../../../test/server-source.ts'
import { fauxServer, post, removeTemp, seedTally, temp, until } from '../../../../test/helpers.ts'
import { BackgroundGroups } from '../../../coding-tools/api.ts'
import { sweepEarlierProcesses } from '../../../coding-tools/background.ts'
import { BackgroundEndedEntry } from '../../../coding-tools/refs.ts'
import { MessageEntry } from '../../../entries/refs.ts'
import { ReportEntry } from '../../../subagents/refs.ts'
import { Messages } from '../../api.ts'

const call = (name: string, args: JsonObject) =>
  fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: 'toolUse' })

it.each([
  { code: 0, when: 'after the branch stops' },
  { code: 7, when: 'during the quiet wait handoff' },
])(
  'leaves progress as a note, reports once when the child exits $code $when',
  async ({ code, when }) => {
    const directory = await temp('ultimate-child-progress-')
    const projectRoot = join(directory, 'project')
    const home = join(directory, 'home')
    const gate = join(directory, 'gate')
    execFileSync('mkfifo', [gate])
    await mkdir(join(directory, '.ultimate'))
    await writeFile(
      join(directory, '.ultimate/settings.json'),
      '{"extensions":{"enable":["parallel"]}}',
    )
    await mkdir(projectRoot)
    const builtins = (await readdir('extensions', { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
    const server = await fauxServer({
      ultimateRoot: await linkServerSource(directory, builtins),
      projectRoot,
      home,
      userHome: directory,
    })
    const childMayAnswer = Promise.withResolvers<void>()
    const finishRound = Promise.withResolvers<void>()
    try {
      const { harness } = server
      await seedTally(harness)
      const standing = await post(server, '/api/extensions/subagents/actions/standing', {
        args: { name: 'ultimate' },
      })
      const starter = (await harness.conversation(standing.data.result, context))!
      const messages = async () =>
        (await starter.context(context)).entries.filter((e) => MessageEntry.is(e))
      const outcome = code === 0 ? 'Build complete' : 'Build failed'
      const route: FauxResponseFactory = async (transcript) => {
        server.host.faux!.appendResponses([route])
        const last = transcript.messages.at(-1)!
        const text = JSON.stringify(last.content)
        if (last.role === 'toolResult') {
          if (last.toolName === 'bash') {
            await childMayAnswer.promise
            return fauxAssistantMessage('Child started job')
          }
          if (last.toolName === 'message') return fauxAssistantMessage('Building')
          return fauxAssistantMessage(
            last.toolName === 'subagent' ? 'Delegated' : 'Branch launched',
          )
        }
        if (text.includes('START_BRANCH'))
          return call('branch', { prompt: 'START_CHILD', isolated: false })
        if (text.includes('START_CHILD'))
          return call('subagent', {
            action: 'start',
            label: 'helper',
            tools: ['bash'],
            task: 'START_JOB',
            background: true,
          })
        if (text.includes('START_JOB'))
          return call('bash', { command: `read code < '${gate}'; exit "$code"`, background: true })
        if (text.includes('Background process group')) return fauxAssistantMessage('Child saw exit')
        if (text.includes('Child started job') || text.includes('Child saw exit')) {
          // A reporter still in flight would itself suppress the starter wake, masking the bug.
          await until(async () =>
            (await harness.inspect(context)).tasks.every(
              (t) => t.record.kind !== 'ultimate.subagent-reporter',
            ),
          )
          if (text.includes('Child saw exit')) return fauxAssistantMessage(outcome)
          return call('message', {
            to: `#${starter.id}`,
            text: 'Building',
            waitForChild: (await reports())[0].data.sender,
          })
        }
        return fauxAssistantMessage('Received')
      }
      server.host.faux!.setResponses([route])
      await (
        await starter.submit({ type: 'input', content: 'START_BRANCH' }, context)
      ).wait(context)
      await until(async () => (await messages()).length === 1)
      const branch = (await harness.conversation(
        (await messages())[0].data.from as ConversationId,
        context,
      ))!
      const reports = async () =>
        (await branch.context(context)).entries.filter((e) => ReportEntry.is(e))
      const race = when === 'during the quiet wait handoff'
      if (race) {
        // Hold the branch between its successful message call and Pi's final input boundary.
        const extension = server.host.registry.snapshot().extension('messages')!
        server.host.registry.install(
          defineExtension({
            ...extension,
            hooks: [
              ...extension.hooks!,
              hook(GenerationTask, {
                afterTools: async (_answer, _results, api) => {
                  if (api.conversationId === branch.id) await finishRound.promise
                  return undefined
                },
              }),
            ],
          }),
        )
      }
      childMayAnswer.resolve()
      await until(async () => (await messages()).length >= 2)
      expect((await messages())[1]).toMatchObject({ data: { text: 'Building', delivery: 'note' } })
      const first = (await reports())[0]
      const child = (await harness.conversation(first.data.sender, context))!
      expect(
        (await harness.snapshot(BackgroundGroups, ROOT_CONVERSATION_ID, context))!.started[
          child.id
        ],
      ).toHaveLength(1)
      if (!race) await branch.waitForIdle(context)
      await writeFile(gate, `${code}\n`)
      if (race) {
        await until(async () =>
          (await harness.snapshot(InboxDoc, branch.id, context))!.items.some(
            (item) => item.entry?.kind === ReportEntry.kind,
          ),
        )
        finishRound.resolve()
      }
      await until(async () => (await messages()).some((m) => m.data.text === outcome))
      await harness.waitForIdle(context)
      await until(async () =>
        (await harness.inspect(context)).tasks.every(
          (t) =>
            !['board.route', 'board.delivery', 'ultimate.subagent-reporter'].includes(
              t.record.kind,
            ),
        ),
      )
      const ended = (await child.context(context)).entries.filter((e) => BackgroundEndedEntry.is(e))
      expect(ended.map((e) => e.data.exitCode)).toEqual([code])
      const received = await reports()
      expect(received.map((e) => e.data.body)).toEqual([
        expect.stringContaining('Child started job'),
        expect.stringContaining('Child saw exit'),
      ])
      const wait = await harness.commit(
        (tx) => tx.submissionByRequest(branch.id, `subagent-answer:${first.data.entry}`),
        context,
      )
      expect(wait?.answer).toBeLessThan(received[1].id)
      expect((await messages()).map((m) => [m.data.text, m.input])).toEqual([
        ['Delegated', undefined],
        ['Building', undefined],
        [outcome, true],
      ])
      const log = await harness.snapshot(Messages, ROOT_CONVERSATION_ID, context)
      expect(
        log!.messages.filter((m) => m.from === branch.id && m.report).map((m) => m.text),
      ).toEqual([outcome])
    } finally {
      childMayAnswer.resolve()
      finishRound.resolve()
      await server.close()
      await sweepEarlierProcesses(home, () => false)
      await removeTemp(directory)
    }
  },
)
