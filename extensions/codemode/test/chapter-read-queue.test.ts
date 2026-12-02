import { EventEmitter, getEventListeners } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'
import { readChapterOffThread } from '../chapters.ts'

type FakeWorker = EventEmitter & {
  terminated: number
  termination: PromiseWithResolvers<number>
  terminate(): Promise<number>
}

const started: string[] = []
let held = Promise.withResolvers<FakeWorker>()

vi.mock('node:worker_threads', () => ({
  Worker: class extends EventEmitter {
    terminated = 0
    termination = Promise.withResolvers<number>()
    constructor(_url: URL, { workerData }: { workerData: { database: string } }) {
      super()
      const { database } = workerData
      started.push(database)
      if (database === 'first') held.resolve(this)
      else queueMicrotask(() => this.emit('message', database))
    }
    terminate() {
      this.terminated++
      return this.termination.promise
    }
  },
}))

beforeEach(() => {
  started.length = 0
  held = Promise.withResolvers<FakeWorker>()
})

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
  await expect(Promise.race([queued, Promise.resolve('pending')])).rejects.toBe(
    controller.signal.reason,
  )
  worker.emit('message', 'first')

  const outcomes = await results
  expect(started).toEqual(['first', 'next'])
  expect(outcomes).toEqual([
    { status: 'fulfilled', value: 'first' },
    { status: 'rejected', reason: controller.signal.reason },
    { status: 'fulfilled', value: 'next' },
  ])
})

it('terminates an active worker on abort and waits for it before starting the next read', async () => {
  const controller = new AbortController()
  const first = readChapterOffThread('first', 'conversations', [], controller.signal)
  const worker = await held.promise
  const next = readChapterOffThread('next', 'conversations', [])

  controller.abort(new Error('stopped'))
  expect(worker.terminated).toBe(1)
  await expect(first).rejects.toThrow('stopped')
  await Promise.resolve()
  expect(started).toEqual(['first'])

  worker.emit('exit', 1)
  await Promise.resolve()
  expect(started).toEqual(['first'])

  worker.termination.resolve(1)
  await expect(next).resolves.toBe('next')
  expect(started).toEqual(['first', 'next'])
  expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
})

it('rejects when a chapter worker exits without posting and still runs the next read', async () => {
  const first = readChapterOffThread('first', 'conversations', [])
  const worker = await held.promise
  const next = readChapterOffThread('next', 'conversations', [])

  worker.emit('exit', 1)
  await expect(Promise.race([first, Promise.resolve('pending')])).rejects.toThrow(
    'Chapter read worker exited with code 1 without an answer',
  )
  await expect(next).resolves.toBe('next')
  expect(started).toEqual(['first', 'next'])
})
