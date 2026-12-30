import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto'
import { isQuiet, placeOfNews, type QuietTime, URGENT } from '../shared/news.ts'
import { m } from '../shared/speech.ts'
import type { NotifyEvent, PushDevice } from '../shared/types.ts'
import type { Auth, Who } from './auth.ts'
import type { Database } from './db.ts'
import { missing, Refusal } from './errors.ts'
import { inOwn } from './speech.ts'

const DAY = 24 * 3600
const LASTS = 12 * 3600
const RECORD = 4096
const MOST = 20
const LONGEST = 3000
const GONE = new Set([404, 410])

export interface Subscription {
  endpoint: string
  keys: { p256dh: string; auth: string }
}
interface StoredDevice extends Subscription {
  agent: string
  events: NotifyEvent[]
  servers: string[]
  quiet?: QuietTime | null
  zone?: string
}
interface Vapid {
  publicKey: string
  privateKey: string
}
export interface Told {
  event: NotifyEvent
  server: { id: string; name: string } | null
  title: string
  text: string
  player?: string | null
  face?: string | null
  ref?: string | null
  user?: string | null
}

function hourIn(zone: string | undefined): number {
  try {
    return Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: zone }).format(Date.now()))
  } catch {
    return new Date().getHours()
  }
}

const hkdf = (salt: Buffer, secret: Buffer, info: Buffer, length: number) => Buffer.from(hkdfSync('sha256', secret, salt, info, length))
const info = (name: string) => Buffer.from(`Content-Encoding: ${name}\0`)

export function seal(
  text: Buffer,
  { p256dh, auth }: Subscription['keys'],
  own = (() => {
    const pair = createECDH('prime256v1')
    pair.generateKeys()
    return pair.getPrivateKey()
  })(),
  salt = randomBytes(16),
): Buffer {
  const pair = createECDH('prime256v1')
  pair.setPrivateKey(own)
  const theirs = Buffer.from(p256dh, 'base64url')
  const ours = pair.getPublicKey()
  const secret = hkdf(
    Buffer.from(auth, 'base64url'),
    pair.computeSecret(theirs),
    Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]),
    32,
  )
  const cipher = createCipheriv('aes-128-gcm', hkdf(salt, secret, info('aes128gcm'), 16), hkdf(salt, secret, info('nonce'), 12))
  const head = Buffer.alloc(21)
  salt.copy(head)
  head.writeUInt32BE(RECORD, 16)
  head[20] = ours.length
  return Buffer.concat([head, ours, cipher.update(Buffer.concat([text, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()])
}

export function passFor(endpoint: string, contact: string, { publicKey, privateKey }: Vapid, now = Date.now()): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + LASTS, sub: contact })}`
  const point = Buffer.from(publicKey, 'base64url')
  const key = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
      d: privateKey,
    },
  })
  return `vapid t=${body}.${sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}, k=${publicKey}`
}

export function newVapid(): Vapid {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const { x, y, d } = privateKey.export({ format: 'jwk' }) as { x: string; y: string; d: string }
  return {
    publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url'),
    privateKey: d,
  }
}

const HOMES = /(?:^|\.)(?:fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/

export function checkEndpoint(endpoint: string, own: string[] = []) {
  const address = URL.canParse(endpoint) ? new URL(endpoint) : null
  if (!address || address.protocol !== 'https:' || address.port !== '' || !(HOMES.test(address.hostname) || own.includes(address.hostname)))
    throw new Refusal(400, m`Den Dienst dieses Browsers kennt Headland nicht`)
}

export type Pushes = ReturnType<typeof createPushes>

export function createPushes({
  allows,
  watches,
  auth,
  contact,
  db,
  icon,
}: {
  allows: (who: Who, told: Told) => boolean
  watches: (user: string, event: NotifyEvent, face: string | null) => boolean
  auth: Auth
  contact: string
  db: Database
  icon: () => string
}) {
  const vapid = (): Vapid => {
    const known = db.readSetting<Vapid>('vapid')
    if (known) return known
    const made = newVapid()
    db.writeSetting('vapid', made)
    return made
  }
  const rows = () => db.all<{ endpoint: string; user_id: string; record: string }>('SELECT endpoint, user_id, record FROM pushes')
  const idOf = (endpoint: string) => endpoint.slice(-24)
  const find = (user: string, id: string) => {
    const row = rows().find(({ endpoint, user_id }) => user_id === user && idOf(endpoint) === id)
    if (!row) throw missing(m`Dieses Gerät`)
    return { row, device: JSON.parse(row.record) as StoredDevice }
  }
  const send = async ({ endpoint, keys }: Subscription, message: object, urgent: boolean): Promise<number> => {
    const text = Buffer.from(JSON.stringify(message))
    const response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: passFor(endpoint, contact, vapid()),
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: String(DAY),
        urgency: urgent ? 'high' : 'normal',
      },
      body: new Uint8Array(seal(text, keys)),
      signal: AbortSignal.timeout(10_000),
    })
    await response.body?.cancel().catch(() => undefined)
    if (GONE.has(response.status)) db.run('DELETE FROM pushes WHERE endpoint = ?', endpoint)
    return response.status
  }
  const messageOf = ({ event, title, text, server }: Told) => ({
    title: (server && !title.includes(server.name) ? `${server.name}: ${title}` : title).slice(0, 200),
    text: text.slice(0, LONGEST / 3),
    to: placeOfNews(event, server?.id ?? null),
    tag: `${server?.id ?? 'headland'}-${event}`,
    icon: icon(),
  })

  return {
    key: () => vapid().publicKey,
    list: (user: string): PushDevice[] =>
      rows()
        .filter(({ user_id }) => user_id === user)
        .map(({ endpoint, record }) => {
          const { agent, events, servers, quiet = null } = JSON.parse(record) as StoredDevice
          return { id: idOf(endpoint), agent, events, servers, quiet }
        }),
    add(user: string, device: StoredDevice) {
      checkEndpoint(device.endpoint)
      if (Buffer.from(device.keys.p256dh, 'base64url').length !== 65 || Buffer.from(device.keys.auth, 'base64url').length !== 16)
        throw new Refusal(400, m`Die Angaben des Browsers passen nicht`)
      if (rows().filter(({ user_id }) => user_id === user).length >= MOST) throw new Refusal(409, m`Mehr als ${MOST} Geräte gehen nicht`)
      db.run(
        'INSERT INTO pushes (endpoint, user_id, record, at) VALUES (?, ?, ?, ?) ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, record = excluded.record',
        device.endpoint,
        user,
        JSON.stringify(device),
        Date.now(),
      )
      return idOf(device.endpoint)
    },
    change(user: string, id: string, wish: Pick<StoredDevice, 'events' | 'servers' | 'quiet' | 'zone'>) {
      const { row, device } = find(user, id)
      db.run('UPDATE pushes SET record = ? WHERE endpoint = ?', JSON.stringify({ ...device, ...wish }), row.endpoint)
    },
    remove(user: string, id: string) {
      db.run('DELETE FROM pushes WHERE endpoint = ?', find(user, id).row.endpoint)
    },
    async test(user: string, id: string) {
      const { device } = find(user, id)
      const status = await send(
        device,
        {
          title: inOwn(m`Headland ist verbunden`),
          text: inOwn(m`So sehen Benachrichtigungen aus.`),
          to: '/konto',
          tag: 'probe',
          icon: icon(),
        },
        true,
      ).catch(() => 0)
      if (status === 0) throw new Refusal(502, m`Der Dienst des Browsers antwortet nicht`)
      if (status >= 400) throw new Refusal(502, m`Der Dienst des Browsers antwortet mit ${status}`)
    },
    async tell(told: Told) {
      const urgent = URGENT.includes(told.event)
      await Promise.allSettled(
        rows().flatMap(({ user_id, record }) => {
          const device = JSON.parse(record) as StoredDevice
          const watched = watches(user_id, told.event, told.face ?? null)
          if (!watched && !device.events.includes(told.event)) return []
          if (!watched && told.server && device.servers.length > 0 && !device.servers.includes(told.server.id)) return []
          if (!urgent && isQuiet(device.quiet ?? null, hourIn(device.zone))) return []
          const who = auth.whoIs(user_id)
          if (!who || !allows(who, told)) return []
          return [send(device, messageOf(told), urgent)]
        }),
      )
    },
  }
}
