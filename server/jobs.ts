import { randomUUID } from 'node:crypto'
import { inner, m, packText, type Text } from '../shared/speech.ts'
import { STOPPED, type Job } from '../shared/types.ts'
import { reasonOf, Refusal, textOf } from './errors.ts'
import type { Live } from './live.ts'
import { inOwn } from './speech.ts'

const KEEP = 60

export interface JobControl {
  signal: AbortSignal
  step: (text: Text, progress?: number | null) => void
}

export type Jobs = ReturnType<typeof createJobs>

export function createTurns() {
  const turns = new Map<string, Promise<unknown>>()
  return <T>(place: string, work: () => Promise<T>): Promise<T> => {
    const turn = (turns.get(place) ?? Promise.resolve()).then(work, work)
    const over = () => void (turns.get(place) === turn && turns.delete(place))
    turns.set(place, turn)
    turn.then(over, over)
    return turn
  }
}

export function createJobs(live: Live) {
  const jobs = new Map<string, Job>()
  const stops = new Map<string, AbortController>()
  const busy = new Map<string, Job>()

  const tell = (job: Job) => live.publish('jobs', { ...job })

  const start = <T>(
    server: string | null,
    title: Text,
    work: (job: JobControl) => Promise<T>,
    quiet = false,
  ): { job: Job; done: Promise<T> } => {
    const running = server ? busy.get(server) : undefined
    if (running) throw new Refusal(409, m`Gerade läuft schon „${inner(running.title)}“. Warte, bis das fertig ist.`)
    const job: Job = {
      id: randomUUID(),
      server,
      title,
      state: 'running',
      quiet,
      step: '',
      progress: null,
      startedAt: Date.now(),
      endedAt: null,
      error: null,
      result: null,
    }
    const stop = new AbortController()
    jobs.set(job.id, job)
    stops.set(job.id, stop)
    if (server) busy.set(server, job)
    tell(job)
    let told = 0
    const control: JobControl = {
      signal: stop.signal,
      step(text, progress = null) {
        const same = packText(job.step) === packText(text)
        job.step = text
        job.progress = progress
        if (same && Date.now() - told < 150) return
        told = Date.now()
        tell(job)
      },
    }
    const finish = (state: 'done' | 'failed', error: Text | null) => {
      job.state = state
      job.error = error
      job.endedAt = Date.now()
      job.progress = state === 'done' ? 1 : job.progress
      stops.delete(job.id)
      if (server) busy.delete(server)
      tell(job)
      if (server) live.changed(`servers/${server}`, 'servers')
      const old = [...jobs.values()].filter((entry) => entry.state !== 'running')
      for (const entry of old.slice(0, Math.max(0, old.length - KEEP))) jobs.delete(entry.id)
    }
    const done = (async () => {
      await Promise.resolve()
      try {
        const result = await work(control)
        job.result = result ?? null
        finish('done', null)
        return result
      } catch (error) {
        finish('failed', stop.signal.aborted ? STOPPED : textOf(error))
        throw error
      }
    })()
    done.catch((error: unknown) => {
      if (!(error instanceof Refusal) && !stop.signal.aborted) console.error(`${inOwn(title)}:`, reasonOf(error))
    })
    return { job, done }
  }

  return {
    start,
    list: () => [...jobs.values()],
    find: (id: string) => jobs.get(id) ?? null,
    of: (server: string) => busy.get(server) ?? null,
    cancel(id: string) {
      stops.get(id)?.abort()
    },
  }
}
