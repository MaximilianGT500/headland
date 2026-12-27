import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { Job, Server, ServerDetail } from '@shared/types.ts'
import { queries } from './api.ts'

const SENT_AWAY = 4001

type Handler = (items: unknown[], first: boolean) => void

const channels = new Map<string, Set<Handler>>()
const listeners = new Set<() => void>()
let socket: WebSocket | null = null
let delay = 500
let connected = false
let timer: ReturnType<typeof setTimeout> | null = null

const say = (call: object) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(call))

function mark(next: boolean) {
  if (connected === next) return
  connected = next
  for (const listener of listeners) listener()
}

function connect() {
  timer = null
  if (channels.size === 0 || socket) return
  const opened = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`)
  socket = opened
  opened.onopen = () => {
    const again = delay > 500
    delay = 500
    mark(true)
    for (const channel of channels.keys()) say({ sub: channel })
    if (again) void queries.invalidateQueries()
  }
  opened.onmessage = (event: MessageEvent<string>) => {
    const { ch, d, first } = JSON.parse(event.data) as { ch: string; d?: unknown[]; first?: unknown[] }
    for (const handler of channels.get(ch) ?? []) handler(first ?? d ?? [], first !== undefined)
  }
  opened.onclose = ({ code }) => {
    if (socket === opened) socket = null
    mark(false)
    if (code === SENT_AWAY) void queries.invalidateQueries()
    if (channels.size === 0) return
    timer ??= setTimeout(connect, delay)
    delay = Math.min(10_000, delay * 1.7)
  }
}

export function subscribe(channel: string, handler: Handler): () => void {
  const known = channels.get(channel)
  if (known) {
    known.add(handler)
    say({ unsub: channel })
    say({ sub: channel })
  } else {
    channels.set(channel, new Set([handler]))
    if (!say({ sub: channel }) && !socket && !timer) connect()
  }
  return () => {
    const handlers = channels.get(channel)
    handlers?.delete(handler)
    if (handlers?.size === 0) {
      channels.delete(channel)
      say({ unsub: channel })
    }
  }
}

export function useLive<T>(channel: string | null, handler: (items: T[], first: boolean) => void) {
  const latest = useRef(handler)
  useEffect(() => {
    latest.current = handler
  })
  useEffect(() => (channel ? subscribe(channel, (items, first) => latest.current(items as T[], first)) : undefined), [channel])
}

export const useConnected = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => connected,
  )

let jobs: Job[] = []
const jobListeners = new Set<() => void>()
const ended = new Set<(job: Job) => void>()

export function takeJobs(items: Job[], first: boolean) {
  const known = new Map(first ? [] : jobs.map((job) => [job.id, job]))
  for (const job of items) {
    const before = known.get(job.id)
    known.set(job.id, job)
    if (!first && job.state !== 'running' && before?.state !== job.state) for (const listener of ended) listener(job)
  }
  jobs = [...known.values()].slice(-60)
  for (const listener of jobListeners) listener()
}

export const useJobs = () =>
  useSyncExternalStore(
    (listener) => {
      jobListeners.add(listener)
      return () => jobListeners.delete(listener)
    },
    () => jobs,
  )

export const onJobEnd = (listener: (job: Job) => void) => {
  ended.add(listener)
  return () => void ended.delete(listener)
}

export function waitForJob(id: string): Promise<Job> {
  const known = jobs.find((job) => job.id === id)
  if (known && known.state !== 'running') return Promise.resolve(known)
  return new Promise((done) => {
    const stop = onJobEnd((job) => {
      if (job.id !== id) return
      stop()
      done(job)
    })
  })
}

export function takeServer(patch: Partial<Server> & { id: string }) {
  queries.setQueriesData<Server[]>({ queryKey: ['servers'] }, (before) =>
    Array.isArray(before) ? before.map((server) => (server.id === patch.id ? { ...server, ...patch } : server)) : before,
  )
  queries.setQueriesData<ServerDetail>({ queryKey: [`servers/${patch.id}`] }, (before) => (before ? { ...before, ...patch } : before))
}

export function takeChanges(areas: string[]) {
  const wanted = new Set(areas)
  void queries.invalidateQueries({
    predicate: ({ queryKey }) => {
      const area = String(queryKey[0])
      return (
        [...wanted].some((entry) => area === entry || (entry !== 'servers' && area.startsWith(`${entry}/`))) ||
        (wanted.has('servers') && area === 'overview')
      )
    },
  })
}
