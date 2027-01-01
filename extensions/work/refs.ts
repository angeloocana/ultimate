/**
 * The plans of the other projects running on this machine. The server only passes one-time grants on; each project
 * hands its plan to the page itself, after admitting the device that asks. Browser-safe.
 */
import { actionRef } from '../../shared/extension-api.ts'
import type { Item, Priority } from '../inbox/refs.ts'

/** One open @ultimate to-do of another project: what its plan shows and nothing else. */
export type PlanTodo = Pick<Item, 'id' | 'text' | 'at' | 'approved' | 'hold'> & {
  priority: Priority
}
/** A running project, as `projectHref` and the project swatch take it. Names can repeat; `url` cannot. */
export type PlanProject = { name: string; url: string; tailnetPort?: number }
/** Opens one project's plan once, within 10 s, on the page it was issued for; `proof` comes back with the plan. */
export type PlanGrant = { grant: string; proof: string }

/** `{ audience }`, this page's origin → every other running project, with a `grant` when it offered its plan. */
export const AskAction = actionRef<
  { audience: string },
  { project: PlanProject; offer?: PlanGrant }[]
>('work', 'ask')
/** `{ root, audience }` → a grant for this project's plan. Another project's server asks; `root` must be this project. */
export const OfferAction = actionRef<{ root: string; audience: string }, PlanGrant>('work', 'offer')
