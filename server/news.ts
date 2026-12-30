import { type Bell, BELL_USUAL, type BellWish, type NewsItem } from '../shared/news.ts'
import { may } from '../shared/rights.ts'
import type { NotifyEvent } from '../shared/types.ts'
import type { Auth, Who } from './auth.ts'
import type { Database } from './db.ts'
import type { Live } from './live.ts'
import type { Told } from './push.ts'

const DAY = 24 * 60 * 60_000
const KEPT = 30 * DAY
const MOST = 5000
const PAGE = 40
const DEEPEST = 1500
const NEVER = new Set<NotifyEvent>(['chat'])
const FOR_PLAYERS = new Set<NotifyEvent>(['request', 'knock', 'gate'])

interface Row {
  id: number
  at: number
  event: NotifyEvent
  server_id: string | null
  server_name: string | null
  title: string
  text: string
  player: string | null
  face: string | null
  ref: string | null
  user_id: string | null
  done: 'yes' | 'no' | null
}
interface Stored extends BellWish {
  seen: number
}

export type News = ReturnType<typeof createNews>
export type Fresh = NewsItem & { user: string | null }

const keyOf = (user: string) => `bell:${user}`

export function createNews({ auth, db, live }: { auth: Auth; db: Database; live: Live }) {
  const wishes = new Map<string, Stored>()
  const newest = () => db.get<{ id: number | null }>('SELECT max(id) AS id FROM news')?.id ?? 0
  const wishOf = (user: string): Stored => {
    const known = wishes.get(user)
    if (known) return known
    const stored = db.readSetting<Stored>(keyOf(user))
    const wish = { events: BELL_USUAL, servers: [], toasts: true, people: [], seen: newest(), ...stored }
    if (!stored) db.writeSetting(keyOf(user), wish)
    wishes.set(user, wish)
    return wish
  }
  const save = (user: string, wish: Stored) => {
    wishes.set(user, wish)
    db.writeSetting(keyOf(user), wish)
  }
  const show = ({ server_id, server_name, user_id: _user, ...row }: Row): NewsItem => ({
    ...row,
    server: server_id ? { id: server_id, name: server_name ?? '' } : null,
  })

  const mayRead = (who: Who, event: NotifyEvent, server: string | null, user: string | null): boolean => {
    if (user !== null) return user === who.id || auth.mayPanel(who, 'people')
    if (!server) return auth.mayPanel(who, 'settings')
    const access = auth.accessOf(who, server)
    return access !== null && (!FOR_PLAYERS.has(event) || may(access, 'players'))
  }
  const watches = (user: string, event: NotifyEvent, face: string | null) =>
    event === 'join' && face !== null && wishOf(user).people.some(({ uuid }) => uuid === face)
  const wants = (who: Who, event: NotifyEvent, server: string | null, face: string | null) => {
    const { events, servers } = wishOf(who.id)
    return watches(who.id, event, face) || (events.includes(event) && (!server || servers.length === 0 || servers.includes(server)))
  }

  const select = (who: Who, before: number, most: number) => {
    const found: Row[] = []
    let at = before
    for (let looked = 0; looked < DEEPEST;) {
      const rows = db.all<Row>('SELECT * FROM news WHERE id < ? ORDER BY id DESC LIMIT 200', at)
      for (const row of rows) {
        looked++
        at = row.id
        if (!wants(who, row.event, row.server_id, row.face) || !mayRead(who, row.event, row.server_id, row.user_id)) continue
        found.push(row)
        if (found.length > most) return found
      }
      if (rows.length < 200) break
    }
    return found
  }

  return {
    keep({ event, server, title, text, player = null, face = null, ref = null, user = null }: Told) {
      if (NEVER.has(event)) return
      const at = Date.now()
      const id = db.add(
        'INSERT INTO news (at, event, server_id, server_name, title, text, player, face, ref, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        at,
        event,
        server?.id ?? null,
        server?.name ?? null,
        title.slice(0, 300),
        text.slice(0, 2000),
        player,
        face,
        ref,
        user,
      )
      live.publish('news', { id, at, event, server, title, text, player, face, ref, done: null, user } satisfies Fresh)
    },
    allows: (who: Who, { event, server, user = null }: Told) => mayRead(who, event, server?.id ?? null, user),
    watches,
    shows: (who: Who, { event, server, user, face }: Fresh) =>
      wants(who, event, server?.id ?? null, face) && mayRead(who, event, server?.id ?? null, user),
    bell(who: Who, before = Number.MAX_SAFE_INTEGER): Bell {
      const { seen, events, servers, toasts, people } = wishOf(who.id)
      const rows = select(who, before, PAGE)
      return {
        events,
        servers,
        toasts,
        people,
        unread: rows.filter(({ id }) => id > seen).length,
        items: rows.slice(0, PAGE).map(show),
        more: rows.length > PAGE,
      }
    },
    seen(who: Who) {
      save(who.id, { ...wishOf(who.id), seen: newest() })
      live.publish('bell', who.id)
    },
    choose(who: Who, wish: BellWish) {
      save(who.id, { ...wishOf(who.id), ...wish })
      live.publish('bell', who.id)
    },
    settle(event: NotifyEvent, server: string, ref: string, done: 'yes' | 'no') {
      if (db.run('UPDATE news SET done = ? WHERE event = ? AND server_id = ? AND ref = ? AND done IS NULL', done, event, server, ref) > 0)
        live.changed('account/bell')
    },
    forget(user: string) {
      wishes.delete(user)
      db.run('DELETE FROM settings WHERE key = ?', keyOf(user))
    },
    tidy() {
      db.run('DELETE FROM news WHERE at < ? OR id <= ?', Date.now() - KEPT, newest() - MOST)
    },
  }
}
