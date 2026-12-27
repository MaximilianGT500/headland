import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import { unpackText } from '../shared/speech.ts'
import { Spoken } from './errors.ts'
import type { Tasks } from './worker.ts'

interface Order {
  id: number
  name: string
  input: unknown[]
  done: (value: never) => void
  fail: (error: Error) => void
}

const IDLE = 60_000

export type Pool = ReturnType<typeof createPool>

export function createPool(width = Math.max(2, Math.min(8, availableParallelism() - 1))) {
  const idle: Worker[] = []
  const all = new Set<Worker>()
  const queue: Order[] = []
  const working = new Map<Worker, Order>()
  let counter = 0
  let closed = false
  let timer: NodeJS.Timeout | null = null

  const next = (worker: Worker) => {
    const order = queue.shift()
    if (!order) {
      idle.push(worker)
      worker.unref()
      timer ??= setTimeout(() => {
        timer = null
        for (const free of idle.splice(0)) {
          all.delete(free)
          void free.terminate()
        }
      }, IDLE)
      timer.unref()
      return
    }
    working.set(worker, order)
    worker.ref()
    worker.postMessage({ id: order.id, name: order.name, input: order.input })
  }

  const hire = () => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url))
    all.add(worker)
    worker.on('message', ({ id, value, error }: { id?: number; value?: unknown; error?: string }) => {
      const order = working.get(worker)
      if (!order || order.id !== id) return
      working.delete(worker)
      if (error === undefined) order.done(value as never)
      else order.fail(new Spoken(unpackText(error)))
      if (!closed) next(worker)
    })
    worker.on('error', (error) => {
      const order = working.get(worker)
      working.delete(worker)
      all.delete(worker)
      order?.fail(error instanceof Error ? error : new Error(String(error)))
      if (!closed && queue.length > 0) hire()
    })
    next(worker)
  }

  return {
    width,
    run: <Name extends keyof Tasks>(name: Name, ...input: Parameters<Tasks[Name]>) =>
      new Promise<ReturnType<Tasks[Name]>>((done, fail) => {
        queue.push({ id: ++counter, name, input, done, fail })
        const worker = idle.pop()
        if (worker) next(worker)
        else if (all.size < width) hire()
      }),
    async close() {
      closed = true
      if (timer) clearTimeout(timer)
      await Promise.all([...all].map((worker) => worker.terminate()))
    },
  }
}
