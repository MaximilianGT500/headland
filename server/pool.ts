import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import { m, unpackText } from '../shared/speech.ts'
import { Spoken } from './errors.ts'
import type { Tasks } from './worker.ts'

interface Order {
  id: number
  name: string
  input: unknown[]
  done: (value: never) => void
  fail: (error: Error) => void
  limit?: NodeJS.Timeout
}

const IDLE = 60_000
const PATIENCE = 6 * 60 * 60_000

export type Pool = ReturnType<typeof createPool>

export function createPool(width = Math.max(2, Math.min(8, availableParallelism() - 1)), patience = PATIENCE) {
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
    order.limit = setTimeout(() => {
      lost(worker, new Spoken(m`Das hat zu lange gedauert. Versuch es noch einmal.`))
      void worker.terminate()
    }, patience)
    order.limit.unref()
  }

  const lost = (worker: Worker, error: Error) => {
    if (!all.delete(worker) || closed) return
    const place = idle.indexOf(worker)
    if (place >= 0) idle.splice(place, 1)
    const order = working.get(worker)
    working.delete(worker)
    clearTimeout(order?.limit)
    order?.fail(error)
    if (!closed && queue.length > 0) hire()
  }

  const hire = () => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url))
    all.add(worker)
    worker.on('message', ({ id, value, error }: { id?: number; value?: unknown; error?: string }) => {
      const order = working.get(worker)
      if (!order || order.id !== id) return
      working.delete(worker)
      clearTimeout(order.limit)
      if (error === undefined) order.done(value as never)
      else order.fail(new Spoken(unpackText(error)))
      if (!closed) next(worker)
    })
    worker.on('error', (error) => lost(worker, error instanceof Error ? error : new Error(String(error))))
    worker.on('exit', () => lost(worker, new Spoken(m`Auf dem Server ist etwas schiefgegangen`)))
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
