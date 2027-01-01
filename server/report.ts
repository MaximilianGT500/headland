import { inner, m, type Text } from '../shared/speech.ts'
import type { Database } from './db.ts'
import type { Notify } from './notify.ts'
import type { Servers } from './servers.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const EVERY = 10 * 60_000
const MORNING = 9 * HOUR
const LATEST = 2 * DAY
const NAMED = 5

export interface Week {
  people: { name: string; hours: number }[]
  fresh: string[]
  crashes: number
  most: number
}

export function mondayOf(now: number): number {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7))
  return day.getTime()
}

const tenth = (value: number) => Math.round(value * 10) / 10

export function tellWeek({ people, fresh, crashes, most }: Week): Text {
  const hours = tenth(people.reduce((sum, person) => sum + person.hours, 0))
  const best = people[0]!
  const parts: Text[] = [
    ...(people.length === 1
      ? [m`Nur ${best.name} war da, ${hours} Stunden lang.`]
      : [m`${people.length} Personen spielten zusammen ${hours} Stunden.`, m`Am längsten: ${best.name} mit ${tenth(best.hours)} Stunden.`]),
    ...(most > 1 ? [m`Gleichzeitig waren es bis zu ${most}.`] : []),
    ...(fresh.length > 0
      ? [m`Neu dabei: ${{ list: [...fresh.slice(0, NAMED), ...(fresh.length > NAMED ? [`+${fresh.length - NAMED}`] : [])] }}.`]
      : []),
    ...(crashes === 1 ? [m`Der Server ist einmal abgestürzt.`] : crashes > 1 ? [m`Der Server ist ${crashes} Mal abgestürzt.`] : []),
  ]
  return parts.reduce((all, part) => m`${inner(all)} ${inner(part)}`)
}

export function createReports({ db, notify, servers }: { db: Database; notify: Notify; servers: Servers }) {
  const weekOf = (server: string, from: number, until: number): Week | null => {
    const people = db
      .all<{ name: string; ms: number }>(
        `SELECT players.name, sum(min(coalesce(visits.left_at, ?1), ?1) - max(visits.joined_at, ?2)) AS ms FROM visits
         JOIN players ON players.server_id = visits.server_id AND players.uuid = visits.uuid
         WHERE visits.server_id = ?3 AND visits.joined_at < ?1 AND coalesce(visits.left_at, ?1) > ?2 GROUP BY visits.uuid ORDER BY ms DESC`,
        until,
        from,
        server,
      )
      .map(({ name, ms }) => ({ name, hours: ms / HOUR }))
    if (people.length === 0) return null
    return {
      people,
      fresh: db
        .all<{ name: string }>(
          'SELECT name FROM players WHERE server_id = ? AND first_at >= ? AND first_at < ? ORDER BY first_at',
          server,
          from,
          until,
        )
        .map(({ name }) => name),
      crashes: db.get<{ n: number }>(
        "SELECT count(*) AS n FROM events WHERE server_id = ? AND kind = 'crash' AND at >= ? AND at < ?",
        server,
        from,
        until,
      )!.n,
      most:
        db.get<{ n: number | null }>(
          'SELECT max(players) AS n FROM metrics WHERE server_id = ? AND at >= ? AND at < ?',
          server,
          from,
          until,
        )!.n ?? 0,
    }
  }
  const round = (now = Date.now()) => {
    const monday = mondayOf(now)
    if (now < monday + MORNING || now > monday + LATEST || db.readSetting<number>('weekly') === monday) return
    db.writeSetting('weekly', monday)
    for (const unit of servers.units.values()) {
      const week = weekOf(unit.stored.id, mondayOf(monday - DAY), monday)
      if (week) notify.weekly(unit, m`Die Woche auf ${unit.stored.name}`, tellWeek(week))
    }
  }
  const timer = setInterval(round, EVERY)
  timer.unref()
  return { round, weekOf, close: () => clearInterval(timer) }
}
