import { randomInt } from 'node:crypto'
import {
  type Entrance,
  freshCode,
  type GateKey,
  type KeyResult,
  type KeyUse,
  type KeyView,
  type KeyWish,
  tidyCode,
  troubleOf,
} from '../shared/gate.ts'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { m, type Text } from '../shared/speech.ts'
import { doorOf, type Server } from '../shared/types.ts'
import type { Who } from './auth.ts'
import type { Database } from './db.ts'
import { missing, Refusal, textOf } from './errors.ts'
import type { Live } from './live.ts'
import { newId } from './servers.ts'
import { inOwn } from './speech.ts'

const HOUR = 3_600_000
const MOST = 1000
const TROUBLE: Record<NonNullable<ReturnType<typeof troubleOf>>, Text> = {
  off: m`Dieser Schlüssel ist ausgeschaltet`,
  late: m`Dieser Schlüssel ist abgelaufen`,
  empty: m`Dieser Schlüssel ist schon aufgebraucht`,
}

type Reach = <T>(who: Who, method: string, path: string, sent?: unknown) => Promise<T>
type Stored = Omit<KeyWish, 'code'> & { off: boolean }
interface Sign {
  text: string
  bedrock: number | null
}
export type GateKeys = ReturnType<typeof createGateKeys>

const porter = (name: string, commands = false): Who => ({
  id: 'pfoertner',
  name,
  admin: false,
  rights: [],
  every: null,
  owes: false,
  key: null,
  given: { level: 'view', areas: commands ? ['players', 'console'] : ['players'], owner: false },
})

export function createGateKeys({ db, fleet, live }: { db: Database; fleet: () => Promise<Server[]>; live: Live }) {
  let reach: Reach = () => Promise.reject(new Refusal(503, m`Headland startet gerade`))
  const lines = new Map<string, Promise<unknown>>()
  const changed = (servers: string[]) => live.changed(...servers.map((server) => `servers/${server}/keys`))

  const usesOf = (key: string): KeyUse[] =>
    db.all<KeyUse>('SELECT name, uuid, at, way FROM keyuses WHERE key_id = ? ORDER BY at DESC', key).map((use) => ({ ...use }))
  const show = (row: { id: string; code: string; record: string; by_name: string; at: number }): GateKey => ({
    ...(JSON.parse(row.record) as Stored),
    id: row.id,
    code: row.code,
    by: row.by_name,
    at: row.at,
    used: usesOf(row.id),
  })
  const all = () => db.all<Parameters<typeof show>[0]>('SELECT id, code, record, by_name, at FROM gatekeys ORDER BY at DESC, id').map(show)
  const find = (id: string): GateKey => {
    const row = db.get<Parameters<typeof show>[0]>('SELECT id, code, record, by_name, at FROM gatekeys WHERE id = ?', id)
    if (!row) throw missing(m`Diesen Schlüssel`)
    return show(row)
  }
  const isFree = (code: string, but = '') => !db.get('SELECT 1 FROM gatekeys WHERE code = ? AND id <> ?', code, but)
  const byCode = (code: string): GateKey => {
    const row = db.get<Parameters<typeof show>[0]>('SELECT id, code, record, by_name, at FROM gatekeys WHERE code = ?', tidyCode(code))
    if (!row) throw new Refusal(404, m`Diesen Schlüssel gibt es nicht`, { code: m`Diesen Schlüssel gibt es nicht` })
    return show(row)
  }
  const checked = (key: GateKey): GateKey => {
    const trouble = troubleOf(key, Date.now())
    if (trouble) throw new Refusal(409, TROUBLE[trouble], { code: TROUBLE[trouble] })
    return key
  }
  const store = (id: string, { code, ...wish }: KeyWish & { off: boolean }) =>
    db.run('UPDATE gatekeys SET code = ?, record = ? WHERE id = ?', code, JSON.stringify(wish), id)
  const taken = () => new Refusal(409, m`Dieser Code ist schon vergeben`, { code: m`Schon vergeben` })

  const signsOf = (servers: Server[]): Promise<Sign[]> =>
    Promise.all(
      servers.map(({ id }) =>
        reach<Sign>(porter('Headland'), 'GET', `servers/${id}/gate/door`).catch((): Sign => ({ text: '', bedrock: null })),
      ),
    )
  const textIn = (signs: Sign[]) => [...new Set(signs.map(({ text }) => text).filter(Boolean))].join('\n\n')

  const use = async (code: string, name: string, agreed: boolean, way: KeyUse['way']): Promise<KeyResult> => {
    const key = byCode(code)
    const now = Date.now()
    const endOf = (from: number) => (key.stay > 0 ? from + key.stay * HOUR : null)
    const own = key.used.find((entry) => entry.name.toLowerCase() === name.toLowerCase())
    const going = own !== undefined && (endOf(own.at) ?? Infinity) > now
    if (!going || key.off || (key.until !== null && key.until <= now)) checked(key)
    if (key.name && key.name.toLowerCase() !== name.toLowerCase())
      throw new Refusal(409, m`Dieser Schlüssel ist für jemand anderen gedacht`, {
        name: m`Dieser Schlüssel ist für jemand anderen gedacht`,
      })
    const servers = (await fleet()).filter(({ id }) => key.servers.includes(id))
    if (servers.length === 0) throw new Refusal(409, m`Zu diesem Schlüssel gibt es keinen Server mehr`)
    const who = porter(inOwn(m`Schlüssel „${key.title}“`), key.commands !== '')
    if (!agreed && way === 'web') {
      if (textIn(await signsOf(servers))) throw new Refusal(400, m`Stimm zuerst den Regeln zu`, { agreed: m`Stimm zuerst den Regeln zu` })
    }
    const until = endOf(going ? own.at : now)
    let person = { name, uuid: '' }
    const doors: KeyResult['doors'] = []
    for (const server of servers) {
      const door = { id: server.id, name: server.name, address: doorOf(server), page: server.page, until }
      try {
        const answer = await reach<{ entrance: Entrance; name: string; uuid: string }>(who, 'POST', `servers/${server.id}/gate/admit`, {
          name,
          by: key.title,
          until,
          again: own !== undefined,
          gift: key.kit || key.commands ? { kit: key.kit, commands: key.commands } : null,
        })
        person = { name: answer.name, uuid: answer.uuid }
        doors.push({ ...door, entrance: answer.entrance, problem: null })
      } catch (error) {
        if (servers.length === 1) throw error
        doors.push({ ...door, entrance: null, problem: textOf(error) })
      }
    }
    if (doors.every(({ entrance }) => entrance === null)) throw new Refusal(409, doors[0]!.problem ?? m`Das hat nicht geklappt`)
    if (!going && doors.some(({ entrance }) => entrance !== null && entrance !== 'known')) {
      db.run(
        'INSERT OR REPLACE INTO keyuses (key_id, uuid, name, at, way) VALUES (?, ?, ?, ?, ?)',
        key.id,
        person.uuid,
        person.name,
        now,
        way,
      )
      changed(key.servers)
    }
    return { name: person.name, doors }
  }
  const view = async (code: string): Promise<KeyView> => {
    const key = checked(byCode(code))
    const servers = (await fleet()).filter(({ id }) => key.servers.includes(id))
    const signs = await signsOf(servers)
    return {
      title: key.title,
      by: key.by,
      name: key.name,
      stay: key.stay,
      until: key.until,
      left: key.uses > 0 ? key.uses - key.used.length : null,
      text: textIn(signs),
      doors: servers.map((server, index) => ({
        id: server.id,
        name: server.name,
        software: `${inOwn(SOFTWARE_INFO[server.software].title)} ${server.version}`.trim(),
        address: doorOf(server),
        state: server.state,
        online: server.online.length,
        slots: server.slots,
        listed: server.listed,
        page: server.page,
        bedrock: signs[index]!.bedrock,
      })),
    }
  }

  return {
    serve: (next: Reach) => void (reach = next),
    find,
    view,
    list: (server: string) => all().filter(({ servers }) => servers.includes(server)),
    add(wish: KeyWish, count: number, by: string): GateKey[] {
      if (db.get<{ count: number }>('SELECT count(*) AS count FROM gatekeys')!.count + count > MOST)
        throw new Refusal(409, m`Mehr als ${MOST} Schlüssel gehen nicht`)
      if (wish.code && (count > 1 || !isFree(wish.code))) throw taken()
      const made = db.tx(() =>
        Array.from({ length: count }, () => {
          const id = newId(10)
          const { code: own, ...rest } = wish
          const code = own || freshCode(randomInt)
          db.run(
            'INSERT INTO gatekeys (id, code, record, by_name, at) VALUES (?, ?, ?, ?, ?)',
            id,
            code,
            JSON.stringify({ ...rest, off: false }),
            by,
            Date.now(),
          )
          return id
        }),
      )
      changed(wish.servers)
      return made.map(find)
    },
    change(id: string, wish: KeyWish): GateKey {
      const before = find(id)
      const code = wish.code || before.code
      if (!isFree(code, id)) throw taken()
      store(id, { ...wish, code, off: before.off })
      changed([...before.servers, ...wish.servers])
      return find(id)
    },
    turn(id: string, off: boolean): GateKey {
      const { id: _id, by: _by, at: _at, used: _used, ...wish } = find(id)
      store(id, { ...wish, off })
      changed(wish.servers)
      return find(id)
    },
    remove(id: string): GateKey {
      const key = find(id)
      db.run('DELETE FROM gatekeys WHERE id = ?', id)
      changed(key.servers)
      return key
    },
    use(code: string, name: string, agreed: boolean, way: KeyUse['way']): Promise<KeyResult> {
      const mark = tidyCode(code)
      const next = (lines.get(mark) ?? Promise.resolve()).then(
        () => use(code, name, agreed, way),
        () => use(code, name, agreed, way),
      )
      const line = next.catch(() => undefined)
      lines.set(mark, line)
      void line.then(() => {
        if (lines.get(mark) === line) lines.delete(mark)
      })
      return next
    },
  }
}
