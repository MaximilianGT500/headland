import { createHash, randomBytes } from 'node:crypto'
import { m, type Text } from '../shared/speech.ts'
import type { Bond, Entry, EntryKind, EntrySettings } from '../shared/types.ts'
import type { Auth } from './auth.ts'
import type { Database } from './db.ts'
import { missing, Refusal } from './errors.ts'
import type { Web } from './web.ts'

const PATIENCE = 10 * 60 * 1000
const MOST_OPEN = 5000
const GOOGLE = 'https://accounts.google.com'

export interface StoredEntry extends EntrySettings {
  secret: string
}

interface Way {
  authorize: string
  token: string
  scope: string
  basic: boolean
  issuer: string | null
  who: (tokens: Tokens, nonce: string, client: string) => Promise<Person>
}

interface Tokens {
  access_token?: string
  id_token?: string
  error?: string
}

interface Person {
  subject: string
  name: string
}

interface Trip {
  entry: EntryKind
  state: string
  verifier: string
  nonce: string
  back: string
  user: string | null
  until: number
}

interface Discovery {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  token_endpoint_auth_methods_supported?: string[]
}

export type Arrival = { kind: 'in'; secret: string } | { kind: 'code'; ticket: string } | { kind: 'bound' }

const fresh = () => randomBytes(32).toString('base64url')
const refused = () => new Refusal(502, m`Der andere Dienst hat die Anmeldung nicht bestätigt`)

export type Providers = ReturnType<typeof createProviders>

export function createProviders({ db, auth, web }: { db: Database; auth: Auth; web: Web }) {
  const trips = new Map<string, Trip>()
  const tickets = new Map<string, { user: string; until: number }>()
  const read = () => db.readSetting<StoredEntry[]>('entries') ?? []
  const entryOf = (kind: string) => {
    const entry = read().find((one) => one.kind === kind)
    if (!entry) throw missing(m`Diese Anmeldung`)
    return entry
  }
  const sweep = <T extends { until: number }>(map: Map<string, T>) => {
    const now = Date.now()
    for (const [key, { until }] of map) if (until < now) map.delete(key)
    for (const key of map.keys()) {
      if (map.size < MOST_OPEN) break
      map.delete(key)
    }
  }

  const ask = <T>(url: string, token: string) =>
    web.json<T>(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } })

  const claimsOf = (token: string | undefined, issuer: string, nonce: string, client: string): Person => {
    const claims = JSON.parse(Buffer.from(token?.split('.')[1] ?? '', 'base64url').toString('utf8') || '{}') as {
      iss?: string
      aud?: string | string[]
      exp?: number
      nonce?: string
      sub?: string
      preferred_username?: string
      name?: string
      email?: string
    }
    const fits =
      (claims.iss === issuer || `https://${claims.iss}` === issuer) &&
      [claims.aud].flat().includes(client) &&
      (claims.exp ?? 0) * 1000 > Date.now() &&
      claims.nonce === nonce
    if (!fits || !claims.sub) throw refused()
    return { subject: claims.sub, name: claims.preferred_username ?? claims.name ?? claims.email ?? claims.sub }
  }

  const wayTo = async (entry: StoredEntry): Promise<Way> => {
    if (entry.kind === 'discord')
      return {
        authorize: 'https://discord.com/oauth2/authorize',
        token: 'https://discord.com/api/oauth2/token',
        scope: 'identify',
        basic: false,
        issuer: null,
        who: async ({ access_token: token }) => {
          const {
            id,
            username,
            global_name: shown,
          } = await ask<{ id?: string; username?: string; global_name?: string | null }>('https://discord.com/api/users/@me', token ?? '')
          if (!id) throw refused()
          return { subject: id, name: shown ?? username ?? id }
        },
      }
    if (entry.kind === 'github')
      return {
        authorize: 'https://github.com/login/oauth/authorize',
        token: 'https://github.com/login/oauth/access_token',
        scope: '',
        basic: false,
        issuer: null,
        who: async ({ access_token: token }) => {
          const { id, login } = await ask<{ id?: number; login?: string }>('https://api.github.com/user', token ?? '')
          if (!id) throw refused()
          return { subject: String(id), name: login ?? String(id) }
        },
      }
    const issuer = entry.kind === 'google' ? GOOGLE : entry.issuer.replace(/\/$/, '')
    const found = await web.cached<Discovery>(`${issuer}/.well-known/openid-configuration`, 60)
    if (found.issuer.replace(/\/$/, '') !== issuer) throw new Refusal(502, m`Unter dieser Adresse antwortet ein anderer Aussteller`)
    const ways = found.token_endpoint_auth_methods_supported ?? ['client_secret_basic']
    return {
      authorize: found.authorization_endpoint,
      token: found.token_endpoint,
      scope: 'openid profile',
      basic: ways.includes('client_secret_basic'),
      issuer: found.issuer,
      who: ({ id_token: token }, nonce, client) => Promise.resolve(claimsOf(token, found.issuer, nonce, client)),
    }
  }

  const trade = async (entry: StoredEntry, way: Way, code: string, trip: Trip): Promise<Tokens> => {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: trip.back,
      code_verifier: trip.verifier,
      ...(way.basic ? {} : { client_id: entry.client, client_secret: entry.secret }),
    })
    const basic = Buffer.from(`${encodeURIComponent(entry.client)}:${encodeURIComponent(entry.secret)}`).toString('base64')
    const tokens = await web.json<Tokens>(way.token, {
      method: 'POST',
      body: body.toString(),
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
        ...(way.basic ? { authorization: `Basic ${basic}` } : {}),
      },
    })
    if (tokens.error) throw refused()
    return tokens
  }

  const bondOf = (kind: EntryKind, subject: string) =>
    db.get<{ user_id: string }>('SELECT user_id FROM bonds WHERE entry = ? AND subject = ?', kind, subject)
  const bind = (kind: EntryKind, person: Person, user: string) =>
    db.run(
      'INSERT INTO bonds (entry, subject, user_id, name, created_at) VALUES (?, ?, ?, ?, ?)',
      kind,
      person.subject,
      user,
      person.name.slice(0, 80),
      Date.now(),
    )

  return {
    entries: (): EntrySettings[] => read().map(({ secret: _secret, ...entry }) => entry),
    open: (): Entry[] => read().map(({ kind, title }) => ({ kind, title })),
    save(wish: EntrySettings & { secret: string }) {
      const list = read()
      const before = list.find(({ kind }) => kind === wish.kind)
      const secret = wish.secret || (before?.client === wish.client ? before.secret : '')
      if (!secret) throw new Refusal(400, m`Das Secret fehlt`, { secret: m`Trag das Secret ein` })
      const next = { ...wish, secret }
      db.writeSetting('entries', before ? list.map((one) => (one.kind === wish.kind ? next : one)) : [...list, next])
    },
    takesOver(wish: EntrySettings) {
      const before = read().find(({ kind }) => kind === wish.kind)
      return (
        wish.kind === 'oidc' &&
        before !== undefined &&
        before.issuer.replace(/\/$/, '') !== wish.issuer.replace(/\/$/, '') &&
        db.get('SELECT user_id FROM bonds WHERE entry = ?', wish.kind) !== undefined
      )
    },
    async test(wish: StoredEntry): Promise<Text | null> {
      await wayTo(wish)
      return null
    },
    remove(kind: string) {
      const { title } = entryOf(kind)
      db.writeSetting(
        'entries',
        read().filter((one) => one.kind !== kind),
      )
      db.run('DELETE FROM bonds WHERE entry = ?', kind)
      return title
    },

    async leave(kind: string, back: string, user: string | null) {
      const entry = entryOf(kind)
      const way = await wayTo(entry)
      sweep(trips)
      const id = fresh()
      const trip: Trip = { entry: entry.kind, state: fresh(), verifier: fresh(), nonce: fresh(), back, user, until: Date.now() + PATIENCE }
      trips.set(id, trip)
      const to = new URL(way.authorize)
      if (!/^https?:$/.test(to.protocol)) throw refused()
      const asked = {
        response_type: 'code',
        client_id: entry.client,
        redirect_uri: back,
        state: trip.state,
        code_challenge: createHash('sha256').update(trip.verifier).digest('base64url'),
        code_challenge_method: 'S256',
        ...(way.scope ? { scope: way.scope } : {}),
        ...(way.issuer ? { nonce: trip.nonce } : {}),
      }
      for (const [name, value] of Object.entries(asked)) to.searchParams.set(name, value)
      return { id, to: to.href }
    },

    async arrive(kind: string, id: string, state: string, code: string, ip: string, agent: string): Promise<Arrival> {
      const trip = trips.get(id)
      trips.delete(id)
      if (!trip || trip.entry !== kind || trip.state !== state || trip.until < Date.now())
        throw new Refusal(401, m`Das hat zu lange gedauert. Versuch es noch einmal.`)
      if (!code) throw new Refusal(401, m`Die Anmeldung wurde abgebrochen`)
      const entry = entryOf(kind)
      const way = await wayTo(entry)
      const person = await way.who(await trade(entry, way, code, trip), trip.nonce, entry.client)
      const bond = bondOf(entry.kind, person.subject)
      if (trip.user) {
        if (bond && bond.user_id !== trip.user) throw new Refusal(409, m`${entry.title} ist schon mit einem anderen Konto verbunden`)
        if (!bond) bind(entry.kind, person, trip.user)
        return { kind: 'bound' }
      }
      if (bond) {
        db.run('UPDATE bonds SET used_at = ? WHERE entry = ? AND subject = ?', Date.now(), entry.kind, person.subject)
        if (!auth.me(bond.user_id)?.twoFactor) return { kind: 'in', secret: auth.enter(bond.user_id, ip, agent, false) }
        sweep(tickets)
        const ticket = fresh()
        tickets.set(ticket, { user: bond.user_id, until: Date.now() + PATIENCE })
        return { kind: 'code', ticket }
      }
      if (!entry.join) throw new Refusal(403, m`Mit diesem Konto ist hier niemand verbunden. Melde dich an und verbinde es unter Konto.`)
      const user = await auth.join(person.name, { role: entry.role, quota: entry.quota })
      bind(entry.kind, person, user)
      return { kind: 'in', secret: auth.enter(user, ip, agent, false) }
    },
    finish(ticket: string, code: string, ip: string, agent: string) {
      const known = tickets.get(ticket)
      if (!known || known.until < Date.now()) throw new Refusal(401, m`Das hat zu lange gedauert. Versuch es noch einmal.`)
      if (!code) throw new Refusal(401, m`Gib den Code aus deiner App ein`, { code: '' })
      if (!auth.confirm(known.user, code, ip))
        throw new Refusal(401, m`Der Code stimmt nicht`, { code: m`Der Code stimmt nicht oder ist abgelaufen` })
      tickets.delete(ticket)
      return auth.enter(known.user, ip, agent, false)
    },

    bonds: (user: string): Bond[] =>
      db
        .all<{ entry: EntryKind; name: string; created_at: number; used_at: number | null }>('SELECT * FROM bonds WHERE user_id = ?', user)
        .map(({ entry, name, created_at: createdAt, used_at: usedAt }) => ({ entry, name, createdAt, usedAt })),
    unbind(user: string, kind: string) {
      const last = db.get<{ n: number }>('SELECT count(*) AS n FROM bonds WHERE user_id = ?', user)!.n === 1
      const passkey = db.get('SELECT id FROM passkeys WHERE user_id = ?', user)
      if (last && !passkey && !auth.me(user)?.password)
        throw new Refusal(409, m`Leg zuerst ein Passwort oder einen Passkey an. Sonst kommst du nicht mehr hinein.`)
      return db.run('DELETE FROM bonds WHERE user_id = ? AND entry = ?', user, kind) > 0
    },
  }
}
