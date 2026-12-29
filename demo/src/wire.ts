import type { ConsoleLine, EventKind, GameEvent, Generating, Job, LiveStats, Server } from '@shared/types.ts'
import type { Text } from '@shared/speech.ts'
import { detailOf, jobs, overview, recording, serverOf, type Recording } from './data.ts'

const MOST_LINES = 1500
const LOOK = 250
const JOB_TICK = 150
const AWAY = 90_000

interface Frame {
  ch: string
  d?: unknown[]
  first?: unknown[]
}

const wires = new Set<Wire>()
const muted = new Set<string>()
const since = new Map<string, number>()
const away = new Map<string, Map<string, number>>()
const missed = new Set<string>()
export const awake: ((id: string) => void)[] = []
let count = 1_000_000

export class Wire {
  static readonly OPEN = 1
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  readonly #channels = new Set<string>()

  constructor() {
    setTimeout(() => {
      this.readyState = Wire.OPEN
      wires.add(this)
      this.onopen?.()
    }, 20)
  }

  send(text: string) {
    const { sub, unsub } = JSON.parse(text) as { sub?: string; unsub?: string }
    if (unsub) this.#channels.delete(unsub)
    if (!sub) return
    this.#channels.add(sub)
    const first = recording.firsts[sub]
    if (first) queueMicrotask(() => this.#tell({ ch: sub, first }))
    if (sub !== 'changed' || missed.size === 0) return
    const areas = [...missed]
    missed.clear()
    queueMicrotask(() => this.#tell({ ch: sub, d: areas }))
  }

  hears(ch: string) {
    return this.#channels.has(ch)
  }

  hear(ch: string, d: unknown[]) {
    if (this.hears(ch)) this.#tell({ ch, d })
  }

  close() {
    wires.delete(this)
  }

  #tell(frame: Frame) {
    this.onmessage?.({ data: JSON.stringify(frame) })
  }
}

export const tell = (channel: string, items: unknown[]) => wires.forEach((wire) => wire.hear(channel, items))
export function changed(...areas: string[]) {
  if ([...wires].some((wire) => wire.hears('changed'))) tell('changed', areas)
  else for (const area of areas) missed.add(area)
}

export function patch(id: string, change: Partial<Server>) {
  Object.assign(serverOf(id), change)
  Object.assign(detailOf(id), change)
  Object.assign(overview().servers.find((server) => server.id === id) ?? {}, change)
  tell(`server:${id}`, [{ id, ...change }])
}

function keepLines(id: string, texts: string[]) {
  const channel = `console:${id}`
  const lines: ConsoleLine[] = texts.map((text) => ({ seq: ++count, text }))
  recording.firsts[channel] = [...(recording.firsts[channel] ?? []), ...lines].slice(-MOST_LINES)
  tell(channel, lines)
}

const clock = () => new Date().toTimeString().slice(0, 8)
export const echo = (id: string, text: string) => keepLines(id, [text])
export const print = (id: string, ...texts: string[]) =>
  keepLines(
    id,
    texts.map((text) =>
      serverOf(id).software === 'velocity' ? `[${clock()} INFO]: ${text}` : `[${clock()}] [Server thread/INFO]: ${text}`,
    ),
  )

export function happen(id: string, kind: EventKind, player: string | null = null, text: Text = '') {
  const event: GameEvent = { id: ++count, at: Date.now(), kind, player, text }
  const { replies } = recording
  for (const key of [`servers/${id}/events`, `servers/${id}/events?kind=${kind}`, `servers/${id}/events?player=${player}`])
    (replies[key] as GameEvent[] | undefined)?.unshift(event)
  overview().events.unshift({ ...event, server: id, serverName: serverOf(id).name })
  tell(`events:${id}`, [event])
}

export function work(server: string | null, title: Text, steps: Text[], finish: () => unknown, seconds = 2.5) {
  const job: Job = {
    id: `demo-${++count}`,
    server,
    title,
    state: 'running',
    quiet: false,
    step: steps[0] ?? '',
    progress: 0,
    startedAt: Date.now(),
    endedAt: null,
    error: null,
    result: null,
  }
  jobs().push(job)
  if (server) patch(server, { task: title })
  const show = () => tell('jobs', [{ ...job }])
  setTimeout(show)
  const timer = setInterval(() => {
    job.progress = Math.min(1, (Date.now() - job.startedAt) / (seconds * 1000))
    job.step = steps[Math.min(steps.length - 1, Math.floor(job.progress * steps.length))] ?? ''
    if (job.progress >= 1) {
      clearInterval(timer)
      job.result = finish() ?? null
      job.state = 'done'
      job.endedAt = Date.now()
      if (server) patch(server, { task: null })
      changed('servers', ...(server ? [`servers/${server}`] : []))
    }
    show()
  }, JOB_TICK)
  return { job: { ...job } }
}

const STARTING = (version: string) =>
  [
    [200, `Starting minecraft server version ${version}`],
    [350, 'Loading properties'],
    [500, 'Starting Minecraft server on *:25565'],
    [900, 'Preparing level "world"'],
    [1700, 'Preparing start region for dimension minecraft:overworld'],
    [2600, 'Done (2.418s)! For help, type "help"'],
  ] as const
const STARTING_PROXY = [
  [200, 'Booting up Velocity 3.5.1...'],
  [600, 'Listening on /[0:0:0:0:0:0:0:0]:25565'],
  [900, 'Done (0.62s)!'],
] as const

export const isUp = (id: string) => ['running', 'starting'].includes(serverOf(id).state)

export function start(id: string) {
  const { software, version } = serverOf(id)
  const lines = software === 'velocity' ? STARTING_PROXY : STARTING(version)
  const startedAt = Date.now()
  since.set(id, startedAt)
  patch(id, { state: 'starting', startedAt, online: [], cpu: 96, used: 420 * 1024 * 1024 })
  for (const [after, text] of lines) setTimeout(() => since.get(id) === startedAt && print(id, text), after)
  setTimeout(
    () => {
      if (since.get(id) !== startedAt) return
      patch(id, { state: 'running', cpu: 24 })
      happen(id, 'start')
      muted.delete(id)
      for (const hook of awake) hook(id)
    },
    lines.at(-1)![0] + 60,
  )
}

export function stop(id: string, hard = false) {
  muted.add(id)
  since.delete(id)
  if (!hard) {
    patch(id, { state: 'stopping' })
    print(id, 'Stopping server', 'Saving players', 'Saving worlds')
  }
  setTimeout(
    () => {
      if (since.has(id)) return
      delete recording.firsts[`stats:${id}`]
      patch(id, { state: 'stopped', online: [], cpu: null, used: null, tick: null, startedAt: null })
      happen(id, 'stop')
    },
    hard ? 200 : 1800,
  )
}

const CHUNK_TICK = 1000
const CHUNK_ROUNDS = 40
const building = new Map<string, { timer: ReturnType<typeof setInterval>; total: number }>()

function build(id: string) {
  const { total } = building.get(id)!
  const timer = setInterval(() => {
    const now = serverOf(id).generating
    if (!now || !isUp(id)) return halt(id)
    const chunks = Math.min(total, now.chunks + Math.ceil(total / CHUNK_ROUNDS))
    if (chunks < total) {
      const rate = total / CHUNK_ROUNDS
      return patch(id, {
        generating: { ...now, state: 'running', chunks, share: chunks / total, rate, left: Math.round((total - chunks) / rate) },
      })
    }
    clearInterval(timer)
    building.delete(id)
    print(id, `[Chunky] Task finished for ${now.world}. Processed: ${total} chunks (100.00%), Total time: 0:00:${CHUNK_ROUNDS}`)
    patch(id, { generating: { ...now, state: 'done', chunks, share: 1, rate: null, left: null } })
  }, CHUNK_TICK)
  building.set(id, { timer, total })
}

function halt(id: string) {
  clearInterval(building.get(id)?.timer)
  const now = serverOf(id).generating
  if (now) patch(id, { generating: { ...now, state: 'paused', rate: null, left: null } })
}

export function generate(id: string, radius: number, world: string) {
  clearInterval(building.get(id)?.timer)
  const total = Math.ceil((radius * 2) / 16) ** 2
  const fresh: Generating = { state: 'running', world, chunks: 0, share: 0, left: null, rate: null, note: null }
  if (!isUp(id)) start(id)
  patch(id, { generating: fresh })
  print(id, `[Chunky] Task started in ${world} at center 0, 0, and radius ${radius}.`)
  building.set(id, { timer: 0 as never, total })
  build(id)
}

export function steer(id: string, action: 'pause' | 'continue' | 'cancel') {
  if (action === 'pause') return halt(id)
  if (action === 'continue' && building.has(id)) return build(id)
  clearInterval(building.get(id)?.timer)
  building.delete(id)
  patch(id, { generating: null })
}

export function sendAway(id: string, name: string, forever = false) {
  const names = away.get(id) ?? new Map<string, number>()
  away.set(id, names.set(name, forever ? Infinity : Date.now() + AWAY))
  if (!serverOf(id).online.includes(name)) return
  print(id, `${name} left the game`)
  patch(id, { online: serverOf(id).online.filter((entry) => entry !== name) })
  happen(id, 'leave', name)
}
export const letBack = (id: string, name: string) => away.get(id)?.delete(name)

const isAway = (id: string, name: string) => (away.get(id)?.get(name) ?? 0) > Date.now()
const mentionsAway = (id: string, text: string) => [...(away.get(id)?.keys() ?? [])].some((name) => isAway(id, name) && text.includes(name))

function play({ ch, d }: Recording['tape'][number]) {
  const [kind, id = ''] = ch.split(':') as [string, string]
  if (muted.has(id)) return
  if (kind === 'console')
    keepLines(
      id,
      (d as ConsoleLine[]).map(({ text }) => text.replace(/^\[\d\d:\d\d:\d\d/, `[${clock()}`)).filter((text) => !mentionsAway(id, text)),
    )
  else if (kind === 'stats') {
    const stats = (d as LiveStats[]).map((entry) => ({ ...entry, at: Date.now() }))
    recording.firsts[ch] = stats
    tell(ch, stats)
  } else if (kind === 'server')
    for (const change of d as Server[])
      patch(id, {
        cpu: change.cpu,
        used: change.used,
        tick: change.tick,
        online: change.online.filter((name) => !isAway(id, name)),
      })
  else if (kind === 'events')
    for (const { kind: what, player, text } of d as GameEvent[]) if (!player || !isAway(id, player)) happen(id, what, player, text)
}

function idle(id: string) {
  const { cpu, memory } = serverOf(id)
  const next = Math.round(((cpu ?? 20) * 0.8 + (14 + Math.random() * 8) * 0.2) * 10) / 10
  const used = memory * 1024 * 1024 * 0.42
  const tick = serverOf(id).software === 'velocity' ? null : Math.round((5 + Math.random()) * 100) / 100
  patch(id, { cpu: next, used, tick })
  tell(`stats:${id}`, [
    {
      at: Date.now(),
      cpu: next,
      used,
      limit: memory * 1024 * 1024,
      tick,
      worst: tick && tick * 1.8,
      heap: used * 0.7,
      heapMax: memory * 1024 * 1024 * 0.7,
      pause: 0,
      sent: 1800,
      received: 600,
    } satisfies LiveStats,
  ])
}

export function rollTape() {
  const { length, start: begin, tape } = recording
  const recorded = new Set(tape.map(({ ch }) => ch.split(':')[1]))
  let round = 0
  let next = 0
  let looks = 0
  setInterval(() => {
    const now = Date.now() - begin
    if (now - round * length > 2 * length) {
      round = Math.floor(now / length)
      next = tape.findIndex(({ t }) => t >= now % length)
    }
    while (tape[next] && round * length + tape[next]!.t <= now) {
      play(tape[next]!)
      next = (next + 1) % tape.length
      if (next === 0) round++
    }
    if (++looks % 8 === 0) for (const id of since.keys()) if (!recorded.has(id) && serverOf(id).state === 'running') idle(id)
  }, LOOK)
}
