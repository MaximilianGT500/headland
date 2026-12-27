import { m, packText, unpackText, type Text } from '../shared/speech.ts'
import type { EventKind, GameEvent } from '../shared/types.ts'
import type { Database } from './db.ts'

const DAY = 24 * 60 * 60 * 1000
const KEEP_EVENTS = 30 * DAY
const KEEP_FINE = 2 * DAY
const KEEP_METRICS = 30 * DAY
const REMEMBERED = 2000

export type History = ReturnType<typeof createHistory>

const HEARD = new Set<EventKind>(['chat', 'command', 'death', 'advancement'])

export const emptyUuid = (name: string) => `offline:${name.toLowerCase()}`

const read = <T extends GameEvent>(row: T): T => ({
  ...row,
  text: typeof row.text !== 'string' ? row.text : HEARD.has(row.kind) ? m`${row.text}` : unpackText(row.text),
})

export function createHistory(db: Database, live: { publish: (channel: string, item: unknown) => void }) {
  const write = (server: string, kind: EventKind, player: string | null, text: Text) => {
    const at = Date.now()
    const id = db.add(
      'INSERT INTO events (server_id, at, kind, player, text) VALUES (?, ?, ?, ?, ?)',
      server,
      at,
      kind,
      player,
      HEARD.has(kind) ? String(text).slice(0, 500) : packText(text),
    )
    live.publish(`events:${server}`, read({ id, at, kind, player, text }))
  }

  const past = new Map<string, string[]>()
  const visitorsOf = (servers: string, from: number, until: number) => {
    const key = `${from} ${servers}`
    const known = past.get(key)
    if (known) return known
    const list = db
      .all<{ uuid: string }>(
        `SELECT DISTINCT uuid FROM visits
         WHERE joined_at < ? AND joined_at >= ? AND +server_id IN (SELECT value FROM json_each(?))`,
        until,
        from,
        servers,
      )
      .map(({ uuid }) => uuid)
    if (until > Date.now()) return list
    if (past.size >= REMEMBERED) past.clear()
    past.set(key, list)
    return list
  }

  return {
    write,
    join(server: string, uuid: string, name: string, ip: string | null): number {
      const now = Date.now()
      return db.tx(() => {
        db.run(
          `INSERT INTO players (server_id, uuid, name, first_at, last_at, ip) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (server_id, uuid) DO UPDATE SET name = excluded.name, last_at = excluded.last_at, ip = coalesce(excluded.ip, ip)`,
          server,
          uuid,
          name,
          now,
          now,
          ip,
        )
        return db.add('INSERT INTO visits (server_id, uuid, joined_at) VALUES (?, ?, ?)', server, uuid, now)
      })
    },
    cameFrom: (server: string, uuid: string, ip: string) =>
      void db.run('UPDATE players SET ip = ? WHERE server_id = ? AND uuid = ?', ip, server, uuid),
    uuidOf: (name: string) =>
      db.get<{ uuid: string }>(
        "SELECT uuid FROM players WHERE name = ? COLLATE NOCASE AND uuid NOT LIKE 'offline:%' ORDER BY last_at DESC LIMIT 1",
        name,
      )?.uuid ?? null,
    leave(server: string, uuid: string, visit: number) {
      const now = Date.now()
      const row = db.get<{ joined_at: number }>('SELECT joined_at FROM visits WHERE id = ? AND left_at IS NULL', visit)
      if (!row) return
      db.tx(() => {
        db.run('UPDATE visits SET left_at = ? WHERE id = ?', now, visit)
        db.run(
          'UPDATE players SET last_at = ?, seconds = seconds + ? WHERE server_id = ? AND uuid = ?',
          now,
          Math.round((now - row.joined_at) / 1000),
          server,
          uuid,
        )
      })
    },
    openVisits: (server: string) =>
      db.all<{ id: number; uuid: string; name: string; joined_at: number }>(
        `SELECT visits.id, visits.uuid, visits.joined_at, players.name FROM visits
         JOIN players ON players.server_id = visits.server_id AND players.uuid = visits.uuid
         WHERE visits.server_id = ? AND visits.left_at IS NULL`,
        server,
      ),
    list(server: string, filter: { kind?: string; player?: string; before?: number }): GameEvent[] {
      return db
        .all<GameEvent>(
          `SELECT id, at, kind, player, text FROM events
         WHERE server_id = ? AND id < ? AND (? = '' OR kind = ?) AND (? = '' OR player = ? COLLATE NOCASE) ORDER BY id DESC LIMIT 100`,
          server,
          filter.before ?? Number.MAX_SAFE_INTEGER,
          filter.kind ?? '',
          filter.kind ?? '',
          filter.player ?? '',
          filter.player ?? '',
        )
        .map(read)
    },
    recent: (servers: string[]) =>
      servers
        .flatMap((server) =>
          db.all<GameEvent & { server: string }>(
            `SELECT id, server_id AS server, at, kind, player, text FROM events
             WHERE server_id = ? AND kind <> 'chat' AND kind <> 'command' ORDER BY id DESC LIMIT 12`,
            server,
          ),
        )
        .sort((one, other) => other.id - one.id)
        .slice(0, 12)
        .map(read),
    visitors(servers: string[], count = 14): { day: string; players: string[] }[] {
      const start = new Date()
      start.setHours(0, 0, 0, 0)
      return Array.from({ length: count }, (_, index) => {
        const from = new Date(start)
        from.setDate(from.getDate() - (count - 1 - index))
        const until = new Date(from)
        until.setDate(until.getDate() + 1)
        return {
          day: `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`,
          players: visitorsOf(JSON.stringify(servers), from.getTime(), until.getTime()),
        }
      })
    },
    tidy() {
      const now = Date.now()
      db.run('DELETE FROM events WHERE at < ?', now - KEEP_EVENTS)
      db.run('DELETE FROM visits WHERE joined_at < ? AND left_at IS NOT NULL', now - 365 * DAY)
      db.run('DELETE FROM audit WHERE at < ?', now - 365 * DAY)
      db.run('DELETE FROM metrics WHERE at < ?', now - KEEP_METRICS)
      db.run('DELETE FROM metrics WHERE at < ? AND at / 600000 = (at - 30000) / 600000', now - KEEP_FINE)
    },
  }
}
