import { expect, it } from 'vitest'
import { cell } from '../../lib/cell.web.ts'

it('notifies on a change, skips an equal value and stops after unsubscribe', () => {
  const value = cell(1)
  let calls = 0
  const unsubscribe = value.subscribe(() => calls++)
  value.set(1)
  expect(calls).toBe(0)
  value.set(2)
  expect([value.get(), calls]).toEqual([2, 1])
  unsubscribe()
  value.set(3)
  expect([value.get(), calls]).toEqual([3, 1])
})

it('notifies on an equal value with notifyOnEqual', () => {
  const value = cell('a', { notifyOnEqual: true })
  let calls = 0
  value.subscribe(() => calls++)
  value.set('a')
  expect(calls).toBe(1)
})
