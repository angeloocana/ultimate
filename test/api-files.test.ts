import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { apiSource, contractOutline } from '../lib/api-files.ts'
import { temp } from './helpers.ts'

it('lists the unique events across both extension contracts and uses the server contract summary', async () => {
  const path = await temp('ultimate-api-files-')
  await writeFile(
    join(path, 'api.ts'),
    `/**
 * Tracks downloads.
 * The server owns their state.
 */
export const Finished = defineEvent<{ bytes: number }>('downloads.finished')
`,
  )
  await writeFile(
    join(path, 'refs.ts'),
    `/** Browser contracts. */
export const Finished = defineEvent('downloads.finished')
export const Started = defineEvent('downloads.started')
`,
  )

  expect(await contractOutline({ name: 'downloads', path, enabled: true })).toEqual({
    summary: 'Tracks downloads.',
    events: ['downloads.finished', 'downloads.started'],
  })
})

it('suggests extensions with a contract when the requested name has none', async () => {
  const withContract = await temp('ultimate-api-files-')
  const withoutContract = await temp('ultimate-api-files-')
  await writeFile(join(withContract, 'refs.ts'), '/** Browser-only contracts. */\n')

  await expect(
    apiSource(
      [
        { name: 'theme', path: withoutContract, enabled: true },
        { name: 'downloads', path: withContract, enabled: true },
      ],
      'theme',
    ),
  ).rejects.toThrow('No enabled extension "theme" with an api.ts or refs.ts; known: downloads')
})
