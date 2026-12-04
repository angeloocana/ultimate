import { expect, it } from 'vitest'
import { criteriaOf, sectionsOf, verbatim } from '../../body.shared.ts'
import { criteriaCounts, criteriaOfBody, raise } from '../../progress.shared.ts'

const body = [
  'Request: pick 1a.',
  'Selected approach: a <projects> section.',
  'Scope in: extensions/messages. Out: UI.',
  'Acceptance criteria:',
  '1. <projects> lists projects.',
  '2. pnpm check passes,',
  '   with tests.',
  'Risks: render cost.',
].join('\n')

it('splits a coordinator body at its section labels', () => {
  expect(sectionsOf(body)).toEqual([
    { label: 'Request', text: 'pick 1a.' },
    { label: 'Selected approach', text: 'a <projects> section.' },
    { label: 'Scope', text: 'in: extensions/messages. Out: UI.' },
    {
      label: 'Acceptance criteria',
      text: '1. <projects> lists projects.\n2. pnpm check passes,\n   with tests.',
    },
    { label: 'Risks', text: 'render cost.' },
  ])
  expect(criteriaOf(sectionsOf(body)![3].text)).toEqual([
    '<projects> lists projects.',
    'pnpm check passes, with tests.',
  ])
  expect(sectionsOf('Just *Markdown*\n\n- a list')).toBeUndefined()
})

it('keeps example headings inside the plan section that contains the fence', () => {
  const example = '```md\nAcceptance criteria:\n- This is an example.\n```'
  const withExample = `Request: Document the syntax\n${example}\nRisks: None`
  expect(criteriaOfBody(withExample)).toBeUndefined()
  expect(sectionsOf(withExample)).toEqual([
    { label: 'Request', text: `Document the syntax\n${example}` },
    { label: 'Risks', text: 'None' },
  ])
})

it.each(['Request: Document the syntax\n```x```', 'Request: ```md\n# Example\n```'])(
  'finds the criteria after %s',
  (request) => {
    expect(criteriaOfBody(`${request}\nAcceptance criteria:\n1. The real item`)).toEqual([
      'The real item',
    ])
  },
)

it('keeps a fenced list within the criterion it illustrates', () => {
  const withExample = [
    'Acceptance criteria:',
    '1. Document this example:',
    '```md',
    'Risks:',
    '- An example risk',
    '```',
    '2. Report the result',
  ].join('\n')
  expect(criteriaOfBody(withExample)).toEqual([
    'Document this example: ```md Risks: - An example risk ```',
    'Report the result',
  ])
})

it('keeps tags and line breaks as written, outside code', () => {
  expect(verbatim('a <projects>\nb `<x>`\n\n```\n<y>\n```')).toBe(
    'a &lt;projects>  \nb `<x>`\n\n```\n<y>\n```',
  )
})

it('counts confirmed criteria and estimates of the rest, and confirms all once done', () => {
  const estimates = {
    'pnpm check passes, with tests.': { state: 'looks_done' as const, at: 4 },
  }
  expect(criteriaCounts({ status: 'planning', body, met: [1] }, estimates)).toEqual({
    total: 2,
    confirmed: 1,
    estimated: 1,
  })
  expect(criteriaCounts({ status: 'done', body }, estimates)).toEqual({
    total: 2,
    confirmed: 2,
    estimated: 0,
  })
})

it('keeps estimates for a criterion named __proto__ after a JSON round-trip', () => {
  const estimates = raise(['__proto__'], {}, { ['__proto__']: { state: 'looks_done', at: 4 } })
  const epic = { status: 'planning', body: 'Acceptance criteria:\n1. __proto__' }
  expect(criteriaCounts(epic, JSON.parse(JSON.stringify(estimates)))).toEqual({
    total: 1,
    confirmed: 0,
    estimated: 1,
  })
})
