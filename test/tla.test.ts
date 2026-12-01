import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { expectation, outcome } from '../scripts/tla.ts'

let folder: string | undefined
afterEach(() => folder && rmSync(folder, { recursive: true, force: true }))

it('reads a pass, a violated invariant and anything else, such as a Java launch error, as an error', () => {
  expect(
    outcome('1234 distinct states found\nModel checking completed. No error has been found.'),
  ).toBe('pass')
  expect(
    outcome('Error: Invariant OneReport is violated.\nThe behavior up to this point is:'),
  ).toBe('OneReport')
  expect(outcome('undefined\n\nspawnSync java ENOENT')).toBe('error')
})

it('requires the expect header on a config', () => {
  folder = mkdtempSync(join(tmpdir(), 'tla-config-'))
  const config = (name: string, text: string) => {
    const path = join(folder!, name)
    writeFileSync(path, text)
    return path
  }
  expect(expectation(config('pass.cfg', '\\* expect: pass\nINVARIANT OneReport\n'))).toBe('pass')
  expect(expectation(config('broken.cfg', '\\* expect: OneReport\nINVARIANT OneReport\n'))).toBe(
    'OneReport',
  )
  const bare = config('bare.cfg', 'INVARIANT OneReport\n')
  expect(() => expectation(bare)).toThrow(`${bare}: first line must be "\\* expect: pass"`)
})
