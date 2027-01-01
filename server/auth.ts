import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { agentOf } from '../shared/agent.ts'
import { isLanguage, m, type Language } from '../shared/speech.ts'
import type { Look } from '../shared/look.ts'
import { may, RIGHT_IDS, WHOLE, type Access, type Area, type Quota, type Right, type Role } from '../shared/rights.ts'
import {
  type DoorKey,
  type Grant,
  type Held,
  type Invite,
  type Key,
  type Level,
  LEVEL_ORDER,
  type Login,
  type Me,
  type SecondRule,
  type User,
} from '../shared/types.ts'
import type { Database } from './db.ts'
import { missing, Refusal } from './errors.ts'
import { matchingStep, newSecret, otpAddress } from './totp.ts'

const stretch = promisify(scrypt) as (password: string, salt: Buffer, length: number, options: object) => Promise<Buffer>
const COST = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 }
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const SESSION_DAYS = 30
const TRIES = 5
const MOST_CODES = 20
const MOST_FAILURES = 10_000
const MOST_DEVICES = 30
const MOST_WAITING = 20
const MOST_HASHING = 2
const MOST_QUEUED = 40
const SOON = 5
const devicesOf = (user: string) => `devices:${user}`

interface UserRow {
  id: string
  name: string
  password: string
  admin: number
  totp: string | null
  language: string | null
  created_at: number
  seen_at: number | null
  role_id: string | null
  note: string
  blocked: number
  quota: string | null
  look: string | null
}

interface RoleRow {
  id: string
  name: string
  rights: string
  every: Level | null
}

export interface Wish {
  name?: string | undefined
  admin: boolean
  role: string | null
  note?: string | undefined
  quota: Quota | null
  password?: string | undefined
  servers: Grant[]
}

export interface SignIn {
  user: string
  name: string
  ip: string
  browser: string | null
  system: string | null
}

export interface Who {
  id: string
  name: string
  admin: boolean
  rights: Right[]
  every: Level | null
  owes: boolean
  key: { level: Level; server: string | null } | null
  given?: Access | undefined
}

interface InviteRow {
  id: string
  hash: string
  admin: number
  servers: string
  expires_at: number
  role_id: string | null
  quota: string | null
}

const HELD: Access = { level: 'view', areas: [], owner: false }
const lower = (one: Level, other: Level) => (LEVEL_ORDER[one] < LEVEL_ORDER[other] ? one : other)
const higher = (one: Level, other: Level) => (LEVEL_ORDER[one] > LEVEL_ORDER[other] ? one : other)
const read = <T>(text: string | null) => (text === null ? null : (JSON.parse(text) as T))
export const isStaff = ({ admin, rights }: Pick<Who, 'admin' | 'rights'>) => admin || rights.length > 0

const tooMany = (seconds: number) => new Refusal(429, m`Zu viele Versuche. Probier es in ${seconds} Sekunden noch einmal.`)

let hashing = 0
const queued: (() => void)[] = []
const derive: typeof stretch = async (...values) => {
  if (hashing >= MOST_HASHING) {
    if (queued.length >= MOST_QUEUED) throw tooMany(SOON)
    await new Promise<void>((go) => void queued.push(go))
  } else hashing++
  try {
    return await stretch(...values)
  } finally {
    const next = queued.shift()
    if (next) next()
    else hashing--
  }
}

export function createLines(most = MOST_WAITING) {
  const lines = new Map<string, { last: Promise<unknown>; waiting: number }>()
  return async <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const line = lines.get(key) ?? { last: Promise.resolve(), waiting: 0 }
    if (line.waiting >= most) throw tooMany(SOON)
    lines.set(key, line)
    line.waiting++
    const turn = line.last.then(work)
    line.last = turn.catch(() => undefined)
    try {
      return await turn
    } finally {
      if (--line.waiting === 0) lines.delete(key)
    }
  }
}

export function netOf(ip: string): string {
  const plain = ip.slice(0, 64).replace(/^::ffff:(?=\d+\.)/i, '')
  if (!plain.includes(':')) return plain
  const [front = [], back = []] = plain.split('::').map((part) => part.split(':').filter(Boolean))
  const gap = Array.from({ length: Math.max(0, 8 - front.length - back.length) }, () => '0')
  return [...front, ...gap, ...back]
    .slice(0, 4)
    .map((part) => Number.parseInt(part, 16).toString(16))
    .join(':')
}

export const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const token = () => randomBytes(32).toString('base64url')

export const printOf = (data: Buffer) => `SHA256:${createHash('sha256').update(data).digest('base64').replace(/=+$/, '')}`

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('base64')}.${(await derive(password, salt, 32, COST)).toString('base64')}`
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  if (!stored) return (await hashPassword(password), false)
  const [salt, hash] = stored.split('.').map((part) => Buffer.from(part, 'base64')) as [Buffer, Buffer]
  return timingSafeEqual(await derive(password, salt, 32, COST), hash)
}

export type Auth = ReturnType<typeof createAuth>

export function createAuth(db: Database) {
  const failures = new Map<string, { count: number; until: number; at: number }>()
  const inLine = createLines()
  const usedSteps = new Map<string, number>()
  let setupCode = db.get('SELECT id FROM users LIMIT 1') ? null : (db.readSetting<string>('setupCode') ?? randomBytes(6).toString('hex'))
  db.writeSetting('setupCode', setupCode)

  let heldBy: (server: string) => Held | null = () => null
  const roleOf = (id: string | null) => (id ? db.get<RoleRow>('SELECT * FROM roles WHERE id = ?', id) : undefined)
  const whoOf = (row: UserRow, strong = false): Who => {
    const role = roleOf(row.role_id)
    const admin = row.admin === 1
    const rights = admin ? RIGHT_IDS : (read<Right[]>(role?.rights ?? null) ?? [])
    const rule = db.readSetting<SecondRule>('second') ?? 'none'
    return {
      id: row.id,
      name: row.name,
      admin,
      rights,
      every: role?.every ?? null,
      owes: !strong && row.totp === null && (rule === 'all' || (rule === 'staff' && isStaff({ admin, rights }))),
      key: null,
    }
  }
  const meOf = (row: UserRow): Me => {
    const { rights, every, owes } = whoOf(row)
    return {
      id: row.id,
      name: row.name,
      admin: row.admin === 1,
      rights,
      every,
      owes,
      role: roleOf(row.role_id)?.name ?? null,
      quota: read<Quota>(row.quota),
      twoFactor: row.totp !== null,
      password: row.password !== '',
      language: isLanguage(row.language) ? row.language : null,
      look: read<Look>(row.look),
    }
  }
  const rowOf = (id: string) => db.get<UserRow>('SELECT * FROM users WHERE id = ?', id)

  const guard = (place: string) => {
    const entry = failures.get(place)
    if (entry && entry.until > Date.now()) throw tooMany(Math.ceil((entry.until - Date.now()) / 1000))
  }
  let onLogin: (login: SignIn) => void = () => undefined
  let onSiege: (name: string, ip: string) => void = () => undefined
  const tidy = () => {
    if (failures.size <= MOST_FAILURES) return
    const now = Date.now()
    const drop = (old: (entry: { until: number; at: number }) => boolean) => {
      for (const [place, entry] of failures) if (failures.size > MOST_FAILURES && old(entry)) failures.delete(place)
    }
    drop(({ until, at }) => until < now && at < now - HOUR)
    drop(({ until }) => until < now)
    drop(() => true)
  }
  const fail = (place: string, name = '', ip = '', free = TRIES) => {
    const at = Date.now()
    const known = failures.get(place)
    const count = (known && known.at > at - DAY ? known.count : 0) + 1
    if (count === free && name) onSiege(name, ip)
    failures.delete(place)
    failures.set(place, { count, at, until: count < free ? 0 : at + Math.min(900, 2 ** (count - free) * 15) * 1000 })
    tidy()
  }

  const placeOf = (name: string, ip: string) => `${netOf(ip)}:${name.slice(0, 64).toLowerCase()}`
  const prove = async (name: string, password: string, ip: string): Promise<UserRow> => {
    guard(placeOf(name, ip))
    const row = db.get<UserRow>('SELECT * FROM users WHERE name = ?', name)
    const right = row ? await checkPassword(password, row.password) : (await hashPassword(password), false)
    if (row && right) {
      if (row.blocked === 1) throw new Refusal(403, m`Dein Konto ist gesperrt. Frag eine Person aus der Verwaltung.`)
      return row
    }
    fail(placeOf(name, ip), row?.name, ip)
    throw new Refusal(401, m`Name oder Passwort stimmt nicht`)
  }

  const knows = (id: string, password: string) =>
    inLine(`password:${id}`, async () => {
      const row = rowOf(id)
      if (!row) throw missing(m`Das Konto`)
      guard(`password:${id}`)
      const right = !row.password || (await checkPassword(password, row.password))
      if (!right) fail(`password:${id}`)
      return right
    })

  const open = (user: string, ip: string, agent: string, strong = false) => {
    const secret = token()
    const now = Date.now()
    db.run('DELETE FROM sessions WHERE seen_at < ?', now - SESSION_DAYS * DAY)
    db.run(
      'INSERT INTO sessions (hash, user_id, created_at, seen_at, ip, agent, strong) VALUES (?, ?, ?, ?, ?, ?, ?)',
      digest(secret),
      user,
      now,
      now,
      ip,
      agent.slice(0, 200),
      strong ? 1 : 0,
    )
    db.run('UPDATE users SET seen_at = ? WHERE id = ?', now, user)
    const { browser, system } = agentOf(agent)
    const mark = `${browser ?? ''}/${system ?? ''}`
    const known = db.readSetting<string[]>(devicesOf(user))
    if (!known?.includes(mark)) {
      db.writeSetting(devicesOf(user), [mark, ...(known ?? [])].slice(0, MOST_DEVICES))
      if (known) onLogin({ user, name: rowOf(user)!.name, ip, browser, system })
    }
    return secret
  }

  const nameFree = (name: string, except = '') => {
    if (db.get('SELECT id FROM users WHERE name = ? AND id <> ?', name, except))
      throw new Refusal(409, m`Den Namen gibt es schon`, { name: m`Den Namen gibt es schon` })
  }
  const add = async (name: string, password: string, admin: boolean) => {
    nameFree(name)
    const id = randomUUID()
    const hash = password ? await hashPassword(password) : ''
    nameFree(name)
    db.run('INSERT INTO users (id, name, password, admin, created_at) VALUES (?, ?, ?, ?, ?)', id, name, hash, admin ? 1 : 0, Date.now())
    return id
  }

  const keepInvite = ({ id, hash, admin, servers, expires_at, role_id, quota }: InviteRow) =>
    db.run(
      'INSERT INTO invites (id, hash, admin, servers, expires_at, role_id, quota) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id,
      hash,
      admin,
      servers,
      expires_at,
      role_id,
      quota,
    )

  const admins = () => db.get<{ n: number }>('SELECT count(*) AS n FROM users WHERE admin = 1')!.n

  const checkCode = (row: UserRow, code: string) => {
    const step = matchingStep(row.totp!, code)
    if (step !== null && (usedSteps.get(row.id) ?? 0) < step) {
      usedSteps.set(row.id, step)
      return true
    }
    return db.run('DELETE FROM recovery WHERE user_id = ? AND hash = ?', row.id, digest(code.trim().toLowerCase())) > 0
  }
  const confirm = (row: UserRow, code: string, ip: string) => {
    guard(`code:${row.id}`)
    const right = checkCode(row, code)
    if (right) failures.delete(`code:${row.id}`)
    else {
      fail(placeOf(row.name, ip))
      fail(`code:${row.id}`, '', '', MOST_CODES)
    }
    return right
  }

  const accessOf = (who: Who, server: string): Access | null => {
    if (who.given) return who.given
    if (who.key?.server && who.key.server !== server) return null
    const row = who.admin
      ? undefined
      : db.get<{ level: Level; areas: string; owner: number }>(
          'SELECT level, areas, owner FROM access WHERE user_id = ? AND server_id = ?',
          who.id,
          server,
        )
    if (!who.admin && !row && !who.every) return null
    const own: Access = who.admin
      ? WHOLE
      : {
          level: higher(row?.level ?? 'view', who.every ?? 'view'),
          areas: read<Area[]>(row?.areas ?? '[]')!,
          owner: row?.owner === 1,
        }
    if (!who.admin && !who.rights.includes('nodes') && heldBy(server)) return HELD
    if (!who.key || who.key.level === 'manage') return own
    return { level: lower(own.level, who.key.level), areas: [], owner: false }
  }

  const staysBelow = (who: Who, role: RoleRow | undefined) =>
    !role ||
    (read<Right[]>(role.rights)!.every((right) => who.rights.includes(right)) &&
      (!role.every || (who.every !== null && LEVEL_ORDER[role.every] <= LEVEL_ORDER[who.every])))
  const checkTarget = (who: Who, row: UserRow) => {
    if (who.admin) return
    if (row.admin === 1 || !staysBelow(who, roleOf(row.role_id))) throw new Refusal(403, m`Diese Person hat mehr Rechte als du`)
  }
  const exceeds = (who: Who, { id, level, areas }: Grant) => {
    const own = accessOf({ ...who, key: null }, id)
    return !own || LEVEL_ORDER[level] > LEVEL_ORDER[own.level] || areas.some((area) => !may(own, area))
  }
  const mayOwn = (who: Who, server: string) => {
    const own = accessOf(who, server)
    return who.admin || own?.owner === true || (own?.level === 'manage' && who.rights.includes('create'))
  }
  const checkEntry = (who: Who, row: UserRow) => {
    checkTarget(who, row)
    if (who.admin || who.id === row.id) return
    if (
      (row.quota !== null && !who.rights.includes('create')) ||
      grantsOf(row.id).some((grant) => exceeds(who, grant) || (grant.owner && !mayOwn(who, grant.id)))
    )
      throw new Refusal(403, m`Diese Person hat mehr Rechte als du`)
  }
  const grantsOf = (id: string) =>
    db
      .all<{ server_id: string; level: Level; areas: string; owner: number }>('SELECT * FROM access WHERE user_id = ?', id)
      .map((row) => ({ id: row.server_id, level: row.level, areas: read<Area[]>(row.areas)!, owner: row.owner === 1 }))
  const checkWish = (who: Who, wish: Wish, row: UserRow | null) => {
    if (wish.role && !roleOf(wish.role)) throw missing(m`Diese Rolle`)
    if (who.admin) return
    const before = row ? grantsOf(row.id) : []
    const same = (one: Grant) =>
      before.some(({ id, level, areas }) => id === one.id && level === one.level && areas.join() === one.areas.join())
    const beyond = wish.servers.some((grant) => !same(grant) && exceeds(who, grant))
    const quota = JSON.stringify(wish.quota) !== JSON.stringify(read<Quota>(row?.quota ?? null)) && !who.rights.includes('create')
    if (
      wish.admin ||
      beyond ||
      (wish.quota && quota) ||
      (wish.role !== (row?.role_id ?? null) && !staysBelow(who, roleOf(wish.role ?? null)))
    )
      throw new Refusal(403, m`Du kannst niemandem mehr Rechte geben, als du selbst hast`)
  }

  return {
    setupCode: () => setupCode,
    watch(login: typeof onLogin, siege: typeof onSiege) {
      onLogin = login
      onSiege = siege
    },
    guard,
    fail,
    enter(id: string, ip: string, agent: string, strong: boolean) {
      const row = rowOf(id)
      if (!row) throw missing(m`Das Konto`)
      if (row.blocked === 1) throw new Refusal(403, m`Dein Konto ist gesperrt. Frag eine Person aus der Verwaltung.`)
      return open(id, ip, agent, strong)
    },
    async join(wanted: string, { role, quota }: Pick<Wish, 'role' | 'quota'>) {
      const base = wanted
        .normalize('NFC')
        .replace(/[^\p{L}\p{N}._-]+/gu, '')
        .replace(/^[._-]+/, '')
        .slice(0, 28)
        .padEnd(2, '0')
      const free = (name: string) => !db.get('SELECT id FROM users WHERE name = ?', name)
      let name = base
      for (let count = 2; !free(name); count++) name = `${base}${count}`
      const id = await add(name, '', false)
      db.run(
        'UPDATE users SET role_id = ?, quota = ? WHERE id = ?',
        role && roleOf(role) ? role : null,
        quota ? JSON.stringify(quota) : null,
        id,
      )
      return id
    },
    async setUp(code: string, name: string, password: string, ip: string, agent: string) {
      guard(`setup:${netOf(ip)}`)
      if (!setupCode) throw new Refusal(409, m`Headland ist schon eingerichtet`)
      if (code !== setupCode) {
        fail(`setup:${netOf(ip)}`)
        throw new Refusal(403, m`Der Code stimmt nicht`, { code: m`Der Code stimmt nicht. Er steht im Protokoll des Containers.` })
      }
      setupCode = null
      const id = await add(name, password, true).catch((error: unknown) => {
        setupCode = code
        throw error
      })
      db.writeSetting('setupCode', null)
      return open(id, ip, agent)
    },

    signIn: (name: string, password: string, code: string, ip: string, agent: string) =>
      inLine(netOf(ip), async () => {
        const row = await prove(name, password, ip)
        if (row.totp) {
          if (!code) throw new Refusal(401, m`Gib den Code aus deiner App ein`, { code: '' })
          if (!confirm(row, code, ip))
            throw new Refusal(401, m`Der Code stimmt nicht`, { code: m`Der Code stimmt nicht oder ist abgelaufen` })
        }
        failures.delete(placeOf(name, ip))
        return open(row.id, ip, agent)
      }),
    knock: (name: string, password: string, ip: string) =>
      inLine(netOf(ip), async () => {
        const row = await prove(name, password, ip)
        if (whoOf(row).owes) throw new Refusal(403, m`Richte zuerst im Browser den zweiten Faktor ein`)
        if (!row.totp) failures.delete(placeOf(name, ip))
        return { who: whoOf(row), second: row.totp !== null }
      }),
    confirm(id: string, code: string, ip: string) {
      const row = rowOf(id)
      if (!row?.totp) return false
      guard(placeOf(row.name, ip))
      const right = confirm(row, code, ip)
      if (right) failures.delete(placeOf(row.name, ip))
      return right
    },
    byDoorKey(name: string, data: Buffer): { who: Who; key: string } | null {
      const row = db.get<UserRow & { key: string }>(
        'SELECT users.*, doorkeys.id AS key FROM doorkeys JOIN users ON users.id = doorkeys.user_id WHERE users.name = ? AND doorkeys.data = ?',
        name,
        data.toString('base64'),
      )
      return row && row.blocked === 0 && !whoOf(row).owes ? { who: whoOf(row), key: row.key } : null
    },
    seen(id: string, doorKey: string | null) {
      db.run('UPDATE users SET seen_at = ? WHERE id = ?', Date.now(), id)
      if (doorKey) db.run('UPDATE doorkeys SET used_at = ? WHERE id = ?', Date.now(), doorKey)
    },
    signOut: (secret: string) => void db.run('DELETE FROM sessions WHERE hash = ?', digest(secret)),

    bySession(secret: string): Who | null {
      const hash = digest(secret)
      const row = db.get<UserRow & { last: number; strong: number }>(
        'SELECT users.*, sessions.seen_at AS last, sessions.strong FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.hash = ?',
        hash,
      )
      const now = Date.now()
      if (!row || row.blocked === 1 || row.last < now - SESSION_DAYS * DAY) return null
      if (row.last < now - 5 * 60 * 1000) {
        db.run('UPDATE sessions SET seen_at = ? WHERE hash = ?', now, hash)
        db.run('UPDATE users SET seen_at = ? WHERE id = ?', now, row.id)
      }
      return whoOf(row, row.strong === 1)
    },
    byKey(secret: string): Who | null {
      const row = db.get<
        UserRow & { key: string; level: Level; server_id: string | null; expires_at: number | null; used_at: number | null }
      >(
        `SELECT users.*, keys.id AS key, keys.level, keys.server_id, keys.expires_at, keys.used_at
         FROM keys JOIN users ON users.id = keys.user_id WHERE keys.hash = ?`,
        digest(secret),
      )
      const now = Date.now()
      if (!row || row.blocked === 1 || (row.expires_at !== null && row.expires_at < now)) return null
      if ((row.used_at ?? 0) < now - 60_000) db.run('UPDATE keys SET used_at = ? WHERE id = ?', now, row.key)
      return { ...whoOf(row), owes: false, key: { level: row.level, server: row.server_id } }
    },

    whoIs(id: string): Who | null {
      const row = rowOf(id)
      return row && row.blocked === 0 && !whoOf(row).owes ? whoOf(row) : null
    },
    blocked: () => db.get<{ n: number }>('SELECT count(*) AS n FROM users WHERE blocked = 1')!.n,
    first(): Who | null {
      const row = db.get<UserRow>('SELECT * FROM users ORDER BY created_at LIMIT 1')
      return row ? whoOf(row) : null
    },
    me(id: string): Me | null {
      const row = rowOf(id)
      return row ? meOf(row) : null
    },
    setLanguage: (id: string, language: Language | null) => void db.run('UPDATE users SET language = ? WHERE id = ?', language, id),
    setLook: (id: string, look: Look) => void db.run('UPDATE users SET look = ? WHERE id = ?', JSON.stringify(look), id),
    accessOf,
    levelOf: (who: Who, server: string): Level | null => accessOf(who, server)?.level ?? null,
    watchHeld: (find: (server: string) => Held | null) => void (heldBy = find),
    mayPanel: (who: Who, right: Right) =>
      (who.admin || who.rights.includes(right)) && (!who.key || (who.key.level === 'manage' && who.key.server === null)),
    owned: (user: string) =>
      db.all<{ server_id: string }>('SELECT server_id FROM access WHERE user_id = ? AND owner = 1', user).map(({ server_id }) => server_id),
    ownerOf: (server: string) =>
      db.get<UserRow>('SELECT users.* FROM access JOIN users ON users.id = access.user_id WHERE server_id = ? AND owner = 1', server)?.id ??
      null,
    mayOwn,
    quotaOf: (id: string) => read<Quota>(rowOf(id)?.quota ?? null),
    setOwner(server: string, user: string | null) {
      if (user && !rowOf(user)) throw missing(m`Das Konto`)
      db.tx(() => {
        db.run('DELETE FROM access WHERE server_id = ? AND owner = 1', server)
        if (user)
          db.run("INSERT OR REPLACE INTO access (server_id, user_id, level, areas, owner) VALUES (?, ?, 'manage', '[]', 1)", server, user)
      })
    },

    async changePassword(id: string, before: string, next: string, keep: string) {
      if (!(await knows(id, before)))
        throw new Refusal(400, m`Das bisherige Passwort stimmt nicht`, { before: m`Das bisherige Passwort stimmt nicht` })
      db.run('UPDATE users SET password = ? WHERE id = ?', await hashPassword(next), id)
      db.run('DELETE FROM sessions WHERE user_id = ? AND hash <> ?', id, digest(keep))
    },
    prepareTwoFactor(id: string) {
      const row = rowOf(id)
      if (!row) throw missing(m`Das Konto`)
      const secret = newSecret()
      return { secret, address: otpAddress(secret, row.name, db.readSetting<{ name?: string }>('brand')?.name ?? 'Headland') }
    },
    enableTwoFactor(id: string, secret: string, code: string) {
      if (rowOf(id)?.totp) throw new Refusal(409, m`Der zweite Faktor ist schon eingeschaltet. Schalte ihn zuerst aus.`)
      if (matchingStep(secret, code) === null)
        throw new Refusal(400, m`Der Code stimmt nicht`, { code: m`Der Code stimmt nicht. Prüf die Uhrzeit deines Handys.` })
      const codes = Array.from({ length: 8 }, () => randomBytes(5).toString('hex'))
      db.tx(() => {
        db.run('UPDATE users SET totp = ? WHERE id = ?', secret, id)
        db.run('DELETE FROM recovery WHERE user_id = ?', id)
        for (const entry of codes) db.run('INSERT INTO recovery (user_id, hash) VALUES (?, ?)', id, digest(entry))
      })
      return codes
    },
    async disableTwoFactor(id: string, password: string) {
      if (!(await knows(id, password))) throw new Refusal(400, m`Das Passwort stimmt nicht`, { password: m`Das Passwort stimmt nicht` })
      db.run('UPDATE users SET totp = NULL WHERE id = ?', id)
      db.run('DELETE FROM recovery WHERE user_id = ?', id)
    },

    users(): User[] {
      const counts = (table: 'sessions' | 'keys') =>
        new Map(
          db
            .all<{ id: string; n: number }>(`SELECT user_id AS id, count(*) AS n FROM ${table} GROUP BY user_id`)
            .map(({ id, n }) => [id, n]),
        )
      const [sessions, keys] = [counts('sessions'), counts('keys')]
      return db.all<UserRow>('SELECT * FROM users ORDER BY name').map((row) => ({
        id: row.id,
        name: row.name,
        admin: row.admin === 1,
        role: row.role_id,
        note: row.note,
        blocked: row.blocked === 1,
        quota: read<Quota>(row.quota),
        twoFactor: row.totp !== null,
        createdAt: row.created_at,
        seenAt: row.seen_at,
        sessions: sessions.get(row.id) ?? 0,
        keys: keys.get(row.id) ?? 0,
        servers: grantsOf(row.id),
      }))
    },
    add,
    checkWish: (who: Who, wish: Wish) => checkWish(who, wish, null),
    async change(id: string, input: Wish, by: Who | null = null) {
      const fresh = input.password ? await hashPassword(input.password) : null
      const row = rowOf(id)
      if (!row) throw missing(m`Das Konto`)
      if (by) {
        if (fresh) checkEntry(by, row)
        else checkTarget(by, row)
        checkWish(by, input, row)
      }
      if (row.admin === 1 && !input.admin && admins() === 1) throw new Refusal(409, m`Eine Person muss Administrator bleiben`)
      const name = input.name ?? row.name
      if (name !== row.name) nameFree(name, id)
      const password = fresh ?? row.password
      const owned = new Set(grantsOf(id).flatMap(({ id: server, owner }) => (owner ? [server] : [])))
      db.tx(() => {
        db.run(
          'UPDATE users SET name = ?, admin = ?, role_id = ?, note = ?, quota = ?, password = ? WHERE id = ?',
          name,
          input.admin ? 1 : 0,
          input.role,
          input.note ?? row.note,
          input.quota ? JSON.stringify(input.quota) : null,
          password,
          id,
        )
        if (input.password) db.run('DELETE FROM sessions WHERE user_id = ?', id)
        db.run('DELETE FROM access WHERE user_id = ? AND owner = 0', id)
        for (const entry of input.servers)
          if (!owned.has(entry.id))
            db.run(
              'INSERT OR REPLACE INTO access (server_id, user_id, level, areas) VALUES (?, ?, ?, ?)',
              entry.id,
              id,
              entry.level,
              JSON.stringify(entry.areas),
            )
      })
    },
    block(id: string, on: boolean, by: Who) {
      const row = rowOf(id)
      if (!row) throw missing(m`Das Konto`)
      checkTarget(by, row)
      if (on && id === by.id) throw new Refusal(409, m`Dich selbst kannst du nicht sperren`)
      db.run('UPDATE users SET blocked = ? WHERE id = ?', on ? 1 : 0, id)
      if (on) db.run('DELETE FROM sessions WHERE user_id = ?', id)
    },
    dropTwoFactor(id: string, by: Who) {
      const row = rowOf(id)
      if (!row) throw missing(m`Das Konto`)
      checkEntry(by, row)
      db.run('UPDATE users SET totp = NULL WHERE id = ?', id)
      db.run('DELETE FROM recovery WHERE user_id = ?', id)
    },
    resetLink(id: string, by: Who) {
      const row = rowOf(id)
      if (!row) throw missing(m`Das Konto`)
      checkEntry(by, row)
      const code = randomBytes(24).toString('base64url')
      db.run('DELETE FROM resets WHERE user_id = ? OR expires_at < ?', id, Date.now())
      db.run('INSERT INTO resets (hash, user_id, expires_at) VALUES (?, ?, ?)', digest(code), id, Date.now() + DAY)
      return code
    },
    isReset(code: string, ip: string) {
      guard(`reset:${netOf(ip)}`)
      const found = db.get<{ name: string }>(
        'SELECT users.name FROM resets JOIN users ON users.id = resets.user_id WHERE hash = ? AND expires_at > ?',
        digest(code),
        Date.now(),
      )
      if (!found) fail(`reset:${netOf(ip)}`)
      return found?.name ?? null
    },
    async reset(code: string, password: string, ip: string) {
      const row = db.get<{ user_id: string }>('SELECT user_id FROM resets WHERE hash = ? AND expires_at > ?', digest(code), Date.now())
      if (!row || !this.isReset(code, ip)) throw new Refusal(410, m`Dieser Link gilt nicht mehr`)
      const hash = await hashPassword(password)
      db.tx(() => {
        if (db.run('DELETE FROM resets WHERE hash = ?', digest(code)) === 0) throw new Refusal(410, m`Dieser Link gilt nicht mehr`)
        db.run('UPDATE users SET password = ? WHERE id = ?', hash, row.user_id)
        db.run('DELETE FROM resets WHERE user_id = ?', row.user_id)
        db.run('DELETE FROM sessions WHERE user_id = ?', row.user_id)
      })
      return row.user_id
    },
    checkTarget(id: string, by: Who) {
      const row = rowOf(id)
      if (!row) throw missing(m`Das Konto`)
      checkTarget(by, row)
    },
    sessions: (user: string, current = ''): Login[] =>
      db
        .all<{ hash: string; created_at: number; seen_at: number; ip: string; agent: string }>(
          'SELECT * FROM sessions WHERE user_id = ? AND seen_at > ? ORDER BY seen_at DESC',
          user,
          Date.now() - SESSION_DAYS * DAY,
        )
        .map(({ hash, created_at: createdAt, seen_at: seenAt, ip, agent }) => ({
          id: hash.slice(0, 16),
          createdAt,
          seenAt,
          ip,
          agent,
          own: current !== '' && hash === digest(current),
        })),
    endSession: (user: string, id: string) => db.run('DELETE FROM sessions WHERE user_id = ? AND substr(hash, 1, 16) = ?', user, id) > 0,
    endSessions: (user: string, keep = '') => db.run('DELETE FROM sessions WHERE user_id = ? AND hash <> ?', user, digest(keep)),

    roles: (): Role[] =>
      db
        .all<RoleRow & { people: number }>(
          'SELECT roles.*, (SELECT count(*) FROM users WHERE role_id = roles.id) AS people FROM roles ORDER BY name',
        )
        .map(({ id, name, rights, every, people }) => ({ id, name, rights: read<Right[]>(rights)!, every, people })),
    saveRole(id: string | null, { name, rights, every }: Pick<Role, 'name' | 'rights' | 'every'>) {
      if (id && !roleOf(id)) throw missing(m`Diese Rolle`)
      if (db.get('SELECT id FROM roles WHERE name = ? AND id <> ?', name, id ?? ''))
        throw new Refusal(409, m`Den Namen gibt es schon`, { name: m`Den Namen gibt es schon` })
      const key = id ?? randomUUID()
      db.run(
        `INSERT INTO roles (id, name, rights, every, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (id) DO UPDATE SET name = ?2, rights = ?3, every = ?4`,
        key,
        name,
        JSON.stringify(rights),
        every,
        Date.now(),
      )
      return key
    },
    withRole: (id: string) => db.all<{ id: string }>('SELECT id FROM users WHERE role_id = ?', id).map((row) => row.id),
    removeRole(id: string) {
      const row = roleOf(id)
      if (!row) throw missing(m`Diese Rolle`)
      db.run('DELETE FROM roles WHERE id = ?', id)
      return row.name
    },
    invite({ admin, role, quota, servers, days }: Wish & { days: number }) {
      const code = randomBytes(18).toString('base64url')
      const id = randomUUID()
      db.run('DELETE FROM invites WHERE expires_at < ?', Date.now())
      keepInvite({
        id,
        hash: digest(code),
        admin: admin ? 1 : 0,
        servers: JSON.stringify(servers),
        expires_at: Date.now() + days * DAY,
        role_id: role,
        quota: quota ? JSON.stringify(quota) : null,
      })
      return { id, code }
    },
    invites: (): Invite[] =>
      db
        .all<InviteRow>('SELECT * FROM invites WHERE expires_at > ? ORDER BY expires_at', Date.now())
        .map(({ id, admin, servers, expires_at: expiresAt, role_id: role, quota }) => ({
          id,
          admin: admin === 1,
          role,
          quota: read<Quota>(quota),
          servers: JSON.parse(servers) as Invite['servers'],
          expiresAt,
        })),
    revoke: (id: string) => db.run('DELETE FROM invites WHERE id = ?', id) > 0,
    isInvited(code: string, ip: string) {
      guard(`invite:${netOf(ip)}`)
      const found = Boolean(db.get('SELECT id FROM invites WHERE hash = ? AND expires_at > ?', digest(code), Date.now()))
      if (!found) fail(`invite:${netOf(ip)}`)
      return found
    },
    async accept(code: string, name: string, password: string, ip: string, agent: string) {
      const row = db.get<InviteRow>('SELECT * FROM invites WHERE hash = ? AND expires_at > ?', digest(code), Date.now())
      if (!row || !this.isInvited(code, ip) || db.run('DELETE FROM invites WHERE id = ?', row.id) === 0)
        throw new Refusal(410, m`Diese Einladung gilt nicht mehr`)
      const id = await add(name, password, row.admin === 1).catch((error: unknown) => {
        keepInvite(row)
        throw error
      })
      await this.change(id, {
        admin: row.admin === 1,
        role: row.role_id,
        quota: read<Quota>(row.quota),
        servers: JSON.parse(row.servers) as Invite['servers'],
      })
      return open(id, ip, agent)
    },
    remove(id: string, by: Who) {
      const row = rowOf(id)
      if (!row) throw missing(m`Das Konto`)
      checkTarget(by, row)
      if (row.admin === 1 && admins() === 1) throw new Refusal(409, m`Eine Person muss Administrator bleiben`)
      db.run('DELETE FROM users WHERE id = ?', id)
      db.run('DELETE FROM settings WHERE key = ?', devicesOf(id))
    },

    keys: (user: string): Key[] =>
      db
        .all<{
          id: string
          name: string
          hint: string
          level: Level
          server_id: string | null
          created_at: number
          used_at: number | null
          expires_at: number | null
        }>('SELECT * FROM keys WHERE user_id = ? ORDER BY created_at DESC', user)
        .map((row) => ({
          id: row.id,
          name: row.name,
          hint: row.hint,
          level: row.level,
          server: row.server_id,
          createdAt: row.created_at,
          usedAt: row.used_at,
          expiresAt: row.expires_at,
        })),
    addKey(user: string, input: { name: string; level: Level; server: string | null; days: number }) {
      const secret = `hl_${token()}`
      db.run(
        'INSERT INTO keys (id, user_id, name, hash, hint, level, server_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        randomUUID(),
        user,
        input.name,
        digest(secret),
        secret.slice(0, 7),
        input.level,
        input.server,
        Date.now(),
        input.days > 0 ? Date.now() + input.days * DAY : null,
      )
      return secret
    },
    removeKey: (user: string, id: string) => db.run('DELETE FROM keys WHERE user_id = ? AND id = ?', user, id) > 0,

    doorKeys: (user: string): DoorKey[] =>
      db
        .all<{ id: string; name: string; kind: string; print: string; created_at: number; used_at: number | null }>(
          'SELECT * FROM doorkeys WHERE user_id = ? ORDER BY created_at DESC',
          user,
        )
        .map(({ id, name, kind, print, created_at: createdAt, used_at: usedAt }) => ({ id, name, kind, print, createdAt, usedAt })),
    addDoorKey(user: string, name: string, { kind, data }: { kind: string; data: Buffer }) {
      if (db.get('SELECT id FROM doorkeys WHERE user_id = ? AND data = ?', user, data.toString('base64')))
        throw new Refusal(409, m`Diesen Schlüssel hast du schon`, { key: m`Diesen Schlüssel hast du schon` })
      db.run(
        'INSERT INTO doorkeys (id, user_id, name, kind, data, print, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        randomUUID(),
        user,
        name,
        kind,
        data.toString('base64'),
        printOf(data),
        Date.now(),
      )
    },
    removeDoorKey: (user: string, id: string) => db.run('DELETE FROM doorkeys WHERE user_id = ? AND id = ?', user, id) > 0,
  }
}
