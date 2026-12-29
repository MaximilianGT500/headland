import { m, packText } from '../shared/speech.ts'
import type { PlayerAction, Remark, RemarkKind } from '../shared/types.ts'
import type { Database } from './db.ts'
import { missing, reasonOf, Refusal } from './errors.ts'
import type { Live } from './live.ts'
import type { Players } from './players.ts'
import { newId, type Servers, type Unit } from './servers.ts'
import { inOwn } from './speech.ts'
import { PLAYER_NAME, type Stage } from './stage.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const MOST = 200
const MOST_LETTERS = 20
const KEPT = 90 * DAY
const FILED = new Set<PlayerAction>(['ban', 'unban', 'kick'])

interface Row {
  id: string
  kind: RemarkKind
  text: string
  by_name: string
  at: number
  until: number | null
}

export type Records = ReturnType<typeof createRecords>

export function createRecords({
  db,
  live,
  players,
  servers,
  stage,
}: {
  db: Database
  live: Live
  players: Players
  servers: Servers
  stage: Stage
}) {
  const changed = (server: string, uuid: string) => live.changed(`servers/${server}/players/${uuid}/remarks`)
  const personOf = (server: string, name: string) =>
    db.get<{ uuid: string; name: string }>(
      'SELECT uuid, name FROM players WHERE server_id = ? AND name = ? COLLATE NOCASE ORDER BY last_at DESC',
      server,
      name,
    )
  const file = (
    server: string,
    { uuid, name }: { uuid: string; name: string },
    kind: RemarkKind,
    text: string,
    by: string,
    until: number | null = null,
  ) => {
    db.run(
      'INSERT INTO remarks (id, server_id, uuid, name, kind, text, by_name, at, until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      newId(12),
      server,
      uuid,
      name,
      kind,
      text,
      by,
      Date.now(),
      until,
    )
    changed(server, uuid)
  }
  const spell = (until: number) => inOwn(m`bis ${{ at: until, form: 'moment' }}`)
  const sinceOf = (at: number) => inOwn(m`${{ at, form: 'moment' }}`)

  const act = async (server: string, action: PlayerAction, name: string, reason: string, by: string, until: number | null = null) => {
    const timed = action === 'ban' && until !== null
    if (timed && until <= Date.now()) throw new Refusal(400, m`Der Zeitpunkt liegt in der Vergangenheit`)
    await players.act(server, action, name, timed ? [reason.trim(), `(${spell(until)})`].filter(Boolean).join(' ') : reason)
    if (!FILED.has(action)) return
    const person = personOf(server, name)
    if (action !== 'kick')
      db.run("UPDATE remarks SET until = NULL WHERE server_id = ? AND name = ? COLLATE NOCASE AND kind = 'ban'", server, name)
    if (person || timed) file(server, person ?? { uuid: '', name }, action as RemarkKind, reason.trim(), by, timed ? until : null)
  }
  const release = async (now = Date.now()) => {
    for (const { id, server_id: server, name, uuid } of db.all<{ id: string; server_id: string; name: string; uuid: string }>(
      "SELECT id, server_id, name, uuid FROM remarks WHERE kind = 'ban' AND until IS NOT NULL AND until <= ?",
      now,
    )) {
      const unit = servers.units.get(server)
      if (!unit || unit.state === 'starting' || unit.state === 'stopping') continue
      try {
        await players.act(server, 'unban', name, '')
        db.run('UPDATE remarks SET until = NULL WHERE id = ?', id)
        file(server, { uuid, name }, 'unban', inOwn(m`Die Zeit ist um`), 'Headland')
      } catch (error) {
        console.error(`${unit.stored.name}:`, packText(reasonOf(error)))
      }
    }
  }

  const write = (server: string, to: string, from: string, text: string) => {
    const waiting = db.get<{ count: number }>(
      'SELECT count(*) AS count FROM letters WHERE server_id = ? AND to_name = ?',
      server,
      to,
    )!.count
    if (waiting >= MOST_LETTERS) throw new Refusal(409, m`Für ${to} warten schon genug Nachrichten`)
    db.run(
      'INSERT INTO letters (id, server_id, to_name, from_name, text, at) VALUES (?, ?, ?, ?, ?, ?)',
      newId(12),
      server,
      to,
      from,
      text,
      Date.now(),
    )
  }
  const deliver = (unit: Unit, player: string) => {
    const { id } = unit.stored
    const letters = db.all<{ id: string; from_name: string; text: string; at: number }>(
      'SELECT id, from_name, text, at FROM letters WHERE server_id = ? AND to_name = ? ORDER BY at',
      id,
      player,
    )
    if (letters.length === 0 || !unit.online.has(player) || unit.state !== 'running') return
    for (const letter of letters) {
      stage.whisper(id, player, inOwn(m`Nachricht von ${letter.from_name}, ${sinceOf(letter.at)}:`), 'gold')
      stage.whisper(id, player, letter.text, 'white')
      db.run('DELETE FROM letters WHERE id = ?', letter.id)
    }
  }
  servers.bus.on('joined', (unit, player) => {
    if (PLAYER_NAME.test(player)) servers.later(4000, () => deliver(unit, player))
  })
  servers.bus.on('chatted', (unit, player, said) => {
    const { id, settings } = unit.stored
    if (!settings.post || !/^!post(?:\s|$)/i.test(said) || !unit.online.has(player) || !PLAYER_NAME.test(player)) return
    const [, to, text] = /^!post\s+([.*]?\w{1,16})\s+(.{1,300})$/i.exec(said.trim()) ?? []
    if (!to || !text) return stage.whisper(id, player, inOwn(m`Schreib es so: !post Emi Bis morgen am Hafen`), 'gray')
    const person = personOf(id, to)
    if (!person) return stage.whisper(id, player, inOwn(m`${to} war noch nie hier.`), 'gray')
    try {
      write(id, person.name, player, text)
      stage.whisper(id, player, inOwn(m`${person.name} liest das beim nächsten Besuch.`), 'green')
      if (unit.online.has(person.name)) deliver(unit, person.name)
    } catch (error) {
      stage.whisper(id, player, inOwn(reasonOf(error)), 'gray')
    }
  })

  const timer = setInterval(() => void release(), MINUTE)
  timer.unref()

  return {
    act,
    release,
    list(server: string, uuid: string): Remark[] {
      servers.need(server)
      return db
        .all<Row>(
          'SELECT id, kind, text, by_name, at, until FROM remarks WHERE server_id = ? AND uuid = ? ORDER BY at DESC, rowid DESC LIMIT ?',
          server,
          uuid,
          MOST,
        )
        .map(({ by_name, ...row }) => ({ ...row, by: by_name }))
    },
    note(server: string, uuid: string, wish: { kind: 'note' | 'warn' | 'letter'; text: string }, by: string) {
      const unit = servers.need(server)
      const person = db.get<{ uuid: string; name: string }>('SELECT uuid, name FROM players WHERE server_id = ? AND uuid = ?', server, uuid)
      if (!person) throw missing(m`Diese Person`)
      if (wish.kind === 'letter') {
        write(server, person.name, by, wish.text)
        deliver(unit, person.name)
        return person.name
      }
      file(server, person, wish.kind, wish.text, by)
      if (wish.kind !== 'warn') return person.name
      const text = inOwn(m`Verwarnung: ${wish.text}`)
      if (unit.state === 'running' && unit.online.has(person.name))
        stage.announce(
          server,
          {
            way: 'title',
            text: inOwn(m`Verwarnung`),
            under: wish.text,
            colors: ['#ff5555'],
            bold: true,
            italic: false,
            seconds: 8,
            bar: 'red',
          },
          person.name,
        )
      else write(server, person.name, by, text)
      return person.name
    },
    drop(server: string, uuid: string, id: string) {
      if (db.run('DELETE FROM remarks WHERE server_id = ? AND uuid = ? AND id = ?', server, uuid, id) === 0)
        throw missing(m`Diesen Eintrag`)
      changed(server, uuid)
    },
    tidy: () => void db.run('DELETE FROM letters WHERE at < ?', Date.now() - KEPT),
    close: () => clearInterval(timer),
  }
}
