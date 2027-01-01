import { join, relative } from 'node:path'
import { m, type Text } from '../shared/speech.ts'
import type { Review, Rhythm } from '../shared/types.ts'
import type { Database } from './db.ts'
import { listIn, readIn } from './fence.ts'
import { MOST_STATS, readStats } from './players.ts'
import type { Servers } from './servers.ts'
import { inParallel } from './web.ts'
import type { Worlds } from './worlds.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const WEEKS = 8
const FRESH = 5 * 60_000
const MOST_FILES = 3000

interface Visit {
  uuid: string
  name: string
  from: number
  until: number
}

export type Reviews = ReturnType<typeof createReviews>

export function* hoursOf(from: number, until: number): Generator<[start: Date, share: number]> {
  let at = from
  while (at < until) {
    const start = new Date(at)
    start.setMinutes(0, 0, 0)
    const end = Math.min(until, Math.max(at + 1, start.getTime() + HOUR))
    yield [start, end - at]
    at = end
  }
}

const dayOf = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
const weekday = (at: Date) => (at.getDay() + 6) % 7

export function rhythmOf(visits: Visit[], since: number, now: number): Rhythm {
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0))
  const spans = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0))
  for (const [start, share] of hoursOf(since, now)) spans[weekday(start)]![start.getHours()]! += share
  for (const { from, until } of visits)
    for (const [start, share] of hoursOf(Math.max(from, since), Math.min(until, now))) grid[weekday(start)]![start.getHours()]! += share
  const shown = grid.map((row, day) =>
    row.map((value, hour) => (spans[day]![hour]! > 0 ? Math.round((value / spans[day]![hour]!) * 100) / 100 : 0)),
  )
  const cells = shown.flatMap((row, day) => row.map((players, hour) => ({ day, hour, players })))
  const most = cells.reduce((best, cell) => (cell.players > best.players ? cell : best))
  const around = ({ day, hour }: { day: number; hour: number }) =>
    [-1, 0, 1].reduce((sum, shift) => {
      const at = (day * 24 + hour + shift + 168) % 168
      return sum + shown[Math.floor(at / 24)]![at % 24]!
    }, 0)
  const least = cells.reduce((best, cell) =>
    around(cell) < around(best) || (around(cell) === around(best) && Math.abs(cell.hour - 5) < Math.abs(best.hour - 5)) ? cell : best,
  )
  return {
    weeks: Math.max(1, Math.round((now - since) / (7 * DAY))),
    grid: shown,
    most: most.players > 0 ? most : null,
    least: most.players > 0 ? { day: least.day, hour: least.hour } : null,
  }
}

export function reviewOf(visits: Visit[], year: number, firsts: Map<string, number>): Omit<Review, 'years' | 'ever'> {
  const [begin, end] = [new Date(year, 0, 1).getTime(), new Date(year + 1, 0, 1).getTime()]
  const inside = visits
    .map((visit) => ({ ...visit, from: Math.max(begin, visit.from), until: Math.min(end, visit.until) }))
    .filter(({ from, until }) => until > from)
  const people = new Map<string, { name: string; uuid: string; seconds: number; days: Set<string> }>()
  const days = new Map<string, { time: number; people: Set<string> }>()
  const months = Array.from({ length: 12 }, () => 0)
  let longest: Review['longest'] = null
  for (const { uuid, name, from, until } of inside) {
    const person = people.get(uuid) ?? { name, uuid, seconds: 0, days: new Set<string>() }
    people.set(uuid, Object.assign(person, { name, seconds: person.seconds + (until - from) / 1000 }))
    if (!longest || (until - from) / 1000 > longest.seconds) longest = { name, uuid, seconds: Math.round((until - from) / 1000), at: from }
    for (const [start, share] of hoursOf(from, until)) {
      const key = dayOf(start)
      const day = days.get(key) ?? { time: 0, people: new Set<string>() }
      day.time += share
      day.people.add(uuid)
      days.set(key, day)
      person.days.add(key)
      months[start.getMonth()]! += share
    }
  }
  const moments = inside.flatMap(({ from, until }) => [
    { at: from, step: 1 },
    { at: until, step: -1 },
  ])
  let [now, crowd]: [number, Review['crowd']] = [0, null]
  for (const { at, step } of moments.sort((a, b) => a.at - b.at || a.step - b.step)) {
    now += step
    if (now > (crowd?.count ?? 0)) crowd = { count: now, at }
  }
  let streak: Review['streak'] = null
  for (const person of people.values()) {
    let [run, before] = [0, 0]
    for (const day of [...person.days].sort()) {
      const [y, month, date] = day.split('-').map(Number) as [number, number, number]
      const at = Date.UTC(y, month - 1, date)
      run = at - before === DAY ? run + 1 : 1
      before = at
      if (run > (streak?.days ?? 0)) streak = { name: person.name, uuid: person.uuid, days: run }
    }
  }
  const [busiest] = [...days].sort(([, a], [, b]) => b.time - a.time)
  const tenth = (time: number) => Math.round((time / HOUR) * 10) / 10
  return {
    year,
    hours: tenth(inside.reduce((sum, { from, until }) => sum + until - from, 0)),
    people: people.size,
    fresh: [...firsts].filter(([uuid, at]) => people.has(uuid) && at >= begin && at < end).length,
    visits: inside.length,
    days: days.size,
    months: months.map(tenth),
    longest,
    busiest: busiest ? { day: busiest[0], hours: tenth(busiest[1].time), people: busiest[1].people.size } : null,
    crowd,
    streak: streak && streak.days > 1 ? streak : null,
    top: [...people.values()]
      .sort((a, b) => b.seconds - a.seconds)
      .slice(0, 5)
      .map(({ name, uuid, seconds }) => ({ name, uuid, seconds: Math.round(seconds) })),
  }
}

type Counted = Record<string, Record<string, number>>
const sum = (group: Record<string, number> | undefined) => Object.values(group ?? {}).reduce((total, value) => total + value, 0)
const EVER: { label: Text; count: (counted: Counted) => number; show: (value: number) => Text }[] = [
  { label: m`Blöcke abgebaut`, count: (counted) => sum(counted['minecraft:mined']), show: (value) => m`${value}` },
  { label: m`Gegenstände hergestellt`, count: (counted) => sum(counted['minecraft:crafted']), show: (value) => m`${value}` },
  {
    label: m`Kreaturen besiegt`,
    count: (counted) => counted['minecraft:custom']?.['minecraft:mob_kills'] ?? 0,
    show: (value) => m`${value}`,
  },
  {
    label: m`Weg zurückgelegt`,
    count: (counted) =>
      Object.entries(counted['minecraft:custom'] ?? {}).reduce(
        (total, [name, value]) => (name.endsWith('_one_cm') ? total + value : total),
        0,
      ),
    show: (value) => m`${Math.round(value / 100_000)} km`,
  },
  { label: m`Mal gestorben`, count: (counted) => counted['minecraft:custom']?.['minecraft:deaths'] ?? 0, show: (value) => m`${value}` },
  { label: m`Mal gesprungen`, count: (counted) => counted['minecraft:custom']?.['minecraft:jump'] ?? 0, show: (value) => m`${value}` },
]

export function createReviews({ db, servers, worlds }: { db: Database; servers: Servers; worlds: Worlds }) {
  const kept = new Map<string, { until: number; value: unknown }>()
  const remember = async <T>(key: string, work: () => Promise<T> | T): Promise<T> => {
    const known = kept.get(key)
    if (known && known.until > Date.now()) return known.value as T
    const value = await work()
    if (kept.size > 500) kept.clear()
    kept.set(key, { until: Date.now() + FRESH, value })
    return value
  }
  const visitsOf = (server: string, since: number): Visit[] =>
    db.all<Visit>(
      `SELECT visits.uuid, players.name, joined_at AS 'from', coalesce(left_at, ?) AS until FROM visits
       JOIN players ON players.server_id = visits.server_id AND players.uuid = visits.uuid
       WHERE visits.server_id = ? AND coalesce(left_at, ?) > ? ORDER BY joined_at`,
      Date.now(),
      server,
      Date.now(),
      since,
    )

  const everOf = async (server: string): Promise<Review['ever']> => {
    const root = servers.folderOf(server)
    const folder = await worlds.placesOf(server).then(
      ({ stats }) => relative(root, stats),
      () => '',
    )
    const files = folder
      ? (await listIn(root, folder).catch(() => []))
          .map(({ name }) => name)
          .filter((file) => file.endsWith('.json'))
          .slice(0, MOST_FILES)
      : []
    const totals = EVER.map(() => 0)
    await inParallel(files, 16, async (file) => {
      const counted = readStats(await readIn(root, join(folder, file), MOST_STATS).catch(() => Buffer.alloc(0)))
      if (counted) EVER.forEach(({ count }, index) => (totals[index]! += count(counted)))
    })
    return EVER.flatMap(({ label, show }, index) => (totals[index]! > 0 ? [{ label, value: show(totals[index]!) }] : []))
  }

  return {
    rhythm(server: string): Promise<Rhythm> {
      servers.need(server)
      return remember(`rhythm ${server}`, () => {
        const now = Date.now()
        const visits = visitsOf(server, now - WEEKS * 7 * DAY)
        const since = Math.max(now - WEEKS * 7 * DAY, Math.min(now - 7 * DAY, visits[0]?.from ?? now))
        return rhythmOf(visits, since, now)
      })
    },
    review(server: string, wanted: number | null): Promise<Review> {
      servers.need(server)
      return remember(`review ${server} ${wanted}`, async () => {
        const first = db.get<{ at: number | null }>('SELECT min(joined_at) AS at FROM visits WHERE server_id = ?', server)?.at ?? Date.now()
        const [from, until] = [new Date(first).getFullYear(), new Date().getFullYear()]
        const years = Array.from({ length: until - from + 1 }, (_, index) => until - index)
        const year = wanted && years.includes(wanted) ? wanted : years[0]!
        const firsts = new Map(
          db
            .all<{ uuid: string; first_at: number }>('SELECT uuid, first_at FROM players WHERE server_id = ?', server)
            .map(({ uuid, first_at }) => [uuid, first_at]),
        )
        return {
          ...reviewOf(visitsOf(server, new Date(year, 0, 1).getTime()), year, firsts),
          years,
          ever: await everOf(server),
        }
      })
    },
  }
}
