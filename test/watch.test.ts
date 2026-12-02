import { EventEmitter } from 'node:events'
import type { FSWatcher } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { closeOnWatchError } from '../lib/watch.ts'

it('reports a watch error with its folder and closes the watcher', () => {
  const close = vi.fn<() => void>()
  const watcher = Object.assign(new EventEmitter(), { close }) as unknown as FSWatcher
  const report = vi.fn<(message: string, error: Error) => void>()
  expect(closeOnWatchError(watcher, '/my-app/src', report)).toBe(watcher)
  const error = new Error('EMFILE')
  watcher.emit('error', error)
  expect(report).toHaveBeenCalledWith('Cannot watch /my-app/src:', error)
  expect(close).toHaveBeenCalledOnce()
})
