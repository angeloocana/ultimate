/** Limits: read the last saved subscription usage without requesting another reading. */
import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { Tx } from '@earendil-works/pi-durable'
import { defineApi } from '../../shared/extension-api.ts'
import type { Reading } from './refs.ts'

export type { Reading }

export type LimitsService = {
  /** Latest saved reading for this provider, if any. Its timestamp is that of the last good reading. */
  reading(provider: string, tx?: Tx): Promise<Reading | undefined>
  /** A reading carried by a response itself, before the advisory snapshot has been published. */
  fromResponse(message: AssistantMessage, now: number): Reading | undefined
}

/** Subscription usage. `want` it so the consumer can work without limits. */
export const LimitsApi = defineApi<LimitsService>()('limits')
