import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Bond, Passkey, Session, User } from '../shared/types.ts'
import { codeAt } from '../server/totp.ts'
import { openBench, PASSWORD, type Bench } from './werkzeug.ts'

const HOST = 'panel.example.com'
const PRESENT_AND_VERIFIED = 0x05
const ATTESTED = 0x40

let bench: Bench
before(async () => {
  bench = await openBench()
})
after(() => bench.close())

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest()
const refused = (status: number, message?: RegExp) => (error: Error & { status?: number }) => {
  assert.equal(error.status, status, error.message)
  if (message) assert.match(error.message, message)
  return true
}

interface Device {
  id: Buffer
  publicKey: KeyObject
  privateKey: KeyObject
  count: number
}
const device = (): Device => ({ id: randomBytes(20), count: 0, ...generateKeyPairSync('ec', { namedCurve: 'P-256' }) })
const clientData = (type: string, challenge: string, origin = `https://${HOST}`) => Buffer.from(JSON.stringify({ type, challenge, origin }))
const head = (flags: number, count: number, name = HOST) => {
  const tail = Buffer.alloc(5)
  tail[0] = flags
  tail.writeUInt32BE(count, 1)
  return Buffer.concat([sha256(name), tail])
}
const createWith = ({ id, publicKey }: Device, challenge: string) => ({
  id: id.toString('base64url'),
  client: clientData('webauthn.create', challenge).toString('base64url'),
  authenticator: Buffer.concat([
    head(PRESENT_AND_VERIFIED | ATTESTED, 0),
    Buffer.alloc(16),
    Buffer.from([0, id.length]),
    id,
    randomBytes(77),
  ]).toString('base64url'),
  key: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
  alg: -7,
  name: 'Laptop',
})
const answerWith = (own: Device, challenge: string, { origin, flags = PRESENT_AND_VERIFIED }: { origin?: string; flags?: number } = {}) => {
  const client = clientData('webauthn.get', challenge, origin)
  const authenticator = head(flags, ++own.count)
  return {
    id: own.id.toString('base64url'),
    client: client.toString('base64url'),
    authenticator: authenticator.toString('base64url'),
    signature: sign('sha256', Buffer.concat([authenticator, sha256(client)]), own.privateKey).toString('base64url'),
  }
}
const guest = () => bench.visitor({ host: HOST })
const challengeFor = async (visitor: ReturnType<typeof guest>) =>
  (await visitor.post<{ challenge: string }>('session/passkey/ask')).challenge

test('ein Passkey meldet an und zählt als zweiter Faktor', async () => {
  await bench.emi.post('users', { name: 'Lea', password: PASSWORD, admin: false, servers: [] })
  const lea = guest()
  await lea.post('session', { name: 'Lea', password: PASSWORD })
  const own = device()
  const { challenge, known } = await lea.post<{ challenge: string; known: string[] }>('account/passkeys/ask')
  assert.deepEqual(known, [])
  await lea.post('account/passkeys', createWith(own, challenge))
  await assert.rejects(lea.post('account/passkeys', createWith(own, challenge)), refused(401, /zu lange/))
  assert.equal((await lea.get<Passkey[]>('account/passkeys'))[0]!.name, 'Laptop')

  const phone = guest()
  await phone.post('session/passkey', answerWith(own, await challengeFor(phone)))
  assert.equal((await phone.get<Session>('session')).me?.name, 'Lea')

  bench.panel.db.writeSetting('second', 'all')
  assert.equal((await phone.get<Session>('session')).me?.owes, false)
  assert.equal((await lea.get<Session>('session')).me?.owes, true)
  bench.panel.db.writeSetting('second', 'none')
})

test('ein Passkey gilt nur mit der richtigen Adresse, Prüfung und Unterschrift', async () => {
  const own = device()
  const mia = guest()
  await bench.emi.post('users', { name: 'Mia', password: PASSWORD, admin: false, servers: [] })
  await mia.post('session', { name: 'Mia', password: PASSWORD })
  const { challenge } = await mia.post<{ challenge: string }>('account/passkeys/ask')
  await mia.post('account/passkeys', createWith(own, challenge))
  const visitor = guest()
  const attempt = async (change: (answer: ReturnType<typeof answerWith>) => object, options = {}) =>
    visitor.post('session/passkey', change(answerWith(own, await challengeFor(visitor), options)))
  await assert.rejects(
    attempt((answer) => answer, { origin: 'https://boese.example' }),
    refused(401),
  )
  await assert.rejects(
    attempt((answer) => answer, { flags: 0x01 }),
    refused(401),
  )
  await assert.rejects(
    attempt((answer) => ({ ...answer, signature: randomBytes(70).toString('base64url') })),
    refused(401),
  )
  await assert.rejects(visitor.post('session/passkey', answerWith(own, randomBytes(32).toString('base64url'))), refused(401, /zu lange/))
  await assert.rejects(visitor.post('session/passkey', answerWith(device(), await challengeFor(visitor))), refused(401, /kennt/))
  const before = answerWith(own, await challengeFor(visitor))
  own.count = 0
  await visitor.post('session/passkey', before)
  await assert.rejects(
    attempt((answer) => answer),
    refused(401),
  )
})

const ISSUER = 'https://auth.example.com'
const tokenFor = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`

function pretend(person: { sub: string; name: string }, wrong: object = {}) {
  const before = globalThis.fetch
  let nonce = ''
  const seen: Record<string, string>[] = []
  const reply = (data: object) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } })
  globalThis.fetch = (input, init) => {
    const url = String(input)
    if (url === `${ISSUER}/.well-known/openid-configuration`)
      return Promise.resolve(reply({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/los`, token_endpoint: `${ISSUER}/token` }))
    if (url === `${ISSUER}/token`) {
      seen.push(Object.fromEntries(new URLSearchParams(init!.body as string)))
      const claims = { iss: ISSUER, aud: 'headland', exp: Date.now() / 1000 + 60, nonce, sub: person.sub, preferred_username: person.name }
      return Promise.resolve(reply({ id_token: tokenFor({ ...claims, ...wrong }) }))
    }
    if (url === 'https://discord.com/api/oauth2/token') return Promise.resolve(reply({ access_token: 'schluessel' }))
    if (url === 'https://discord.com/api/users/@me')
      return Promise.resolve(reply({ id: person.sub, username: 'x', global_name: person.name }))
    return before(input, init)
  }
  return {
    seen,
    take: (to: string) => (nonce = new URL(to).searchParams.get('nonce') ?? ''),
    close: () => void (globalThis.fetch = before),
  }
}

class Browser {
  jar = new Map<string, string>()
  async go(method: string, path: string, body?: object) {
    const response = await bench.app.request(path, {
      method,
      headers: {
        host: HOST,
        'x-forwarded-proto': 'https',
        cookie: [...this.jar].map(([name, value]) => `${name}=${value}`).join('; '),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    for (const line of response.headers.getSetCookie()) {
      const [pair = ''] = line.split(';')
      const at = pair.indexOf('=')
      if (/max-age=0/i.test(line)) this.jar.delete(pair.slice(0, at))
      else this.jar.set(pair.slice(0, at), pair.slice(at + 1))
    }
    return response
  }
  session = async () => (await (await this.go('GET', '/api/session')).json()) as Session
  async through(kind: string, service: ReturnType<typeof pretend>, start = `/api/session/with/${kind}`) {
    const { to } = (await (await this.go('POST', start)).json()) as { to: string }
    service.take(to)
    const { searchParams } = new URL(to)
    return this.go('GET', `/api/session/back/${kind}?code=abc&state=${searchParams.get('state')}`)
  }
}

const entry = {
  kind: 'oidc',
  title: 'Authentik',
  issuer: ISSUER,
  client: 'headland',
  secret: 'geheim',
  join: false,
  role: null,
  quota: null,
}

test('ein anderer Dienst öffnet nur verbundene Konten, neue nur auf Wunsch', async () => {
  const service = pretend({ sub: '77', name: 'Emily R.' })
  try {
    await bench.emi.call('PUT', 'settings/entries', entry)
    const { entries } = await bench.emi.get<{ entries: object[] }>('settings/entries')
    assert.ok(!JSON.stringify(entries).includes('geheim'))
    const emily = new Browser()
    assert.equal((await emily.through('oidc', service)).headers.get('location'), '/')
    const { me, said, entries: shown } = await emily.session()
    assert.equal(me, null)
    assert.match(JSON.stringify(said), /niemand verbunden/)
    assert.deepEqual(shown, [{ kind: 'oidc', title: 'Authentik' }])
    assert.equal(service.seen[0]!.redirect_uri, `https://${HOST}/api/session/back/oidc`)
    assert.ok(service.seen[0]!.code_verifier!.length > 40)

    await bench.emi.call('PUT', 'settings/entries', { ...entry, secret: '', join: true, quota: { servers: 2, memory: 8192 } })
    await emily.through('oidc', service)
    const fresh = (await emily.session()).me!
    assert.equal(fresh.name, 'EmilyR.')
    assert.deepEqual(fresh.quota, { servers: 2, memory: 8192 })
    assert.equal(fresh.password, false)
    await assert.rejects(bench.visitor().post('session', { name: 'EmilyR.', password: 'irgendwas-langes' }), refused(401))
    assert.equal((await emily.go('DELETE', '/api/account/bonds/oidc')).status, 409)
    assert.equal((await emily.go('PUT', '/api/account/password', { before: '', next: PASSWORD })).status, 200)
    assert.equal((await emily.go('DELETE', '/api/account/bonds/oidc')).status, 200)
  } finally {
    service.close()
  }
})

test('fremde Antworten, alte Wege und falsche Tokens kommen nicht durch', async () => {
  const service = pretend({ sub: '78', name: 'Lea' }, { aud: 'jemand-anderes' })
  try {
    const browser = new Browser()
    await browser.through('oidc', service)
    assert.equal((await browser.session()).me, null)
    const { to } = (await (await browser.go('POST', '/api/session/with/oidc')).json()) as { to: string }
    assert.ok(to.startsWith(`${ISSUER}/los?response_type=code`))
    await browser.go('GET', '/api/session/back/oidc?code=abc&state=falsch')
    assert.match(JSON.stringify((await browser.session()).said), /zu lange/)
  } finally {
    service.close()
  }
})

test('ein verbundenes Konto mit zweitem Faktor braucht auch hier den Code', async () => {
  const service = pretend({ sub: '4711', name: 'Mia' })
  try {
    await bench.emi.call('PUT', 'settings/entries', { ...entry, kind: 'discord', title: 'Discord', issuer: '' })
    const mia = new Browser()
    await mia.go('POST', '/api/session', { name: 'Mia', password: PASSWORD })
    assert.equal((await mia.through('discord', service, '/api/account/bonds/discord')).headers.get('location'), '/konto')
    assert.equal(((await (await mia.go('GET', '/api/account/bonds')).json()) as Bond[])[0]!.name, 'Mia')
    const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
    const { id } = (await bench.emi.get<User[]>('users')).find(({ name }) => name === 'Mia')!
    bench.panel.db.run('UPDATE users SET totp = ? WHERE id = ?', secret, id)
    const phone = new Browser()
    const ticket = /ticket=(.+)$/.exec((await phone.through('discord', service)).headers.get('location')!)![1]!
    assert.equal((await phone.session()).me, null)
    assert.equal((await phone.go('POST', '/api/session/ticket', { ticket, code: '000000' })).status, 401)
    assert.equal(
      (await phone.go('POST', '/api/session/ticket', { ticket, code: codeAt(secret, Math.floor(Date.now() / 30_000)) })).status,
      200,
    )
    assert.equal((await phone.session()).me?.name, 'Mia')
    await bench.emi.call('DELETE', 'settings/entries/discord')
    assert.deepEqual(
      (await phone.session()).entries.map(({ kind }) => kind),
      ['oidc'],
    )
  } finally {
    service.close()
  }
})
