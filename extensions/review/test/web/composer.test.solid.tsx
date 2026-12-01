import { expect, it, vi } from 'vitest'
import { allowAgentNameCollisions, renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { Composer } from '../../comment.solid.tsx'

vi.mock('@/sdk/solid', () => ({
  PromptBox: (props: { name: string }) => <textarea name={props.name} />,
}))

it('names each line composer after its line and side, so a recording attaches to the right one', () => {
  allowAgentNameCollisions(
    'three composers side by side only to compare names',
    'Cancel review comment',
  )
  for (const comment of [
    { file: 'src/app.ts', side: 'new' as const, start: 3, end: 3 },
    { file: 'src/app.ts', side: 'old' as const, start: 3, end: 3 },
    { file: 'src/app.ts', side: 'new' as const, start: 8, end: 9 },
  ])
    renderSolid(() => (
      <Composer comment={comment} submit="Add" onSubmit={() => true} onCancel={() => {}} />
    ))
  const names = [...document.querySelectorAll('textarea')].map((field) => field.name)
  expect(new Set(names).size).toBe(3)
  expect(names[0]).toMatch(/^the review comment on .*src\/app\.ts.*\(new\)$/)
})
