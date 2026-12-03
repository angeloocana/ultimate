import { describe, expect, it } from 'vitest'
import { elidePath, formatBytes, formatTokens } from '../../web/src/sdk/format.ts'

describe('elidePath', () => {
  it('returns paths that already fit within max unchanged', () => {
    expect(elidePath('~/dev/ultimate', 40)).toBe('~/dev/ultimate')
    expect(elidePath('/very-long-top-level-dir', 24)).toBe('/very-long-top-level-dir')
    expect(elidePath('single-segment', 14)).toBe('single-segment')
  })

  it('keeps existing output for multi-segment paths that already fit', () => {
    expect(elidePath('~/dev/very/deep/nested/project/src/file.ts', 40)).toBe(
      '~/dev/…/deep/nested/project/src/file.ts',
    )
    expect(elidePath('/Users/alice/projects/my-app/src/Button.tsx', 40)).toBe(
      '/Users/…/projects/my-app/src/Button.tsx',
    )
    expect(elidePath('src/deep/nested/components/ui/button.tsx', 30)).toBe(
      'src/…/components/ui/button.tsx',
    )
  })

  it('elides 1- and 2-segment paths without corrupting or lengthening them', () => {
    const cases: [string, number][] = [
      ['/very-long-top-level-dir', 20],
      ['~/my-very-long-workspace-folder-name', 34],
      ['single-very-long-segment', 15],
      ['foo/very-long-file-name-here.ts', 20],
      ['very-long-folder-name/file.ts', 20],
      ['~/dev/very-long-workspace-name', 20],
    ]
    for (const [path, max] of cases) {
      const result = elidePath(path, max)
      expect(result.length, `${path} (max ${max}) -> ${result}`).toBeLessThanOrEqual(max)
      expect(result.length, `${path} (max ${max}) -> ${result}`).toBeLessThan(path.length)
      expect(result).not.toContain('//…/')
      expect(result).not.toContain('~//…/')
    }
    expect(elidePath('/very-long-top-level-dir', 20)).toBe('/very-long…level-dir')
    expect(elidePath('~/my-very-long-workspace-folder-name', 34)).toBe(
      '~/my-very-long-wo…pace-folder-name',
    )
    expect(elidePath('single-very-long-segment', 15)).toBe('single-…segment')
  })

  it.each([
    [`${'🙂'.repeat(10)}/longname`, 6, '🙂…me'],
    ['longx😀z', 6, 'lon…z'],
    ['🙂/middle/x', 5, '…/x'],
  ])('keeps whole emoji when shortening %s to %i units', (path, max, expected) => {
    expect(elidePath(path, max)).toBe(expected)
  })

  it('counts /…/ as three characters and never produces double slashes or exceeds max', () => {
    const exactTail = elidePath('~/dev/foo/bar/baz', 14)
    expect(exactTail).toBe('~/dev/…/baz')
    expect(exactTail.length).toBeLessThanOrEqual(14)

    const trimmedHead = elidePath('~/development/foo/bar', 15)
    expect(trimmedHead).toBe('~/develop/…/bar')
    expect(trimmedHead.length).toBeLessThanOrEqual(15)

    const slashBoundary = elidePath('/very-long-dir/sub/file.ts', 11)
    expect(slashBoundary).toBe('/…/file.ts')
    expect(slashBoundary.length).toBeLessThanOrEqual(11)

    const homeSlashBoundary = elidePath('~/very-long-dir/sub/file.ts', 12)
    expect(homeSlashBoundary).toBe('~/…/file.ts')
    expect(homeSlashBoundary.length).toBeLessThanOrEqual(12)

    const longTail = elidePath('/a/b/very-long-final-segment-exceeding-max', 20)
    expect(longTail.length).toBeLessThanOrEqual(20)
    expect(longTail).not.toContain('//…/')
  })
})

it('rounds before picking the unit, so a value just under a boundary reads in the next one', () => {
  expect([9949, 9999, 999_499, 999_999, 9_999_999].map(formatTokens)).toEqual([
    '9.9k',
    '10k',
    '999k',
    '1.0M',
    '10M',
  ])
  expect([1024 * 1024 - 1, 1024 ** 3 - 1].map(formatBytes)).toEqual(['1.0 MB', '1.0 GB'])
})
