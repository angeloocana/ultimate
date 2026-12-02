import { expect, it } from 'vitest'
import { declaredExtensions } from '../lib/declared.ts'

it('reads literal arrays, also wrapped in as const or satisfies', () => {
  expect(
    declaredExtensions(
      "export const requires = ['a', 'b'] as const\nexport const wants = ['c'] satisfies string[]\n",
    ),
  ).toEqual({ requires: ['a', 'b'], wants: ['c'] })
  expect(declaredExtensions("export const tier = 'core'\n")).toEqual({ requires: [], wants: [] })
})

it('ignores a type export named requires', () => {
  expect(
    declaredExtensions(
      'type requires = string\nexport type { requires }\nexport { type requires as wants }\n',
      'x/api.ts',
    ),
  ).toEqual({ requires: [], wants: [] })
})

it('rejects requires declared through another export', () => {
  expect(() =>
    declaredExtensions("const requires = ['a']\nexport { requires }\n", 'x/api.ts'),
  ).toThrow(
    'x/api.ts: declare requires as `export const requires = [...]`, not through another export',
  )
})

it('rejects a non-literal element and a syntax error', () => {
  expect(() => declaredExtensions("const a = 'a'\nexport const wants = [a]\n")).toThrow(
    'api.ts: export const wants must be an array of extension names as string literals',
  )
  expect(() => declaredExtensions('export const requires = [', 'x/api.ts')).toThrow(/^x\/api\.ts: /)
})
