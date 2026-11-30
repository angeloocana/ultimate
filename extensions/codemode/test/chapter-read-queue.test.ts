import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { readChapterOffThread } from '../chapters.ts'

const started: string[] = []
const held = Promise.withResolvers<EventEmitter>()

vi.mock('node:worker_threads', () => ({
  Worker: class extends EventEmitter {
    constructor(_url: URL, { workerData }: { workerData: { database: string } }) {
      super()
      const { database } = workerData
      started.push(database)
      if (database === 'first') held.resolve(this)
      else queueMicrotask(() => this.emit('message', database))
    }
  },
}))

it('skips a cancelled queued chapter read without starting a worker or blocking the next read', async () => {
  const first = readChapterOffThread('first', 'conversations', [])
  const worker = await held.promise
  const controller = new AbortController()
  const queued = readChapterOffThread('cancelled', 'conversations', [], controller.signal)
  const next = readChapterOffThread('next', 'conversations', [])
  const results = Promise.allSettled([first, queued, next])

  await Promise.resolve()
  expect(started).toEqual(['first'])
  controller.abort()
  worker.emit('message', 'first')

  const outcomes = await results
  expect(started).toEqual(['first', 'next'])
  expect(outcomes).toEqual([
    { status: 'fulfilled', value: 'first' },
    { status: 'rejected', reason: controller.signal.reason },
    { status: 'fulfilled', value: 'next' },
  ])
})
