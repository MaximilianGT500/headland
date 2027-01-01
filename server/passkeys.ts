import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto'
import { m } from '../shared/speech.ts'
import type { Passkey } from '../shared/types.ts'
import { netOf, type Auth } from './auth.ts'
import type { Database } from './db.ts'
import { Refusal } from './errors.ts'

const MINUTES = 5 * 60 * 1000
const PRESENT = 0x01
const VERIFIED = 0x04
const ATTESTED = 0x40
const HEAD = 37
const ALGORITHMS = [-7, -8, -257]
const MOST_ASKED = 5000

interface Row {
  id: string
  user_id: string
  name: string
  key: string
  alg: number
  counter: number
  created_at: number
  used_at: number | null
}

export interface NewPasskey {
  id: string
  client: string
  authenticator: string
  key: string
  alg: number
  name: string
}

export interface PasskeyAnswer {
  id: string
  client: string
  authenticator: string
  signature: string
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest()
const wrong = () => new Refusal(401, m`Der Passkey ließ sich nicht prüfen`)

export type Passkeys = ReturnType<typeof createPasskeys>

export function createPasskeys({ db, auth }: { db: Database; auth: Auth }) {
  const asked = new Map<string, { until: number; user: string | null }>()

  const ask = (user: string | null) => {
    const now = Date.now()
    for (const [challenge, { until }] of asked) if (until < now) asked.delete(challenge)
    for (const old of asked.keys()) {
      if (asked.size < MOST_ASKED) break
      asked.delete(old)
    }
    const challenge = randomBytes(32).toString('base64url')
    asked.set(challenge, { until: now + MINUTES, user })
    return challenge
  }

  const check = (kind: 'webauthn.create' | 'webauthn.get', client: Buffer, authenticator: Buffer, hosts: string[], user: string | null) => {
    const { type, challenge, origin } = JSON.parse(client.toString('utf8')) as { type?: string; challenge?: string; origin?: string }
    const known = asked.get(challenge ?? '')
    asked.delete(challenge ?? '')
    if (!known || known.until < Date.now() || known.user !== user)
      throw new Refusal(401, m`Das hat zu lange gedauert. Versuch es noch einmal.`)
    const place = URL.canParse(origin ?? '') ? new URL(origin!) : null
    if (type !== kind || !place || !hosts.includes(place.host) || authenticator.length < HEAD) throw wrong()
    if (!authenticator.subarray(0, 32).equals(sha256(place.hostname))) throw wrong()
    const flags = authenticator[32]!
    if (!(flags & PRESENT) || !(flags & VERIFIED)) throw wrong()
    return { flags, counter: authenticator.readUInt32BE(33) }
  }

  return {
    invite: (user: { id: string; name: string }) => ({
      challenge: ask(user.id),
      user: { id: Buffer.from(user.id).toString('base64url'), name: user.name },
      algorithms: ALGORITHMS,
      known: db.all<{ id: string }>('SELECT id FROM passkeys WHERE user_id = ?', user.id).map(({ id }) => id),
    }),
    add(user: string, input: NewPasskey, hosts: string[]) {
      const authenticator = Buffer.from(input.authenticator, 'base64url')
      const { flags, counter } = check('webauthn.create', Buffer.from(input.client, 'base64url'), authenticator, hosts, user)
      const length = flags & ATTESTED && authenticator.length > HEAD + 18 ? authenticator.readUInt16BE(HEAD + 16) : 0
      const id = Buffer.from(input.id, 'base64url')
      if (length === 0 || !authenticator.subarray(HEAD + 18, HEAD + 18 + length).equals(id) || !ALGORITHMS.includes(input.alg))
        throw wrong()
      const key = Buffer.from(input.key, 'base64url')
      createPublicKey({ key, format: 'der', type: 'spki' })
      if (db.get('SELECT id FROM passkeys WHERE id = ?', input.id)) throw new Refusal(409, m`Diesen Passkey gibt es schon`)
      db.run(
        'INSERT INTO passkeys (id, user_id, name, key, alg, counter, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        input.id,
        user,
        input.name,
        key.toString('base64'),
        input.alg,
        counter,
        Date.now(),
      )
    },
    challenge: () => ({ challenge: ask(null) }),
    enter(input: PasskeyAnswer, hosts: string[], ip: string, agent: string) {
      const place = `passkey:${netOf(ip)}`
      auth.guard(place)
      const row = db.get<Row>('SELECT * FROM passkeys WHERE id = ?', input.id)
      if (!row) {
        auth.fail(place)
        throw new Refusal(401, m`Diesen Passkey kennt Headland nicht`)
      }
      const [client, authenticator] = [Buffer.from(input.client, 'base64url'), Buffer.from(input.authenticator, 'base64url')]
      const { counter } = check('webauthn.get', client, authenticator, hosts, null)
      const right = verify(
        row.alg === -8 ? null : 'sha256',
        Buffer.concat([authenticator, sha256(client)]),
        createPublicKey({ key: Buffer.from(row.key, 'base64'), format: 'der', type: 'spki' }),
        Buffer.from(input.signature, 'base64url'),
      )
      if (!right || (counter > 0 && counter <= row.counter)) {
        auth.fail(place)
        throw wrong()
      }
      db.run('UPDATE passkeys SET counter = ?, used_at = ? WHERE id = ?', counter, Date.now(), row.id)
      return auth.enter(row.user_id, ip, agent, true)
    },
    list: (user: string): Passkey[] =>
      db
        .all<Row>('SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at DESC', user)
        .map(({ id, name, created_at: createdAt, used_at: usedAt }) => ({ id, name, createdAt, usedAt })),
    remove(user: string, id: string) {
      const last = !db.get('SELECT id FROM passkeys WHERE user_id = ? AND id <> ?', user, id)
      const bond = db.get('SELECT entry FROM bonds WHERE user_id = ?', user)
      if (last && !bond && !auth.me(user)?.password)
        throw new Refusal(409, m`Leg zuerst ein Passwort oder einen Passkey an. Sonst kommst du nicht mehr hinein.`)
      return db.run('DELETE FROM passkeys WHERE user_id = ? AND id = ?', user, id) > 0
    },
  }
}
