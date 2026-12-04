import { expect, it } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { createTestExtensionHost } from '../../../test/helpers.ts'
import { actions } from '../server.ts'

it('reports first start times, leaving out queued and gone tasks', async () => {
  const tasks = new Map<number, { startedAt?: number }>([
    [1, { startedAt: 0 }],
    [2, {}],
    [4, { startedAt: 1234 }],
  ])
  const host = createTestExtensionHost({
    harness: () => ({
      commit: (read: (tx: { task: (id: number) => unknown }) => unknown) =>
        read({ task: (id) => tasks.get(id) }),
    }),
  })

  await expect(actions.started({ ids: [1, 2, 3, 4] }, { host } as ActionContext)).resolves.toEqual({
    1: 0,
    4: 1234,
  })
})
