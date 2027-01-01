import { calendarOf, type DateWish, type JoinRequest, type Meeting, type MeetingDate, nextOf, type PublicView } from '../shared/meeting.ts'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { m, packText } from '../shared/speech.ts'
import { bedrockPortOf, type MapInfo } from '../shared/types.ts'
import type { ContestDesk } from './contests.ts'
import type { Database } from './db.ts'
import { missing, reasonOf, Refusal } from './errors.ts'
import type { Gate } from './gate.ts'
import type { Live } from './live.ts'
import type { Notify } from './notify.ts'
import type { Offers } from './offers.ts'
import type { Places } from './places.ts'
import { readProperties } from './properties.ts'
import { isUp, newId, type Servers, type Unit } from './servers.ts'
import { inOwn } from './speech.ts'
import type { Stage } from './stage.ts'
import type { Voice } from './voice.ts'
import type { Worlds } from './worlds.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const TICK = 15_000
const MARKS = [60, 15, 0]
const WAKES = 10 * MINUTE
const LATE = 5 * MINUTE
const GRACE = 15 * MINUTE
const MOST_DATES = 50
const MOST_OPEN = 50
const KEPT = 60 * DAY
const SHOWN = 8

export type Meetings = ReturnType<typeof createMeetings>

interface DateRow {
  id: string
  server_id: string
  record: string
  told: number
}

export function createMeetings(tools: {
  contests: ContestDesk
  offers: Offers
  db: Database
  gate: Gate
  live: Live
  notify: Notify
  places: Places
  servers: Servers
  stage: Stage
  voice: Voice
  worlds: Worlds
}) {
  const { contests, db, gate, live, notify, offers, places, servers, stage, voice, worlds } = tools
  const changed = (server: string) => live.changed(`servers/${server}/meeting`)
  const read = ({ id, record }: Pick<DateRow, 'id' | 'record'>, now = Date.now()): MeetingDate => {
    const wish = { game: null, ...(JSON.parse(record) as Omit<DateWish, 'game'>) } as DateWish
    return { ...wish, id, next: nextOf(wish, now) }
  }
  const datesOf = (server: string, now = Date.now()) =>
    db
      .all<DateRow>('SELECT id, server_id, record, told FROM dates WHERE server_id = ?', server)
      .map((row) => read(row, now))
      .sort((a, b) => a.next - b.next)
  const coming = (server: string, now = Date.now()) => datesOf(server, now).filter(({ next, minutes }) => next + minutes * MINUTE > now)

  const speak = (unit: Unit, { title, text, next, game }: MeetingDate, left: number) => {
    const { id, software } = unit.stored
    const heard = unit.state === 'running' && !SOFTWARE_INFO[software].proxy
    const clock = { at: next, form: 'time' } as const
    if (left === 0) {
      notify.meet(unit, m`${title} beginnt jetzt`, m`${text}`)
      if (!heard || game) return
      if (!stage.knows(id)) stage.whisper(id, '@a', inOwn(m`${title} beginnt jetzt`), 'gold')
      else
        stage.announce(id, {
          way: 'title',
          text: title,
          under: inOwn(m`Es geht los`),
          colors: ['#ffd23f', '#ff7a18'],
          bold: true,
          italic: false,
          seconds: 5,
          bar: 'yellow',
        })
      return
    }
    const minutes = { n: left, one: m`Minute`, many: m`Minuten` }
    notify.meet(unit, m`${title} beginnt in ${minutes}`, m`Um ${clock}. ${text}`)
    if (heard) stage.whisper(id, '@a', inOwn(m`${title} beginnt um ${clock}, in ${minutes}.`), 'gold')
  }
  const woken = new Map<string, number>()
  const tick = (now = Date.now()) => {
    for (const row of db.all<DateRow>('SELECT id, server_id, record, told FROM dates')) {
      const unit = servers.units.get(row.server_id)
      if (!unit) continue
      const date = read(row, now)
      if (date.wake && now >= date.next - WAKES && now < date.next && woken.get(row.id) !== date.next && !isUp(unit.state)) {
        woken.set(row.id, date.next)
        void servers
          .power(unit.stored.id, 'start')
          .catch((error: unknown) => console.error(`${unit.stored.name}:`, packText(reasonOf(error))))
      }
      if (date.game && now >= date.next && now < date.next + GRACE && unit.state === 'running' && !contests.did(date.id, date.next))
        void contests
          .begin(unit.stored.id, { title: date.title, minutes: date.minutes, game: date.game }, { id: date.id, at: date.next })
          .catch((error: unknown) => console.error(`${unit.stored.name}:`, packText(reasonOf(error))))
      for (const left of date.remind ? MARKS : []) {
        const mark = date.next - left * MINUTE
        if (now < mark || now > mark + LATE || row.told >= mark) continue
        db.run('UPDATE dates SET told = ? WHERE id = ?', mark, row.id)
        row.told = mark
        try {
          speak(unit, date, left)
        } catch (error) {
          console.error(`${unit.stored.name}:`, packText(reasonOf(error)))
        }
      }
    }
  }
  const timer = setInterval(tick, TICK)
  timer.unref()

  const requestOf = (server: string, id: string) => {
    const row = db.get<{ name: string; text: string; state: JoinRequest['state'] }>(
      'SELECT name, text, state FROM requests WHERE server_id = ? AND id = ?',
      server,
      id,
    )
    if (!row) throw missing(m`Diese Anfrage`)
    return row
  }
  const openPage = (server: string) => {
    const unit = servers.need(server)
    if (!unit.stored.settings.page.on) throw missing(m`Diese Seite`)
    return unit
  }

  return {
    tick,
    state(server: string): Meeting {
      servers.need(server)
      return {
        dates: datesOf(server),
        requests: db
          .all<{ id: string; name: string; text: string; at: number; state: JoinRequest['state']; by_name: string }>(
            "SELECT id, name, text, at, state, by_name FROM requests WHERE server_id = ? ORDER BY state <> 'open', at DESC LIMIT 100",
            server,
          )
          .map(({ by_name, ...row }) => ({ ...row, by: by_name })),
      }
    },
    addDate(server: string, wish: DateWish): MeetingDate {
      servers.need(server)
      if (datesOf(server).length >= MOST_DATES) throw new Refusal(409, m`Mehr als ${MOST_DATES} Termine gehen nicht`)
      const row = { id: newId(10), record: JSON.stringify(wish) }
      db.run('INSERT INTO dates (id, server_id, record, told) VALUES (?, ?, ?, ?)', row.id, server, row.record, Date.now())
      changed(server)
      return read(row)
    },
    changeDate(server: string, id: string, wish: DateWish) {
      if (
        db.run('UPDATE dates SET record = ?, told = ? WHERE server_id = ? AND id = ?', JSON.stringify(wish), Date.now(), server, id) === 0
      )
        throw missing(m`Diesen Termin`)
      changed(server)
    },
    dropDate(server: string, id: string): string {
      const row = db.get<DateRow>('SELECT * FROM dates WHERE server_id = ? AND id = ?', server, id)
      if (!row) throw missing(m`Diesen Termin`)
      db.run('DELETE FROM dates WHERE id = ?', id)
      woken.delete(id)
      changed(server)
      return read(row).title
    },

    async show(server: string): Promise<PublicView> {
      const unit = openPage(server)
      const { settings, software, version } = unit.stored
      const { page } = settings
      const properties = await readProperties(servers.folderOf(server))
      const { running } = contests.state(server)
      return {
        name: settings.name,
        slug: page.slug,
        motd: properties.motd ?? '',
        software: `${inOwn(SOFTWARE_INFO[software].title)} ${version}`.trim(),
        bedrock: bedrockPortOf(settings),
        voice: await voice.show(server).then(
          ({ version, open }) => version !== null && open,
          () => false,
        ),
        state: unit.state,
        online: unit.online.size,
        slots: unit.slots,
        players: settings.listed === 'names' ? [...unit.online].map(([name, { uuid }]) => ({ name, uuid })) : null,
        address: '',
        text: page.text,
        map: page.map && !SOFTWARE_INFO[software].proxy,
        requests: page.requests,
        question: page.question,
        whitelist: properties['white-list'] === 'true',
        pack: await offers.show(server).catch(() => null),
        contest: running && {
          title: running.title,
          kind: running.game.kind,
          what: contests.whatOf(running.id),
          endsAt: running.endsAt,
          ranks: settings.listed === 'names' ? running.ranks.slice(0, 10) : null,
        },
        dates: coming(server)
          .slice(0, SHOWN)
          .map(({ id, title, text, next, minutes, weekly, game }) => ({ id, title, text, next, minutes, weekly, game: game !== null })),
      }
    },
    calendar(server: string, address: string): string {
      const unit = openPage(server)
      return calendarOf(unit.stored.name, address, coming(server), Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone)
    },
    async map(server: string): Promise<{
      info: MapInfo
      places: { id: string; title: string; color: string; dimension: string; x: number; y: number | null; z: number }[]
    }> {
      const { page } = openPage(server).stored.settings
      if (!page.map) throw missing(m`Diese Karte`)
      const info = await worlds.map(server, null, false)
      const known = page.places ? (await places.state(server, info.world)).places : []
      return {
        info: { ...info, players: [], finds: false, slime: null },
        places: known.map(({ id, title, color, dimension, x, y, z }) => ({ id, title, color, dimension, x, y, z })),
      }
    },
    mapOpen: async (server: string, world: string) =>
      openPage(server).stored.settings.page.map && (await worlds.placesOf(server)).world === world,

    request(server: string, wish: { name: string; text: string }) {
      const unit = openPage(server)
      if (!unit.stored.settings.page.requests) throw new Refusal(409, m`Hier kann sich gerade niemand melden`)
      const count = db.get<{ count: number }>(
        "SELECT count(*) AS count FROM requests WHERE server_id = ? AND state = 'open'",
        server,
      )!.count
      if (count >= MOST_OPEN) throw new Refusal(429, m`Gerade warten schon viele Anfragen. Versuch es später noch einmal.`)
      if (db.get("SELECT 1 FROM requests WHERE server_id = ? AND name = ? AND state = 'open'", server, wish.name))
        throw new Refusal(409, m`Für ${wish.name} gibt es schon eine Anfrage`)
      const id = newId(10)
      db.run('INSERT INTO requests (id, server_id, name, text, at) VALUES (?, ?, ?, ?, ?)', id, server, wish.name, wish.text, Date.now())
      notify.wish(unit, m`${wish.name} möchte mitspielen`, m`${wish.text}`, id)
      changed(server)
    },
    async answer(server: string, id: string, yes: boolean, by: string): Promise<string> {
      const { name, state } = requestOf(server, id)
      if (state !== 'open') throw new Refusal(409, m`Darüber ist schon entschieden`)
      if (yes) await gate.admit(server, name, { how: 'request', by })
      db.run('UPDATE requests SET state = ?, by_name = ? WHERE id = ?', yes ? 'yes' : 'no', by, id)
      changed(server)
      return name
    },
    dropRequest(server: string, id: string) {
      requestOf(server, id)
      db.run('DELETE FROM requests WHERE id = ?', id)
      changed(server)
    },
    tidy() {
      const now = Date.now()
      db.run("DELETE FROM requests WHERE state <> 'open' AND at < ?", now - KEPT)
      for (const row of db.all<DateRow>('SELECT id, server_id, record, told FROM dates')) {
        const { next, minutes } = read(row, now)
        if (next + minutes * MINUTE < now - KEPT) db.run('DELETE FROM dates WHERE id = ?', row.id)
      }
    },
    close: () => clearInterval(timer),
  }
}
