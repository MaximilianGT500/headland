import type { Host, HostDay, HostPast, HostSample } from '../shared/types.ts'
import type { Database } from './db.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
export const KEPT_DAYS = 30
const POINTS = 180

export type Hosts = ReturnType<typeof createHosts>

const dayOf = (at: number) => {
  const date = new Date(at)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function createHosts({ db, look }: { db: Database; look: () => Promise<{ node: string; host: Host | null }[]> }) {
  const note = (node: string, host: Host | null, at = Date.now()) =>
    void db.run(
      'INSERT OR REPLACE INTO hosts (node, at, up, cpu, used, reserved, disk) VALUES (?, ?, ?, ?, ?, ?, ?)',
      node,
      Math.floor(at / MINUTE) * MINUTE,
      host && !host.problem ? 1 : 0,
      host?.cpu ?? null,
      host ? Math.round(host.used) : null,
      host ? Math.round(host.reserved) : null,
      host ? Math.round(host.diskUsed) : null,
    )
  const round = async () => {
    for (const { node, host } of await look()) note(node, host)
  }

  const counted = new Map<string, { minute: number; list: HostDay[] }>()
  const days = (node: string, now = Date.now()): HostDay[] => {
    const minute = Math.floor(now / MINUTE)
    const before = counted.get(node)
    if (before?.minute === minute) return before.list
    const list = countDays(node, now)
    counted.set(node, { minute, list })
    return list
  }
  const countDays = (node: string, now: number): HostDay[] => {
    const known = new Map(
      db
        .all<{ day: string; share: number }>(
          "SELECT date(at / 1000, 'unixepoch', 'localtime') AS day, avg(up) AS share FROM hosts WHERE node = ? AND at > ? GROUP BY 1",
          node,
          now - KEPT_DAYS * DAY,
        )
        .map(({ day, share }) => [day, share]),
    )
    return Array.from({ length: KEPT_DAYS }, (_, index) => {
      const day = dayOf(now - (KEPT_DAYS - 1 - index) * DAY)
      return { day, share: known.get(day) ?? null }
    })
  }

  return {
    note,
    round,
    days,
    past(node: string, hours: number): HostPast {
      const width = Math.max(MINUTE, Math.ceil((hours * 60) / POINTS) * MINUTE)
      return {
        days: days(node),
        samples: db.all<HostSample>(
          `SELECT (at / ?1) * ?1 AS at, round(avg(cpu), 4) AS cpu, cast(avg(used) AS INTEGER) AS used,
           cast(avg(reserved) AS INTEGER) AS reserved FROM hosts WHERE node = ?2 AND at >= ?3 GROUP BY at / ?1 ORDER BY 1`,
          width,
          node,
          Date.now() - hours * 60 * MINUTE,
        ),
      }
    },
    forget(node: string) {
      db.run('DELETE FROM hosts WHERE node = ?', node)
      counted.delete(node)
    },
    tidy: () => void db.run('DELETE FROM hosts WHERE at < ?', Date.now() - (KEPT_DAYS + 1) * DAY),
  }
}
