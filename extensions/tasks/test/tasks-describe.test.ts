import { expect, it } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { createTestExtensionHost } from '../../../test/helpers.ts'
import { actions } from '../server.ts'

it('shortens the delivery gist without leaving half an emoji before the ellipsis', async () => {
  const prefix = 'a'.repeat(98)
  const task = {
    kind: 'board.delivery',
    input: { message: { id: 1, from: 7, to: 8, reply: false, text: `\n${prefix}😀 more` } },
  }
  const host = createTestExtensionHost({
    harness: () => ({
      commit: (read: (tx: { task: () => unknown }) => unknown) => read({ task: () => task }),
    }),
  })
  const result = await actions.describe({ ids: [1] }, { host } as ActionContext)
  expect(result[1]?.message?.gist).toBe(`${prefix}…`)
})
