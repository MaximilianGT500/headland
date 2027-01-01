import {
  type Entrance,
  type GateAct,
  type GateEntry,
  type GateGuest,
  type GateRules,
  type GateState,
  type HowIn,
  idleOut,
  type Knock,
  NO_GATE,
  type OpenDoor,
} from '../shared/gate.ts'
import type { Gift } from '../shared/gifts.ts'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { m, packText, type Text } from '../shared/speech.ts'
import type { Database } from './db.ts'
import { missing, reasonOf, Refusal } from './errors.ts'
import { emptyUuid } from './history.ts'
import type { Live } from './live.ts'
import type { Master } from './master.ts'
import type { Notify } from './notify.ts'
import type { Players } from './players.ts'
import { newId, type Servers, type Unit } from './servers.ts'
import { inOwn } from './speech.ts'
import { PLAYER_NAME, type Stage } from './stage.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const GAP = 5 * MINUTE
const PATIENCE = 3000
const STEP = 200
const MARKS = [10, 1]
const MOST_KNOCKS = 100
const MOST_TOLD = 6
const KNOCK_DAYS = 14 * DAY
const LOG_DAYS = 180 * DAY
const BACK_DAYS = 365 * DAY
const SHOWN = 200
const LIMITS = 'gate-limits'
const NAMED = 5
const LONGEST_AWAY = 90
const HERE = new Set(['running', 'starting', 'stopping', 'sleeping'])
const CHANGING = new Set(['starting', 'stopping', 'moving', 'installing'])
const MOST_MARKS = 5000

interface GuestRow {
  uuid: string
  name: string
  how: HowIn
  by_name: string
  at: number
  until: number | null
  kept: number
  away: number | null
  note: string
  seen: number
  lost: number
  warned: number
  gift: string | null
  daily: number | null
}
interface Person {
  uuid: string
  name: string
}
interface Limits {
  at: number
  until: number | null
  daily: number | null
}
export interface Bounty {
  kit: string
  commands: string
}
export interface Admission {
  how: HowIn
  by: string
  until?: number | null
  gift?: Bounty | null
  note?: string
  free?: boolean
  again?: boolean
}

export type Gate = ReturnType<typeof createGate>

const same = (one: Person, other: Person) =>
  (one.uuid !== '' && one.uuid === other.uuid) || one.name.toLowerCase() === other.name.toLowerCase()
const hereOf = ({ online }: Unit, person: Person) => [...online].find(([name, { uuid }]) => same({ uuid, name }, person)) ?? null

export function createGate(tools: {
  db: Database
  live: Live
  master: Master
  notify: Notify
  players: Players
  servers: Servers
  stage: Stage
}) {
  const { db, live, master, notify, players, servers, stage } = tools
  const lines = new Map<string, Promise<unknown>>()
  const told = new Map<string, number>()
  const loud = new Map<string, number[]>()
  const moving = new Set<string>()
  const markOf = (server: string, name: string) => `${server} ${name.toLowerCase()}`
  const changed = (server: string) => live.changed(`servers/${server}/gate`, `servers/${server}/players`)
  const rearrange = (server: string) => {
    changed(server)
    void servers.reseat(server).catch((error: unknown) => console.error(packText(reasonOf(error))))
  }
  const rulesOf = (unit: Unit): GateRules => unit.stored.settings.gate ?? NO_GATE

  const inLine = <T>(server: string, work: () => Promise<T>): Promise<T> => {
    const next = (lines.get(server) ?? Promise.resolve()).then(work, work)
    lines.set(
      server,
      next.catch(() => undefined),
    )
    return next
  }
  const needGame = (server: string): Unit => {
    const unit = servers.need(server)
    if (SOFTWARE_INFO[unit.stored.software].proxy) throw new Refusal(409, m`Ein Proxy hat keine Whitelist`)
    return unit
  }

  const lostOf = (server: string): number => db.get<{ lost: number }>('SELECT lost FROM gates WHERE server_id = ?', server)?.lost ?? 0
  const doorOf = (server: string): OpenDoor | null => {
    const door = db.get<{ door: string | null }>('SELECT door FROM gates WHERE server_id = ?', server)?.door
    return door ? (JSON.parse(door) as OpenDoor) : null
  }
  const setDoor = (server: string, door: OpenDoor | null) =>
    void db.run(
      `INSERT INTO gates (server_id, lost, ticked, door) VALUES (?, 0, ?, ?)
       ON CONFLICT (server_id) DO UPDATE SET door = excluded.door`,
      server,
      Date.now(),
      door && JSON.stringify(door),
    )

  const rowsOf = (server: string) => db.all<GuestRow>('SELECT * FROM guests WHERE server_id = ?', server)
  const rowOf = (server: string, uuid: string) => db.get<GuestRow>('SELECT * FROM guests WHERE server_id = ? AND uuid = ?', server, uuid)
  const rowFor = (server: string, { uuid, name }: Person) =>
    rowOf(server, uuid) ?? db.get<GuestRow>('SELECT * FROM guests WHERE server_id = ? AND name = ?', server, name)
  const write = (server: string, what: GateAct, name: string, how: HowIn | null, by: string, now = Date.now()) =>
    db.run('INSERT INTO gatelog (server_id, at, what, name, how, by_name) VALUES (?, ?, ?, ?, ?, ?)', server, now, what, name, how, by)
  const save = (server: string, { uuid, name }: Person, { how, by, until = null, gift = null, note = '' }: Admission, now: number) =>
    db.run(
      `INSERT INTO guests (server_id, uuid, name, how, by_name, at, until, note, seen, lost, gift) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (server_id, uuid) DO UPDATE SET name = excluded.name, how = excluded.how, by_name = excluded.by_name, at = excluded.at,
       until = excluded.until, note = excluded.note, seen = excluded.seen, lost = excluded.lost, gift = excluded.gift, warned = 0, away = NULL`,
      server,
      uuid,
      name,
      how,
      by,
      now,
      until,
      note,
      now,
      lostOf(server),
      gift && JSON.stringify(gift),
    )
  const lastOf = (server: string, { uuid, name }: Person) =>
    db.get<{ last_at: number | null }>(
      'SELECT max(last_at) AS last_at FROM players WHERE server_id = ? AND uuid IN (?, ?)',
      server,
      uuid,
      emptyUuid(name),
    )?.last_at ?? null

  const sync = async (server: string, now = Date.now()) => {
    const lists = await players.lists(server)
    const { allowed, there } = lists
    if (!allowed) return lists
    db.tx(() => {
      const rows = new Map(rowsOf(server).map((row) => [row.uuid, row]))
      if (!there && rows.size > 0) return
      const lost = lostOf(server)
      const listed = new Set<string>()
      for (const person of allowed) {
        if (listed.has(person.uuid)) continue
        listed.add(person.uuid)
        if (moving.has(markOf(server, person.name))) continue
        const row = rows.get(person.uuid)
        if (!row) {
          db.run(
            "INSERT INTO guests (server_id, uuid, name, how, by_name, at, seen, lost) VALUES (?, ?, ?, 'game', '', ?, ?, ?)",
            server,
            person.uuid,
            person.name,
            now,
            lastOf(server, person) ?? now,
            lost,
          )
          if (rows.size > 0) write(server, 'in', person.name, 'game', '', now)
        } else if (row.name !== person.name)
          db.run('UPDATE guests SET name = ? WHERE server_id = ? AND uuid = ?', person.name, server, person.uuid)
      }
      for (const row of rows.values())
        if (!moving.has(markOf(server, row.name)) && !listed.has(row.uuid)) {
          db.run('DELETE FROM guests WHERE server_id = ? AND uuid = ?', server, row.uuid)
          write(server, 'out', row.name, 'game', '', now)
        }
    })
    return lists
  }

  const settle = async (server: string, person: Person, on: boolean, then: (person: Person) => void) => {
    const mark = markOf(server, person.name)
    const done = async () => {
      const { allowed } = await players.lists(server)
      const found = allowed?.find((entry) => same(entry, person))
      if (!allowed || Boolean(found) !== on) return false
      db.tx(() => then(found ?? person))
      return true
    }
    moving.add(mark)
    try {
      if (on || PLAYER_NAME.test(person.name)) {
        await players.act(server, on ? 'allow' : 'disallow', person.name, '')
        for (let waited = 0; waited <= PATIENCE; waited += STEP) {
          if (await done()) return
          await new Promise((next) => setTimeout(next, STEP))
        }
      }
      if (on) await players.act(server, 'disallow', person.name, '')
      else {
        await players.strike(server, person)
        if (await done()) return
      }
    } finally {
      moving.delete(mark)
    }
    throw new Refusal(
      409,
      on
        ? m`Der Server hat ${person.name} nicht eingetragen. In der Konsole steht, warum.`
        : m`Der Server hat ${person.name} nicht gestrichen. In der Konsole steht, warum.`,
    )
  }

  const enter = async (
    server: string,
    name: string,
    wish: Admission,
    now = Date.now(),
  ): Promise<{ entrance: Entrance; name: string; uuid: string }> => {
    const unit = needGame(server)
    const { allowed, banned } = await sync(server, now)
    if (!allowed) throw new Refusal(409, m`Die Whitelist lässt sich gerade nicht lesen`)
    const wanted = await players.find(server, name)
    if (banned.some((entry) => same(entry, wanted))) throw new Refusal(409, m`${wanted.name} ist auf ${unit.stored.name} gesperrt`)
    const listed = allowed.find((entry) => same(entry, wanted))
    if (listed) {
      const row = rowOf(server, listed.uuid)
      const until = wish.until ?? null
      const theirs = wish.how !== 'friend' || (row?.how === 'friend' && row.by_name === wish.by)
      if (!row || !theirs || row.until === null || (until !== null && until <= row.until)) return { entrance: 'known', ...listed }
      db.run('UPDATE guests SET until = ? WHERE server_id = ? AND uuid = ?', until, server, listed.uuid)
      write(server, 'in', listed.name, wish.how, wish.by, now)
      changed(server)
      return { entrance: 'longer', ...listed }
    }
    if (wish.again) {
      const last = db.get<{ what: GateAct }>(
        'SELECT what FROM gatelog WHERE server_id = ? AND name = ? ORDER BY id DESC LIMIT 1',
        server,
        wanted.name,
      )
      if (last?.what === 'out') throw new Refusal(409, m`Du wurdest von der Whitelist genommen. Frag nach, warum.`)
    }
    const { places, queue } = rulesOf(unit)
    if (!wish.free && places > 0 && allowed.length >= places) {
      if (!queue) throw new Refusal(409, m`Auf ${unit.stored.name} ist gerade kein Platz mehr frei`)
      if (!db.get('SELECT 1 FROM queue WHERE server_id = ? AND name = ?', server, wanted.name)) {
        db.run(
          'INSERT INTO queue (id, server_id, name, how, by_name, at, wish) VALUES (?, ?, ?, ?, ?, ?, ?)',
          newId(10),
          server,
          wanted.name,
          wish.how,
          wish.by,
          now,
          JSON.stringify({ until: wish.until ?? null, gift: wish.gift ?? null }),
        )
        write(server, 'wait', wanted.name, wish.how, wish.by, now)
        notify.gate(unit, m`${wanted.name} wartet auf einen Platz`, m`Auf der Whitelist sind alle ${places} Plätze vergeben.`, wanted.name)
      }
      changed(server)
      return { entrance: 'waiting', ...wanted }
    }
    let exact: Person = wanted
    await settle(server, wanted, true, (person) => {
      exact = person
      save(server, person, wish, now)
      write(server, 'in', person.name, wish.how, wish.by, now)
      db.run('DELETE FROM knocks WHERE server_id = ? AND name = ?', server, person.name)
      db.run('DELETE FROM queue WHERE server_id = ? AND name = ?', server, person.name)
      if (wish.how !== 'request')
        db.run(
          "UPDATE requests SET state = 'yes', by_name = ? WHERE server_id = ? AND name = ? AND state = 'open'",
          wish.by,
          server,
          person.name,
        )
    })
    rearrange(server)
    live.changed(`servers/${server}/meeting`)
    return { entrance: 'in', ...exact }
  }

  const leave = async (server: string, person: Person, what: 'out' | 'idle' | 'over', by: string, why: Text, now = Date.now()) => {
    const unit = needGame(server)
    await settle(server, person, false, () => {
      db.run('DELETE FROM guests WHERE server_id = ? AND uuid = ?', server, person.uuid)
      write(server, what, person.name, null, by, now)
    })
    const [name] = hereOf(unit, person) ?? []
    if (name && unit.state === 'running' && PLAYER_NAME.test(name)) servers.send(server, `kick ${name} ${inOwn(why)}`)
    rearrange(server)
  }

  const listing = (names: string[]): Text =>
    names.length > NAMED ? m`${names.slice(0, NAMED).join(', ')} und ${names.length - NAMED} weitere` : m`${names.join(', ')}`
  const troubled = (unit: Unit) => (error: unknown) => console.error(`${unit.stored.name}:`, packText(reasonOf(error)))

  const fill = async (server: string, now = Date.now()) => {
    const unit = needGame(server)
    const { places } = rulesOf(unit)
    for (;;) {
      const next = db.get<{ id: string; name: string; how: HowIn; by_name: string; wish: string }>(
        'SELECT id, name, how, by_name, wish FROM queue WHERE server_id = ? ORDER BY at, id LIMIT 1',
        server,
      )
      if (!next) return
      const { allowed, banned } = await players.lists(server)
      if (!allowed || (places > 0 && allowed.length >= places)) return
      const { until, gift } = JSON.parse(next.wish) as { until: number | null; gift: Bounty | null }
      const drop = () => db.run('DELETE FROM queue WHERE id = ?', next.id)
      if ((until !== null && until <= now) || banned.some((entry) => same(entry, { uuid: '', name: next.name }))) {
        drop()
        continue
      }
      try {
        const how = next.how === 'friend' ? 'friend' : 'queue'
        const { entrance } = await enter(server, next.name, { how, by: next.by_name, until, gift }, now)
        if (entrance === 'waiting') return
        drop()
        if (entrance === 'in') notify.gate(unit, m`${next.name} rückt von der Warteliste nach`, '', next.name)
      } catch (error) {
        troubled(unit)(error)
        if (error instanceof Refusal && error.status === 404) drop()
        else return void db.run('UPDATE queue SET at = ? WHERE id = ?', now, next.id)
      }
    }
  }

  const limitsNow = (now: number) =>
    Object.entries(db.readSetting<Record<string, Limits>>(LIMITS) ?? {}).filter(([, { at }]) => at > now - BACK_DAYS)
  const remember = (server: string, { name, until, daily }: GateGuest, now: number) => {
    const mark = markOf(server, name)
    const rest = limitsNow(now).filter(([key]) => key !== mark)
    if (until !== null || daily !== null) rest.push([mark, { at: now, until, daily }])
    db.writeSetting(LIMITS, Object.fromEntries(rest))
  }

  const askedAlready = (server: string, now: number) => {
    const recent = (loud.get(server) ?? []).filter((at) => at > now - 10 * MINUTE)
    if (recent.length >= MOST_TOLD) return true
    loud.set(server, [...recent, now])
    return false
  }
  const knock = async (unit: Unit, name: string, uuid: string | null, now = Date.now()) => {
    const { id: server, settings } = unit.stored
    const { allowed, banned, on } = await players.lists(server)
    const person = { uuid: uuid ?? '', name }
    if (!on || !allowed || !PLAYER_NAME.test(name)) return
    if (allowed.some((entry) => same(entry, person)) || banned.some((entry) => same(entry, person))) return
    const before = db.get<{ what: GateAct; at: number }>(
      "SELECT what, at FROM gatelog WHERE server_id = ? AND name = ? AND what IN ('out', 'idle', 'over') ORDER BY id DESC LIMIT 1",
      server,
      name,
    )
    const { until = null, daily = null } = limitsNow(now).find(([mark]) => mark === markOf(server, name))?.[1] ?? {}
    const mayReturn = before?.what === 'idle' && before.at > now - BACK_DAYS && (until === null || until > now)
    if (settings.gate?.idle.back && mayReturn) {
      const { entrance, uuid: back } = await enter(server, name, { how: 'back', by: '', until }, now)
      if (entrance === 'in') {
        db.run('UPDATE guests SET daily = ? WHERE server_id = ? AND uuid = ?', daily, server, back)
        notify.gate(unit, m`${name} ist zurück`, m`Steht wieder auf der Whitelist und kann gleich noch einmal beitreten.`, name)
        return
      }
    }
    const known = db.get<{ count: number; quiet: number; last_at: number }>(
      'SELECT count, quiet, last_at FROM knocks WHERE server_id = ? AND name = ?',
      server,
      name,
    )
    db.run(
      `INSERT INTO knocks (server_id, name, uuid, count, first_at, last_at, quiet) VALUES (?, ?, ?, 1, ?, ?, 0)
       ON CONFLICT (server_id, name) DO UPDATE SET count = count + 1, last_at = excluded.last_at, uuid = coalesce(excluded.uuid, uuid)`,
      server,
      name,
      uuid,
      now,
      now,
    )
    db.run(
      'DELETE FROM knocks WHERE server_id = ? AND name NOT IN (SELECT name FROM knocks WHERE server_id = ? ORDER BY quiet DESC, last_at DESC LIMIT ?)',
      server,
      server,
      MOST_KNOCKS,
    )
    changed(server)
    if (known?.quiet || (known && known.last_at > now - DAY) || askedAlready(server, now)) return
    notify.knock(unit, m`${name} wollte auf ${unit.stored.name}`, m`Steht aber nicht auf der Whitelist.`, name)
  }
  servers.bus.on('refused', (unit, name, uuid) => void inLine(unit.stored.id, () => knock(unit, name, uuid)).catch(troubled(unit)))

  const befriend = async (unit: Unit, player: string, name: string, now = Date.now()) => {
    const { id: server } = unit.stored
    const { friends } = rulesOf(unit)
    const say = (text: Text, color = 'gray') => void (unit.online.has(player) && stage.whisper(server, player, inOwn(text), color))
    const guest = unit.online.get(player)
    if (!guest) return
    const { uuid, at } = guest
    const { allowed, ops } = await sync(server, now)
    if (![...(allowed ?? []), ...ops].some((entry) => same(entry, { uuid, name: player })))
      return say(m`${player} steht nicht auf der Whitelist`)
    const played =
      (db.get<{ seconds: number }>('SELECT seconds FROM players WHERE server_id = ? AND uuid = ?', server, uuid)?.seconds ?? 0) * 1000
    if (played + now - at < friends.after * HOUR)
      return say(m`Einladen kannst du ab ${{ n: friends.after, one: m`Stunde¦eine`, many: m`Stunden¦mehrere` }} Spielzeit.`)
    const { count } = db.get<{ count: number }>(
      `SELECT (SELECT count(*) FROM guests WHERE server_id = ?1 AND how = 'friend' AND by_name = ?2)
       + (SELECT count(*) FROM queue WHERE server_id = ?1 AND how = 'friend' AND by_name = ?2) AS count`,
      server,
      player,
    )!
    if (count >= friends.each)
      return say(m`Du hast schon ${{ n: count, one: m`Person`, many: m`Personen` }} eingeladen, mehr geht gerade nicht.`)
    const ends = [friends.stay > 0 ? now + friends.stay * HOUR : null, rowFor(server, { uuid, name: player })?.until ?? null]
    const until = ends.some((end) => end !== null) ? Math.min(...ends.map((end) => end ?? Infinity)) : null
    const { entrance, name: exact } = await enter(server, name, { how: 'friend', by: player, until }, now)
    if (entrance === 'known') return say(m`${exact} steht schon auf der Whitelist.`)
    if (entrance === 'waiting') return say(m`${exact} steht auf der Warteliste, gerade ist kein Platz frei.`)
    say(m`${exact} darf jetzt mitspielen.`, 'green')
    notify.gate(unit, m`${player} hat ${exact} eingeladen`, m`${exact} steht jetzt auf der Whitelist.`, player)
  }
  servers.bus.on('chatted', (unit, player, said) => {
    if (!unit.online.has(player) || !PLAYER_NAME.test(player)) return
    const { id: server } = unit.stored
    const rules = rulesOf(unit)
    const [, friend] = /^!(?:invite|einladen)(?:\s+([.*]?\w{1,16}))?\s*$/i.exec(said.trim()) ?? [null, null]
    if (friend !== null && rules.friends.on) {
      if (!friend) return stage.whisper(server, player, inOwn(m`Schreib es so: !invite Emi`), 'gray')
      void inLine(server, () => befriend(unit, player, friend)).catch((error: unknown) => {
        if (unit.online.has(player)) stage.whisper(server, player, reasonOf(error), 'gray')
      })
      return
    }
    const [, days] = /^!(?:away|weg)(?:\s+(\d{1,3}))?\s*$/i.exec(said.trim()) ?? [null, null]
    if (days === null || !rules.idle.on) return
    const wanted = Math.min(LONGEST_AWAY, Number(days ?? 0))
    const row = rowFor(server, { uuid: unit.online.get(player)!.uuid, name: player })
    if (!days || !row) return stage.whisper(server, player, inOwn(m`Schreib es so: !away 14, dann bleibt dein Platz 14 Tage frei.`), 'gray')
    const until = wanted > 0 ? Date.now() + wanted * DAY : null
    db.run('UPDATE guests SET away = ? WHERE server_id = ? AND uuid = ?', until, server, row.uuid)
    stage.whisper(
      server,
      player,
      until ? inOwn(m`Gut, dein Platz bleibt bis ${{ at: until, form: 'date' }} frei.`) : inOwn(m`Gut, du bist wieder da.`),
      'green',
    )
    changed(server)
  })

  const welcome = async (unit: Unit, player: string) => {
    const { id: server } = unit.stored
    const guest = unit.online.get(player)
    if (!guest) return
    await watchClock(unit, Date.now(), player)
    const row = rowFor(server, { uuid: guest.uuid, name: player })
    const door = doorOf(server)
    if (!row && door?.stay && door.until > Date.now()) await inLine(server, () => enter(server, player, { how: 'door', by: door.by }))
    if (!row?.gift || !unit.online.has(player)) return
    db.run('UPDATE guests SET gift = NULL WHERE server_id = ? AND uuid = ?', server, row.uuid)
    const { kit, commands } = JSON.parse(row.gift) as Bounty
    const items: Gift[] | undefined = unit.stored.settings.kits.find(({ name }) => name.toLowerCase() === kit.toLowerCase())?.items
    if (items) await master.give(server, player, items).catch(troubled(unit))
    for (const line of commands.split('\n')) {
      const command = line.trim().replace(/^\//, '').replaceAll('{player}', player)
      if (command) servers.send(server, command)
    }
  }
  servers.bus.on('joined', (unit, player) => {
    if (SOFTWARE_INFO[unit.stored.software].proxy || !PLAYER_NAME.test(player)) return
    servers.later(3500, () => void welcome(unit, player).catch(troubled(unit)))
  })
  const touch = (unit: Unit, uuid: string, now = Date.now()) =>
    db.run(
      'UPDATE guests SET seen = ?, lost = ?, away = NULL WHERE server_id = ? AND uuid = ? AND seen < ?',
      now,
      lostOf(unit.stored.id),
      unit.stored.id,
      uuid,
      now,
    )

  const playedToday = (unit: Unit, now: number): Map<string, number> => {
    const start = new Date(now).setHours(0, 0, 0, 0)
    const here = new Set([...unit.online.values()].map(({ uuid }) => uuid))
    const played = new Map<string, number>()
    for (const { uuid, joined_at, left_at } of db.all<{ uuid: string; joined_at: number; left_at: number | null }>(
      'SELECT uuid, joined_at, left_at FROM visits WHERE joined_at > ? AND server_id = ? AND (left_at IS NULL OR left_at > ?)',
      start - 2 * DAY,
      unit.stored.id,
      start,
    )) {
      const until = left_at ?? (here.has(uuid) ? now : joined_at)
      played.set(uuid, (played.get(uuid) ?? 0) + Math.max(0, until - Math.max(joined_at, start)))
    }
    return played
  }

  const watchClock = async (unit: Unit, now: number, only: string | null = null) => {
    const { id: server } = unit.stored
    const rules = rulesOf(unit)
    const limits = new Map(rowsOf(server).flatMap(({ uuid, daily }) => (daily === null ? [] : [[uuid, daily]])))
    if (rules.daily === 0 && limits.size === 0) return
    const { ops } = await players.lists(server)
    const played = playedToday(unit, now)
    const today = new Date(now).toDateString()
    for (const [player, { uuid }] of [...unit.online]) {
      const limit = limits.get(uuid) ?? rules.daily
      if (limit === 0 || !PLAYER_NAME.test(player) || (only !== null && player !== only)) continue
      if (ops.some((entry) => same(entry, { uuid, name: player }))) continue
      const left = limit * MINUTE - (played.get(uuid) ?? 0)
      if (left <= 0) {
        servers.send(server, `kick ${player} ${inOwn(m`Deine Spielzeit für heute ist um. Morgen geht es weiter.`)}`)
        continue
      }
      const minutes = Math.max(1, Math.round(left / MINUTE))
      const mark = MARKS.findLast((value) => left <= value * MINUTE)
      const key = `${server} ${uuid} ${today}`
      const fresh = mark !== undefined && (told.get(key) ?? Infinity) > mark
      if (mark !== undefined) told.set(key, Math.min(mark, told.get(key) ?? Infinity))
      if (fresh || only !== null)
        stage.whisper(
          server,
          player,
          inOwn(m`Heute darfst du noch ${{ n: minutes, one: m`Minute`, many: m`Minuten` }} spielen.`),
          fresh ? 'gold' : 'gray',
        )
    }
  }

  const guestsOf = async (unit: Unit, now: number): Promise<{ guests: GateGuest[]; on: boolean; there: boolean }> => {
    const { id: server } = unit.stored
    const played = playedToday(unit, now)
    const { ops, on, there } = await sync(server, now)
    const lost = lostOf(server)
    const known = new Map(
      db
        .all<{ uuid: string; last_at: number; seconds: number }>('SELECT uuid, last_at, seconds FROM players WHERE server_id = ?', server)
        .map((row) => [row.uuid, row]),
    )
    const friends = new Map(
      db
        .all<{ by_name: string; count: number }>(
          "SELECT by_name, count(*) AS count FROM guests WHERE server_id = ? AND how = 'friend' GROUP BY by_name",
          server,
        )
        .map(({ by_name, count }) => [by_name, count]),
    )
    return {
      on,
      there,
      guests: rowsOf(server).map((row) => {
        const here = hereOf(unit, row)?.[1]
        const past = known.get(row.uuid) ?? known.get(emptyUuid(row.name))
        const base = Math.max(row.seen, row.away ?? 0)
        return {
          uuid: row.uuid,
          name: row.name,
          how: row.how,
          by: row.by_name,
          at: row.at,
          until: row.until,
          kept: row.kept === 1,
          away: row.away !== null && row.away > now ? row.away : null,
          note: row.note,
          online: here !== undefined,
          op: ops.some((entry) => same(entry, row)),
          lastAt: here ? now : (past?.last_at ?? null),
          seconds: (past?.seconds ?? 0) + (here ? Math.round((now - here.at) / 1000) : 0),
          idle: here ? 0 : now - base - Math.min(Math.max(0, lost - row.lost), Math.max(0, now - base)),
          friends: friends.get(row.name) ?? 0,
          daily: row.daily,
          today: Math.round((played.get(row.uuid) ?? 0) / 1000),
        }
      }),
    }
  }

  const shut = async (unit: Unit, now: number) => {
    const { id: server, name } = unit.stored
    const door = doorOf(server)
    if (!door || door.until > now || CHANGING.has(unit.state)) return
    await players.setWhitelist(server, true)
    setDoor(server, null)
    write(server, 'shut', '', null, door.by, now)
    const { allowed, ops } = await players.lists(server)
    if (unit.state === 'running' && allowed)
      for (const [player, { uuid }] of unit.online)
        if (PLAYER_NAME.test(player) && ![...allowed, ...ops].some((entry) => same(entry, { uuid, name: player })))
          servers.send(server, `kick ${player} ${inOwn(m`Die offene Tür ist vorbei. Schön, dass du da warst.`)}`)
    notify.gate(unit, m`Die Whitelist von ${name} gilt wieder`, m`Die offene Tür ist vorbei.`)
    rearrange(server)
  }
  servers.bus.on('ready', (unit) => void inLine(unit.stored.id, () => shut(unit, Date.now())).catch(troubled(unit)))

  const release = async (unit: Unit, guests: GateGuest[], what: 'idle' | 'over', why: Text, now: number) => {
    const gone: GateGuest[] = []
    for (const guest of guests)
      try {
        await leave(unit.stored.id, guest, what, '', why, now)
        if (what === 'idle') remember(unit.stored.id, guest, now)
        gone.push(guest)
      } catch (error) {
        troubled(unit)(error)
      }
    return gone
  }

  const look = async (unit: Unit, now: number) => {
    const { id: server, name } = unit.stored
    const rules = rulesOf(unit)
    await shut(unit, now).catch(troubled(unit))
    if (!unit.stored.ready || CHANGING.has(unit.state)) return
    const { guests, on, there } = await guestsOf(unit, now)
    for (const { uuid, online } of guests) if (online) touch(unit, uuid, now)
    if (!there && guests.length > 0) return
    const over = guests.filter(({ until }) => until !== null && until <= now)
    const left = await release(unit, over, 'over', m`Dein Zugang ist abgelaufen.`, now)
    if (left.length > 0)
      notify.gate(unit, m`Zugang abgelaufen`, m`Nicht mehr auf der Whitelist von ${name}: ${listing(left.map((guest) => guest.name))}`)
    if (unit.state === 'running')
      for (const guest of guests) {
        const [player] = hereOf(unit, guest) ?? []
        if (!player || guest.until === null || guest.until <= now || !PLAYER_NAME.test(player)) continue
        const mark = MARKS.findLast((minutes) => guest.until! - now <= minutes * MINUTE)
        const key = `${server} ${guest.uuid} ${guest.until}`
        if (mark === undefined || (told.get(key) ?? Infinity) <= mark) continue
        told.set(key, mark)
        const left = { n: Math.max(1, Math.round((guest.until - now) / MINUTE)), one: m`Minute`, many: m`Minuten` }
        stage.whisper(server, player, inOwn(m`Dein Zugang endet in ${left}.`), 'gold')
      }
    if (unit.state === 'running') await watchClock(unit, now)
    if (on && rules.idle.on) {
      const rest = guests.filter((guest) => !over.includes(guest)).map((guest) => ({ guest, due: idleOut(guest, rules.idle, now) }))
      const late = rest.filter(({ due }) => due !== null && due <= now).map(({ guest }) => guest)
      const gone = await release(unit, late, 'idle', '', now)
      if (gone.length > 0)
        notify.gate(unit, m`Zu lange nicht da`, m`Nicht mehr auf der Whitelist von ${name}: ${listing(gone.map((guest) => guest.name))}`)
      const soon = rest.filter(({ guest, due }) => {
        if (due === null || due <= now || rules.idle.warn === 0 || due > now + rules.idle.warn * HOUR) return false
        const row = rowOf(server, guest.uuid)
        return row !== undefined && row.warned !== row.seen
      })
      for (const { guest } of soon) db.run('UPDATE guests SET warned = seen WHERE server_id = ? AND uuid = ?', server, guest.uuid)
      if (soon.length > 0)
        notify.gate(
          unit,
          m`Bald nicht mehr auf der Whitelist`,
          m`Zu lange nicht auf ${name}: ${listing(soon.map(({ guest }) => guest.name))}`,
        )
    }
    if (rules.queue && db.get('SELECT 1 FROM queue WHERE server_id = ?', server)) await fill(server, now)
  }

  let closed = false
  let busy = false
  const tick = async (now = Date.now()) => {
    for (const unit of servers.units.values()) {
      if (closed) return
      const { id: server, software } = unit.stored
      if (SOFTWARE_INFO[software].proxy) continue
      const before = db.get<{ ticked: number }>('SELECT ticked FROM gates WHERE server_id = ?', server)?.ticked ?? now
      const passed = Math.max(0, now - before)
      const missed = !HERE.has(unit.state) || passed > GAP ? passed : 0
      db.run(
        `INSERT INTO gates (server_id, lost, ticked) VALUES (?, ?, ?)
         ON CONFLICT (server_id) DO UPDATE SET lost = lost + excluded.lost, ticked = excluded.ticked`,
        server,
        missed,
        now,
      )
      await inLine(server, () => look(unit, now)).catch(troubled(unit))
    }
  }
  const timer = setInterval(() => {
    if (busy) return
    busy = true
    void tick()
      .catch((error: unknown) => console.error(reasonOf(error)))
      .finally(() => (busy = false))
  }, MINUTE)
  timer.unref()
  servers.bus.on('left', (unit, player) => {
    const row = rowFor(unit.stored.id, { uuid: unit.uuids.get(player) ?? '', name: player })
    if (row) touch(unit, row.uuid)
  })

  return {
    tick,
    async state(server: string): Promise<GateState> {
      const unit = needGame(server)
      const now = Date.now()
      const { guests, on } = await guestsOf(unit, now)
      return {
        on,
        door: doorOf(server),
        guests,
        knocks: db
          .all<{ name: string; uuid: string | null; count: number; first_at: number; last_at: number; quiet: number }>(
            'SELECT name, uuid, count, first_at, last_at, quiet FROM knocks WHERE server_id = ? ORDER BY last_at DESC',
            server,
          )
          .map(({ first_at, last_at, quiet, ...row }): Knock => ({
            ...row,
            firstAt: first_at,
            lastAt: last_at,
            quiet: quiet === 1,
            before:
              db.get<{ what: GateAct; at: number }>(
                "SELECT what, at FROM gatelog WHERE server_id = ? AND name = ? AND what IN ('out', 'idle', 'over') ORDER BY id DESC LIMIT 1",
                server,
                row.name,
              ) ?? null,
          })),
        waiting: db
          .all<{ id: string; name: string; how: HowIn; by_name: string; at: number }>(
            'SELECT id, name, how, by_name, at FROM queue WHERE server_id = ? ORDER BY at, id',
            server,
          )
          .map(({ by_name, ...row }) => ({ ...row, by: by_name })),
        log: db
          .all<Omit<GateEntry, 'by'> & { by_name: string }>(
            'SELECT id, at, what, name, how, by_name FROM gatelog WHERE server_id = ? ORDER BY id DESC LIMIT ?',
            server,
            SHOWN,
          )
          .map(({ by_name, ...row }) => ({ ...row, by: by_name })),
        rules: rulesOf(unit),
      }
    },
    rules(server: string): GateRules {
      return rulesOf(needGame(server))
    },
    async setRules(server: string, rules: GateRules) {
      const unit = needGame(server)
      unit.stored.settings.gate = rules
      servers.save(unit)
      changed(server)
      live.changed(`servers/${server}`)
    },
    admit: (server: string, name: string, wish: Admission) => inLine(server, () => enter(server, name, wish)),
    async admitAll(server: string, names: string[], wish: Admission): Promise<{ done: string[]; failed: { name: string; why: Text }[] }> {
      const done: string[] = []
      const failed: { name: string; why: Text }[] = []
      for (const name of names)
        await inLine(server, () => enter(server, name, wish)).then(
          ({ name: exact }) => done.push(exact),
          (error: unknown) => failed.push({ name, why: reasonOf(error) }),
        )
      return { done, failed }
    },
    async expel(server: string, uuids: string[], by: string): Promise<string[]> {
      return inLine(server, async () => {
        const gone: string[] = []
        for (const uuid of uuids) {
          const row = rowOf(server, uuid)
          if (!row) continue
          await leave(server, row, 'out', by, m`Du stehst nicht mehr auf der Whitelist.`)
          gone.push(row.name)
        }
        if (rulesOf(needGame(server)).queue) await fill(server)
        return gone
      })
    },
    async dismiss(server: string, name: string, by: string) {
      await inLine(server, async () => {
        await sync(server)
        const row = db.get<GuestRow>('SELECT * FROM guests WHERE server_id = ? AND name = ?', server, name)
        if (!row) throw new Refusal(404, m`${name} steht nicht auf der Whitelist`)
        await leave(server, row, 'out', by, m`Du stehst nicht mehr auf der Whitelist.`)
        if (rulesOf(needGame(server)).queue) await fill(server)
      })
    },
    change(
      server: string,
      uuid: string,
      patch: { until?: number | null; kept?: boolean; away?: number | null; note?: string; daily?: number | null },
    ) {
      const row = rowOf(server, uuid)
      if (!row) throw missing(m`Diesen Eintrag`)
      const next = { until: row.until, kept: row.kept === 1, away: row.away, note: row.note, daily: row.daily, ...patch }
      db.run(
        'UPDATE guests SET until = ?, kept = ?, away = ?, note = ?, daily = ? WHERE server_id = ? AND uuid = ?',
        next.until,
        next.kept ? 1 : 0,
        next.away,
        next.note,
        next.daily,
        server,
        uuid,
      )
      changed(server)
      return row.name
    },
    hush(server: string, name: string, quiet: boolean) {
      const known = quiet
        ? db.run('UPDATE knocks SET quiet = 1 WHERE server_id = ? AND name = ?', server, name)
        : db.run('DELETE FROM knocks WHERE server_id = ? AND name = ?', server, name)
      if (known === 0) throw missing(m`Diesen Eintrag`)
      changed(server)
    },
    async seat(server: string, id: string, yes: boolean, by: string): Promise<string> {
      return inLine(server, async () => {
        const row = db.get<{ name: string; how: HowIn; wish: string }>(
          'SELECT name, how, wish FROM queue WHERE server_id = ? AND id = ?',
          server,
          id,
        )
        if (!row) throw missing(m`Diesen Eintrag`)
        if (yes) {
          const { until, gift } = JSON.parse(row.wish) as { until: number | null; gift: Bounty | null }
          await enter(server, row.name, { how: 'queue', by, until, gift, free: true })
        }
        db.run('DELETE FROM queue WHERE id = ?', id)
        changed(server)
        return row.name
      })
    },
    async open(server: string, hours: number, stay: boolean, by: string) {
      const unit = needGame(server)
      await inLine(server, async () => {
        const before = doorOf(server)
        setDoor(server, { until: Date.now() + hours * HOUR, stay, by })
        await players.setWhitelist(server, false).catch((error: unknown) => {
          setDoor(server, before)
          throw error
        })
        write(server, 'open', '', null, by)
        if (unit.state === 'running') stage.whisper(server, '@a', inOwn(m`Heute ist offene Tür: Wer mag, kann einfach beitreten.`), 'gold')
      })
      rearrange(server)
    },
    async turn(server: string, on: boolean, by: string) {
      needGame(server)
      await inLine(server, async () => {
        await players.setWhitelist(server, on)
        setDoor(server, null)
        write(server, on ? 'shut' : 'open', '', null, by)
      })
      rearrange(server)
    },
    tidy() {
      const now = Date.now()
      db.run('DELETE FROM knocks WHERE last_at < iif(quiet = 1, ?, ?)', now - LOG_DAYS, now - KNOCK_DAYS)
      db.run('DELETE FROM gatelog WHERE at < ?', now - LOG_DAYS)
      if (told.size > MOST_MARKS) told.clear()
    },
    close() {
      closed = true
      clearInterval(timer)
    },
  }
}
