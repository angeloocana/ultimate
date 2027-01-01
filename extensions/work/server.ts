import { defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import { meansNone } from '../../lib/errors.shared.ts'
import { postAction } from '../../lib/remote.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { Item } from '../inbox/refs.ts'
import type { RunningProject } from '../projects/refs.ts'
import { AskAction, OfferAction } from './refs.ts'
import type { PlanGrant, PlanTodo } from './refs.ts'

const INBOX_KIND = 'todos'
const OFFER_TIMEOUT_MS = 2_000

export const traceSealed = true

export default function work() {
  return defineExtension({ name: 'work' })
}

const field = (args: unknown, name: string) => {
  const value = (args as Record<string, unknown> | null)?.[name]
  if (typeof value !== 'string') throw new Error(`Expected ${name}`)
  return value
}

const isGrant = (offer: Partial<PlanGrant> | undefined): offer is PlanGrant =>
  typeof offer?.grant === 'string' && typeof offer.proof === 'string'

const loopback = ({ protocol, hostname }: URL) =>
  protocol === 'http:' && /^(127\.0\.0\.1|localhost|.+\.localhost)$/.test(hostname)

function servesPage(host: ExtensionHost, audience: string) {
  const { access, process } = host.system()
  const page = URL.parse(audience)
  return (
    access.origins.includes(audience) ||
    (page !== null && loopback(page) && page.port === new URL(process.url).port)
  )
}

function onThisMachine(host: ExtensionHost, audience: string) {
  const page = URL.parse(audience)
  return (
    page !== null &&
    (loopback(page) ||
      host.system().access.origins.some((origin) => {
        const own = new URL(origin)
        return own.protocol === page.protocol && own.hostname === page.hostname
      }))
  )
}

async function plan(host: ExtensionHost): Promise<PlanTodo[]> {
  const inbox = host.doc(INBOX_KIND)
  if (!inbox) throw new Error('The Inbox did not load; fix it in Settings, Extensions')
  const stored = await host.harness().snapshot(inbox, ROOT_CONVERSATION_ID, context)
  return ((stored?.items ?? []) as Item[])
    .filter(({ kind, owner, done }) => kind === 'todo' && owner === 'ultimate' && !done)
    .map(({ id, text, at, priority, approved, hold }) => ({
      id,
      text,
      at,
      priority: priority ?? 'normal',
      ...(approved && {
        approved: { conversation: approved.conversation, entry: approved.entry },
      }),
      ...(hold && { hold }),
    }))
}

export const actions = {
  ask: implementAction(AskAction, async (args, { host, signal }) => {
    const audience = field(args, 'audience')
    if (!servesPage(host, audience)) throw new Error('Expected the origin of a page of this server')
    const roots = new Map(
      (await host.projects()).map(({ root, running }) => [running?.url, root] as const),
    )
    const listed = (await host.invoke(
      'projects',
      'list',
      { local: true },
      signal,
    )) as RunningProject[]
    return Promise.all(
      listed
        .filter(({ current }) => !current)
        .map(async ({ name, url, tailnetPort }) => {
          const offer = (await postAction(
            { url, label: name },
            OfferAction.extension,
            OfferAction.name,
            { root: roots.get(url) ?? '', audience },
            AbortSignal.any([signal, AbortSignal.timeout(OFFER_TIMEOUT_MS)]),
          ).catch(meansNone)) as Partial<PlanGrant> | undefined
          return {
            project: { name, url, ...(tailnetPort && { tailnetPort }) },
            ...(isGrant(offer) && { offer: { grant: offer.grant, proof: offer.proof } }),
          }
        }),
    )
  }),
  offer: implementAction(OfferAction, (args, { host }) => {
    if (field(args, 'root') !== host.projectRoot) throw new Error('Another project runs here now')
    const audience = field(args, 'audience')
    if (!onThisMachine(host, audience)) throw new Error('Expected a page served by this machine')
    return host.handoff(audience, () => plan(host))
  }),
}
