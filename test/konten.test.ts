import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Session, User } from '../shared/types.ts'
import { codeAt } from '../server/totp.ts'
import { openBench, PASSWORD, type Bench } from './werkzeug.ts'

let bench: Bench
let survival = ''
let creative = ''
before(async () => {
  bench = await openBench()
  survival = await bench.make()
  creative = await bench.make({ name: 'Kreativ' })
})
after(() => bench.close())

const refused = (status: number, message?: RegExp) => (error: Error & { status?: number }) => {
  assert.equal(error.status, status)
  if (message) assert.match(error.message, message)
  return true
}

test('ohne Anmeldung verrät die Schnittstelle nichts', async () => {
  const guest = bench.visitor()
  const { brand: _brand, ...rest } = await guest.get<Session>('session')
  assert.deepEqual(rest, { setUp: true, me: null, language: 'de', notices: [], entries: [], said: null })
  for (const path of [
    'servers',
    'overview',
    'host',
    `servers/${survival}`,
    'users',
    'roles',
    'admin',
    'brand',
    'board',
    'main',
    'settings',
    'live',
  ])
    await assert.rejects(guest.get(path), refused(401))
})

test('einrichten lässt sich Headland nur einmal und nur mit dem Code', async () => {
  await assert.rejects(bench.visitor().post('setup', { code: 'geraten', name: 'Lea', password: PASSWORD }), refused(409))
})

test('nach fünf falschen Passwörtern ist kurz Pause', async () => {
  await bench.emi.post('users', { name: 'Pause', password: PASSWORD, admin: false, servers: [] })
  const guest = bench.visitor()
  for (let round = 0; round < 5; round++)
    await assert.rejects(guest.post('session', { name: 'Pause', password: 'falsch-falsch' }), refused(401))
  await assert.rejects(guest.post('session', { name: 'Pause', password: PASSWORD }), refused(429, /Zu viele Versuche/))
})

test('jede Person sieht und darf nur, was ihr zusteht', async () => {
  await bench.emi.post('users', { name: 'Mia', password: PASSWORD, admin: false, servers: [{ id: survival, level: 'moderate' }] })
  const mia = bench.visitor()
  await mia.post('session', { name: 'Mia', password: PASSWORD })
  assert.deepEqual(
    (await mia.get<{ id: string }[]>('servers')).map(({ id }) => id),
    [survival],
  )
  await assert.rejects(mia.get(`servers/${creative}`), refused(404))
  await assert.rejects(mia.get(`servers/${survival}/files`), refused(403))
  await assert.rejects(mia.post(`servers/${survival}/command`, { text: 'op Mia' }), refused(403))
  await assert.rejects(mia.post(`servers/${survival}/players`, { action: 'op', name: 'Mia' }), refused(403))
  await assert.rejects(mia.post('servers', {}), refused(403))
  for (const path of ['audit', 'settings', 'users']) await assert.rejects(mia.get(path), refused(403))
  await assert.rejects(mia.call('PUT', 'settings', { address: 'fremd.example' }), refused(403))
  await mia.post(`servers/${survival}/players`, { action: 'allow', name: 'Lea' })
})

test('entzogene Rechte gelten sofort, gelöschte Konten auch', async () => {
  const mia = bench.visitor()
  await mia.post('session', { name: 'Mia', password: PASSWORD })
  const id = (await bench.emi.get<User[]>('users')).find(({ name }) => name === 'Mia')!.id
  await bench.emi.call('PUT', `users/${id}`, { admin: false, servers: [] })
  assert.deepEqual(await mia.get('servers'), [])
  await bench.emi.call('DELETE', `users/${id}`)
  await assert.rejects(mia.get('servers'), refused(401))
})

test('der letzte Administrator bleibt, und niemand löscht sich selbst', async () => {
  const [emi] = await bench.emi.get<User[]>('users')
  await assert.rejects(bench.emi.call('DELETE', `users/${emi!.id}`), refused(409))
  await assert.rejects(bench.emi.call('PUT', `users/${emi!.id}`, { admin: false, servers: [] }), refused(409))
})

test('ein API-Schlüssel kann höchstens so viel, wie er soll', async () => {
  const { secret } = await bench.emi.post<{ secret: string }>('account/keys', {
    name: 'Anzeige',
    level: 'view',
    server: survival,
    days: 30,
  })
  const program = bench.visitor({ authorization: `Bearer ${secret}` })
  assert.deepEqual(
    (await program.get<{ id: string }[]>('servers')).map(({ id }) => id),
    [survival],
  )
  await assert.rejects(program.post(`servers/${survival}/power`, { action: 'start' }), refused(403))
  await assert.rejects(program.get('account/keys'), refused(403))
  await assert.rejects(program.get('users'), refused(403))
  await assert.rejects(bench.visitor({ authorization: 'Bearer hl_erfunden' }).get('servers'), refused(401))
})

test('mit zweitem Faktor reicht das Passwort nicht mehr', async () => {
  await bench.emi.post('users', { name: 'Lea', password: PASSWORD, admin: false, servers: [] })
  const lea = bench.visitor()
  await lea.post('session', { name: 'Lea', password: PASSWORD })
  const { secret } = await lea.get<{ secret: string }>('account/second')
  await assert.rejects(lea.post('account/second', { secret, code: '000000' }), refused(400))
  const step = Math.floor(Date.now() / 30_000)
  const { codes } = await lea.post<{ codes: string[] }>('account/second', { secret, code: codeAt(secret, step) })
  assert.equal(codes.length, 8)
  const phone = bench.visitor()
  await assert.rejects(phone.post('session', { name: 'Lea', password: PASSWORD }), refused(401, /Code aus deiner App/))
  await phone.post('session', { name: 'Lea', password: PASSWORD, code: codeAt(secret, Math.floor(Date.now() / 30_000)) })
  await assert.rejects(
    bench.visitor().post('session', { name: 'Lea', password: PASSWORD, code: codeAt(secret, Math.floor(Date.now() / 30_000)) }),
    refused(401),
  )
  await bench.visitor().post('session', { name: 'Lea', password: PASSWORD, code: codes[0] })
  await assert.rejects(bench.visitor().post('session', { name: 'Lea', password: PASSWORD, code: codes[0] }), refused(401))
})

test('ein neues Passwort meldet alle anderen Geräte ab', async () => {
  await bench.emi.post('users', { name: 'Emily', password: PASSWORD, admin: false, servers: [] })
  const [here, there] = [bench.visitor(), bench.visitor()]
  for (const device of [here, there]) await device.post('session', { name: 'Emily', password: PASSWORD })
  await assert.rejects(here.call('PUT', 'account/password', { before: 'falsch', next: 'ganz-neu-und-lang' }), refused(400))
  await here.call('PUT', 'account/password', { before: PASSWORD, next: 'ganz-neu-und-lang' })
  await here.get('servers')
  await assert.rejects(there.get('servers'), refused(401))
})

test('Anfragen von fremden Seiten bleiben draußen', async () => {
  const strangers: Record<string, string>[] = [
    { 'sec-fetch-site': 'cross-site' },
    { origin: 'https://fremd.example', host: 'mc.example.com' },
  ]
  for (const headers of strangers)
    await assert.rejects(bench.visitor(headers).post('session', { name: 'Emi', password: PASSWORD }), refused(403, /fremden Seite/))
})

test('falsche Eingaben nennen das Feld und den Grund', async () => {
  await assert.rejects(
    bench.emi.post('users', { name: '', password: 'kurz', admin: false, servers: [] }),
    (error: Error & { fields?: Record<string, string> }) => {
      assert.deepEqual(error.fields, { name: 'Zwei bis 32 Buchstaben, Ziffern, Punkte oder Striche', password: 'Mindestens 10 Zeichen' })
      return true
    },
  )
  assert.equal((await bench.app.request('/api/session', { method: 'POST', body: '{' })).status, 400)
})

test('ohne gebaute Oberfläche sagt der Server, was fehlt', async () => {
  const response = await bench.app.request('/')
  assert.equal(response.status, 503)
  assert.match(await response.text(), /npm run build/)
})
