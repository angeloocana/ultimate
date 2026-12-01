import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { expect, it, vi } from 'vitest'
import { provide } from '@/sdk/types.ts'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { registry } from '../../../../web/src/sdk/client.ts'
import { Review } from '../../../workspaces/landing-points.web.ts'
import { Landed } from '../../landed.solid.tsx'
import type { Landing } from '../../landings.web.ts'

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const fetch = async () => Response.json({ result: null })
  const clientStore = createStore({ fetch })
  const api = createApi(clientStore, { fetch })
  return {
    store: clientStore,
    api,
    reads: createReads(api, clientStore),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

const agent = createAgent()

const landing = (entry: number, feature: string, sha: string, base: string): Landing => ({
  type: 'landed',
  entry: parseEntryId(entry),
  root: parseConversationId(1),
  at: entry,
  sha,
  base,
  commits: 1,
  feature,
  compare: `https://diffshub.com/sample/project/compare/${base}...${sha}`,
})

it('names each landed row’s review and compare controls by its entry, not a label another contains', async () => {
  await registry.setLoaders({
    'extensions/local-review/web.solid.tsx': async () => ({
      default: { provides: [provide(Review, () => () => () => {})] },
    }),
  })
  renderSolid(() => (
    <Landed
      landings={[
        landing(20, 'Sidebar Polish', 'bbbbbbb', 'aaaaaaa'),
        landing(10, 'Sidebar', 'ccccccc', 'ddddddd'),
      ]}
      now={30}
    />
  ))
  await settle()
  const controls = agent
    .snapshot()
    .filter((item) => /^(Review|Compare)/.test(item.label ?? ''))
    .map((item) => item.label!)
  expect(controls).toHaveLength(4)
  for (const label of controls) {
    const found = await agent.query({ text: label })
    expect({ label, matches: Array.isArray(found) && found.map((item) => item.label) }).toEqual({
      label,
      matches: [label],
    })
  }
})
