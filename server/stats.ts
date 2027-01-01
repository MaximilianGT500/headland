import { statfs } from 'node:fs/promises'
import { arch, availableParallelism, cpus, freemem, release, totalmem, type, uptime } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { Host, LiveStats, Sample } from '../shared/types.ts'
import type { Config } from './config.ts'
import type { Database } from './db.ts'
import type { Docker, RawStats } from './docker.ts'
import { reasonOf } from './errors.ts'
import { readTextIn } from './fence.ts'
import type { Live } from './live.ts'
import type { Servers, Unit } from './servers.ts'

const WATCHED = 2000
const IDLE = 10_000
const BUCKET = 30_000
const GB = 1024 ** 3
const DEMO_MACHINE = {
  cpus: 8,
  cpu: 0.23,
  uptime: 41 * 24 * 60 * 60,
  system: 'Linux 6.12, x64',
  memory: 32 * GB,
  used: 15.2 * GB,
  disk: 954 * GB,
  diskUsed: 311 * GB,
}
const DEMO_NODE = {
  cpus: 4,
  cpu: 0.11,
  uptime: 11 * 24 * 60 * 60,
  system: 'Linux 6.12, x64',
  memory: 16 * GB,
  used: 5.9 * GB,
  disk: 477 * GB,
  diskUsed: 98 * GB,
}
const POINTS = 240

const amount = z.number().min(-1).max(Number.MAX_SAFE_INTEGER)
const measureShape = z.object({ at: amount, tick: amount, worst: amount, heap: amount, max: amount, pause: amount })
export type Measure = z.infer<typeof measureShape>

interface Before {
  at: number
  cpu: number
  sent: number
  received: number
}

interface Sum {
  bucket: number
  count: number
  cpu: number
  used: number
  ticks: number
  tick: number
  players: number
}

export type Stats = ReturnType<typeof createStats>

export const usedMemory = ({ usage = 0, stats = {} }: RawStats['memory_stats']) =>
  Math.max(0, usage - (stats.inactive_file ?? stats.total_inactive_file ?? 0))

export function readMeasure(text: string, now = Date.now()): Measure | null {
  try {
    const { data } = measureShape.safeParse(JSON.parse(text))
    return data && Math.abs(now - data.at) < 15_000 ? data : null
  } catch {
    return null
  }
}

export function createStats({
  config,
  db,
  docker,
  live,
  servers,
  hosting,
}: {
  config: Config
  db: Database
  docker: Docker
  live: Live
  servers: Servers
  hosting: () => boolean
}) {
  const before = new Map<string, Before>()
  const sums = new Map<string, Sum>()
  const last = new Map<string, number>()
  const latest = new Map<string, LiveStats[]>()
  let running = false
  let dockerProblem: string | null = null

  const ticks = () => {
    const all = cpus().map(({ times }) => times)
    const total = all.reduce((sum, times) => sum + times.user + times.nice + times.sys + times.idle + times.irq, 0)
    return { total, idle: all.reduce((sum, { idle }) => sum + idle, 0) }
  }
  let work = { at: Date.now(), ...ticks(), share: null as number | null }
  const load = () => {
    if (work.share !== null && Date.now() - work.at < 5000) return work.share
    const { total, idle } = ticks()
    const span = total - work.total
    if (span > 0) work = { at: Date.now(), total, idle, share: Math.round((1 - (idle - work.idle) / span) * 1000) / 1000 }
    return work.share
  }

  const store = (id: string, sum: Sum) =>
    void db.run(
      'INSERT OR REPLACE INTO metrics (server_id, at, cpu, used, tick, players) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      sum.bucket,
      Math.round((sum.cpu / sum.count) * 10) / 10,
      Math.round(sum.used / sum.count),
      sum.ticks > 0 ? Math.round((sum.tick / sum.ticks) * 100) / 100 : null,
      sum.players,
    )

  const sample = async (unit: Unit) => {
    const { id, settings } = unit.stored
    const container = unit.container
    if (!container) return
    const [raw, text] = await Promise.all([
      docker.stats(container),
      readTextIn(join(config.folders.run, id), 'stand', 4096).catch(() => ''),
    ])
    if (unit.container !== container) return
    const now = Date.now()
    const cpu = raw.cpu_stats.cpu_usage.total_usage
    const nets = Object.values(raw.networks ?? {})
    const sent = nets.reduce((sum, net) => sum + net.tx_bytes, 0)
    const received = nets.reduce((sum, net) => sum + net.rx_bytes, 0)
    const past = before.get(id)
    before.set(id, { at: now, cpu, sent, received })
    if (!past || past.cpu > cpu) return
    const span = now - past.at
    const measure = readMeasure(text, now)
    const ticking = measure !== null && measure.tick >= 0
    const stats: LiveStats = {
      at: now,
      cpu: Math.round((cpu - past.cpu) / span / 1000) / 10,
      used: usedMemory(raw.memory_stats),
      limit: settings.memory * 1024 * 1024,
      tick: ticking ? measure.tick : null,
      worst: ticking ? measure.worst : null,
      heap: measure?.heap ?? null,
      heapMax: measure?.max ?? null,
      pause: measure?.pause ?? null,
      sent: Math.round(((sent - past.sent) / span) * 1000),
      received: Math.round(((received - past.received) / span) * 1000),
    }
    unit.stats = stats
    const recent = latest.get(id) ?? []
    recent.push(stats)
    if (recent.length > 90) recent.shift()
    latest.set(id, recent)
    live.publish(`stats:${id}`, stats)
    servers.tell(unit)

    const bucket = Math.floor(now / BUCKET) * BUCKET
    let sum = sums.get(id)
    if (sum && sum.bucket !== bucket) {
      store(id, sum)
      sum = undefined
    }
    sum ??= { bucket, count: 0, cpu: 0, used: 0, ticks: 0, tick: 0, players: 0 }
    sum.count += 1
    sum.cpu += stats.cpu
    sum.used += stats.used
    if (stats.tick !== null) {
      sum.ticks += 1
      sum.tick += stats.tick
    }
    sum.players = Math.max(sum.players, unit.online.size)
    sums.set(id, sum)
  }

  const round = async () => {
    if (running) return
    running = true
    try {
      const now = Date.now()
      const due = [...servers.units.values()].filter((unit) => {
        const { id } = unit.stored
        if (!unit.container) {
          before.delete(id)
          latest.delete(id)
          return false
        }
        const wait = live.watchers(`stats:${id}`) > 0 ? WATCHED : before.has(id) && !unit.stats ? WATCHED : IDLE
        return now - (last.get(id) ?? 0) >= wait - 100
      })
      await Promise.all(
        due.map((unit) => {
          last.set(unit.stored.id, now)
          return sample(unit).then(
            () => (dockerProblem = null),
            (error: unknown) => {
              if (unit.container) dockerProblem = reasonOf(error)
            },
          )
        }),
      )
    } finally {
      running = false
    }
  }
  const timer = setInterval(() => void round(), 1000)
  timer.unref()

  live.opens('stats', (id) => latest.get(id) ?? [])

  return {
    round,
    async history(id: string, minutes: number): Promise<Sample[]> {
      const now = Date.now()
      const width = Math.max(BUCKET, Math.ceil((minutes * 60_000) / POINTS / BUCKET) * BUCKET)
      return db.all<Sample>(
        `SELECT (at / ?1) * ?1 AS at, round(avg(cpu), 1) AS cpu, cast(avg(used) AS INTEGER) AS used, round(avg(tick), 2) AS tick,
         max(players) AS players FROM metrics WHERE server_id = ?2 AND at >= ?3 GROUP BY at / ?1 ORDER BY 1`,
        width,
        id,
        now - minutes * 60_000,
      )
    },
    async host(address: string | null): Promise<Host> {
      const { blocks, bsize, bavail } = await statfs(config.data)
      const machine = {
        cpus: availableParallelism(),
        cpu: load(),
        uptime: Math.round(uptime()),
        system: `${type()} ${/^\d+\.\d+/.exec(release())?.[0] ?? release()}, ${arch()}`,
        memory: totalmem(),
        used: totalmem() - freemem(),
        disk: blocks * bsize,
        diskUsed: (blocks - bavail) * bsize,
      }
      const needed = hosting()
      const version = needed
        ? await docker.version().catch((error: unknown) => {
            dockerProblem = reasonOf(error)
            return null
          })
        : null
      if (config.demo) Object.assign(machine, config.nodeKey ? DEMO_NODE : DEMO_MACHINE)
      return {
        ...machine,
        reserved: [...servers.units.values()]
          .filter(({ container }) => container)
          .reduce((sum, { stored }) => sum + stored.settings.memory * 1024 * 1024, 0),
        docker: version?.Version ?? null,
        problem: version || !needed ? null : dockerProblem,
        address,
      }
    },
    close() {
      clearInterval(timer)
      for (const [id, sum] of sums) if (servers.units.has(id)) store(id, sum)
      sums.clear()
    },
  }
}
