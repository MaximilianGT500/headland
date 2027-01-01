import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'
import { PassThrough, Readable } from 'node:stream'
import { after, before, mock, test } from 'node:test'
import { WebSocket } from 'ws'
import { createSpeech } from '../shared/speech.ts'
import type { GateKey } from '../shared/gate.ts'
import type { DiscordInfo, DiscordWish } from '../shared/discord.ts'
import type { Job, Server, ServerDetail, Session, User } from '../shared/types.ts'
import { createAuth, netOf } from '../server/auth.ts'
import { pictureType } from '../server/brand.ts'
import { run } from '../server/cli.ts'
import { colorOf } from '../server/colors.ts'
import { makeFolders, readConfig } from '../server/config.ts'
import { openDatabase } from '../server/db.ts'
import { BOT_TOKEN } from '../server/demo/discord.ts'
import { codeAt } from '../server/totp.ts'
import { createWeb, inParallel } from '../server/web.ts'
import { zipOf } from '../server/demo/services.ts'
import { emptyFolder, openBench, PASSWORD, sleep, until, type Bench } from './werkzeug.ts'

interface Frame {
  ch: string
  d?: unknown[]
  first?: unknown[]
}

let bench: Bench
let survival = ''
let creative = ''
before(async () => {
  bench = await openBench({ TRUST_PROXY: '1' })
  survival = await bench.make()
  creative = await bench.make({ name: 'Kreativ' })
})
after(() => bench.close())

const refused = (status: number, message?: RegExp) => (error: Error & { status?: number }) => {
  assert.equal(error.status, status, error.message)
  if (message) assert.match(error.message, message)
  return true
}
const add = async (name: string, wish: object = {}) =>
  (await bench.emi.post<{ id: string }>('users', { name, password: PASSWORD, admin: false, servers: [], ...wish })).id
const signIn = async (name: string) => {
  const guest = bench.visitor()
  await guest.post('session', { name, password: PASSWORD })
  return guest
}
const roleWith = async (name: string, rights: string[], every: string | null = null) =>
  (await bench.emi.post<{ id: string }>('roles', { name, rights, every })).id
const listen = async (address: string, headers: Record<string, string>) => {
  const socket = new WebSocket(`ws://${address}/api/live`, { headers })
  const frames: Frame[] = []
  socket.on('message', (data) => frames.push(JSON.parse(String(data)) as Frame))
  await once(socket, 'open')
  return { socket, frames, send: (call: object) => socket.send(JSON.stringify(call)) }
}

test('ein Modpack holt mit erfundenen Prüfsummen keine Dateien von Headland', async () => {
  const index = {
    formatVersion: 1,
    game: 'minecraft',
    versionId: '1',
    name: 'Böse',
    files: [
      {
        path: 'config/beute.txt',
        hashes: { sha1: 'a'.repeat(40), sha512: '../headland.db' },
        downloads: ['https://cdn.modrinth.com/data/x/versions/y/z.jar'],
        fileSize: 0,
      },
    ],
    dependencies: { minecraft: '26.4.1', 'fabric-loader': '0.19.3' },
  }
  const { id: upload } = await bench.emi.upload<{ id: string }>(
    'POST',
    'uploads?name=pack.mrpack',
    await zipOf([{ name: 'modrinth.index.json', from: Buffer.from(JSON.stringify(index)) }]),
  )
  const id = await bench.make({ name: 'Beute', software: 'fabric', upload })
  assert.equal(existsSync(join(bench.folderOf(id), 'config/beute.txt')), false)
})

test('ein Download schreibt durch keine Verknüpfung aus dem Ordner eines Servers', async () => {
  const folder = await emptyFolder()
  const before = globalThis.fetch
  globalThis.fetch = () => Promise.resolve(new Response('neu'))
  try {
    const data = (path: string) => join(folder.path, path)
    await mkdir(data('servers/abcd1234/mods'), { recursive: true })
    await mkdir(data('brand'), { recursive: true })
    await writeFile(data('headland.db'), 'geheim')
    const web = createWeb('test', data('cache'), data('temp'))
    const sha1 = 'b5f70ca6cbc05b1d1fd92749ed9ebfa071b1cc80'
    await symlink(data('headland.db'), data('servers/abcd1234/mods/eins.jar.neu'))
    await web.download({ url: 'https://example.com/a', sha1 }, data('servers/abcd1234/mods/eins.jar'))
    assert.equal(await readFile(data('servers/abcd1234/mods/eins.jar'), 'utf8'), 'neu')
    assert.equal(await readFile(data('headland.db'), 'utf8'), 'geheim')
    await symlink(data('brand'), data('servers/abcd1234/plugins'))
    for (const file of [{ url: 'https://example.com/a', sha1 }, { url: 'https://example.com/a' }])
      await assert.rejects(web.download(file, data('servers/abcd1234/plugins/logo')), /führt aus dem Server heraus/)
    assert.deepEqual(await readdir(data('brand')), [])
    await web.download({ url: 'https://example.com/a' }, data('servers/abcd1234/neu/zwei.jar'))
    assert.equal(await readFile(data('servers/abcd1234/neu/zwei.jar'), 'utf8'), 'neu')
  } finally {
    globalThis.fetch = before
    await folder.remove()
  }
})

test('ohne Anmeldung nimmt keine Adresse beliebig große Anfragen an', async () => {
  const big = JSON.stringify({ name: 'Emi', agreed: true, rest: 'x'.repeat(6 * 1024 * 1024) })
  for (const path of ['doors/upload', 'doors/uploads', 'doors/ABCDEF', 'session']) {
    const answer = await bench.app.request(`/api/${path}`, {
      method: 'POST',
      body: big,
      headers: { 'content-type': 'application/json', 'content-length': String(big.length) },
    })
    assert.equal(answer.status, 413, path)
  }
  await assert.rejects(bench.visitor().post('session', { name: 'x'.repeat(100_000), password: 'falsch-falsch' }), refused(400))
  await assert.rejects(bench.visitor().post('session', { name: 'Emi', password: 'x'.repeat(100_000) }), refused(400))
})

test('ein Kanal mit Zusatz verrät keine fremden Vorgänge', async () => {
  await add('Zuschauerin', { servers: [{ id: survival, level: 'view' }] })
  const visitor = await signIn('Zuschauerin')
  await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${creative}/backups`, { note: '' }))
  const door = await bench.listen()
  try {
    const live = await listen(door.address, { cookie: visitor.cookie() })
    for (const sub of ['jobs:x', 'jobs:', `jobs:${creative}`, 'changed:x', 'news:x', `server:${survival}:x`, 'jobs']) live.send({ sub })
    await until(() => live.frames.some(({ ch }) => ch === 'jobs'), 'die Antwort')
    assert.deepEqual(live.frames, [{ ch: 'jobs', first: [] }])
    live.socket.close()
  } finally {
    await door.close()
  }
})

test('wer Personen verwaltet, macht sich nicht selbst zum Besitzer', async () => {
  const role = await roleWith('Empfang', ['people'])
  const id = await add('Empfang', { role, servers: [{ id: survival, level: 'view' }] })
  const person = await signIn('Empfang')
  await assert.rejects(person.call('PUT', `servers/${survival}/owner`, { user: id }), refused(403))
  await assert.rejects(person.get(`servers/${survival}/files`), refused(403))
})

test('wer Personen verwaltet, übernimmt kein Konto mit mehr Rechten an einem Server', async () => {
  const id = await add('Technikerin', { servers: [{ id: survival, level: 'manage' }] })
  const person = await signIn('Empfang')
  for (const [method, path, body] of [
    ['POST', `users/${id}/reset`, {}],
    ['DELETE', `users/${id}/second`, undefined],
    ['PUT', `users/${id}`, { admin: false, servers: [{ id: survival, level: 'manage' }], password: 'uebernommen-1' }],
  ] as const)
    await assert.rejects(person.call(method, path, body), refused(403, /mehr Rechte/), `${method} ${path}`)
  await person.call('PUT', `users/${id}`, { admin: false, servers: [{ id: survival, level: 'manage' }], note: 'Kellerkind' })
  await person.call('PUT', `users/${id}/block`, { on: true })
  await person.call('PUT', `users/${id}/block`, { on: false })
  const easy = await add('Besuch', { servers: [{ id: survival, level: 'view' }] })
  await person.post(`users/${easy}/reset`)
  assert.equal((await bench.emi.get<User[]>('users')).find((user) => user.id === id)!.note, 'Kellerkind')
})

test('wer nur Einstellungen darf, verteilt über Discord keine Macht über fremde Server', async () => {
  const { discord } = bench.services
  const guild = discord.guild('Freunde', { roles: ['Chef'], channels: ['minecraft'] })
  await bench.emi.call('PUT', 'discord', { token: BOT_TOKEN })
  await until(async () => (await bench.emi.get<DiscordInfo>('discord')).guilds.length > 0, 'der Bot')
  const wish: DiscordWish = {
    guild: guild.id,
    channel: discord.channel(guild, 'minecraft'),
    chat: false,
    events: ['start'],
    board: '',
    crew: [],
    chiefs: [],
    players: [],
  }
  await add('Hausmeisterin', { role: await roleWith('Haus', ['settings']) })
  const person = await signIn('Hausmeisterin')
  const chef = discord.role(guild, 'Chef')
  for (const kind of ['crew', 'chiefs', 'players'])
    await assert.rejects(person.call('PUT', `discord/links/${survival}`, { ...wish, [kind]: [chef] }), refused(403, /mehr Rechte/), kind)
  await person.call('PUT', `discord/links/${survival}`, wish)
  await bench.emi.call('PUT', `discord/links/${survival}`, { ...wish, chiefs: [chef] })
  await person.call('PUT', `discord/links/${survival}`, { ...wish, chiefs: [chef], chat: true })
  await bench.emi.call('DELETE', 'discord')
})

test('wer nur Einstellungen darf, biegt keine verbundenen Konten auf einen eigenen Dienst um', async () => {
  const before = globalThis.fetch
  globalThis.fetch = (input, init) => {
    const issuer = /^(https:\/\/\w+\.example)\/\.well-known\/openid-configuration$/.exec(String(input))?.[1]
    return issuer
      ? Promise.resolve(Response.json({ issuer, authorization_endpoint: `${issuer}/los`, token_endpoint: `${issuer}/token` }))
      : before(input, init)
  }
  try {
    const entry = { kind: 'oidc', title: 'Eigen', client: 'x', secret: 'geheim', join: false, role: null, quota: null }
    await bench.emi.call('PUT', 'settings/entries', { ...entry, issuer: 'https://gut.example' })
    const [emi] = (await bench.emi.get<User[]>('users')).filter(({ name }) => name === 'Emi')
    const { db } = bench.panel
    db.run('INSERT INTO bonds (entry, subject, user_id, name, created_at) VALUES (?, ?, ?, ?, ?)', 'oidc', '1', emi!.id, 'Emi', 1)
    const person = await signIn('Hausmeisterin')
    await assert.rejects(person.call('PUT', 'settings/entries', { ...entry, issuer: 'https://boese.example' }), refused(403))
    await person.call('PUT', 'settings/entries', { ...entry, title: 'Haus', issuer: 'https://gut.example/' })
    await bench.emi.call('PUT', 'settings/entries', { ...entry, issuer: 'https://neu.example' })
    await bench.emi.call('DELETE', 'settings/entries/oidc')
  } finally {
    globalThis.fetch = before
  }
})

test('viele Versuche auf einmal kommen nicht an der Bremse vorbei', async () => {
  await add('Zielscheibe')
  const attacker = bench.visitor({ 'x-forwarded-for': '203.0.113.7' })
  const answers = await Promise.all(
    Array.from(
      { length: 15 },
      async () => (await attacker.raw('POST', 'session', { name: 'Zielscheibe', password: 'falsch-falsch' })).status,
    ),
  )
  assert.equal(answers.filter((status) => status === 401).length, 5)
  assert.equal(answers.filter((status) => status === 429).length, 10)
  await signIn('Zielscheibe')
})

test('wer seine IPv6-Adresse wechselt, beginnt nicht von vorn', async () => {
  for (let round = 0; round < 5; round++)
    await assert.rejects(
      bench.visitor({ 'x-forwarded-for': `2001:db8:1:2::${round}` }).post('session', { name: 'Zielscheibe', password: 'falsch-falsch' }),
      refused(401),
    )
  const next = bench.visitor({ 'x-forwarded-for': '2001:db8:1:2:ffff::9' })
  await assert.rejects(next.post('session', { name: 'Zielscheibe', password: PASSWORD }), refused(429))
  await bench.visitor({ 'x-forwarded-for': '2001:db8:1:3::1' }).post('session', { name: 'Zielscheibe', password: PASSWORD })
  assert.deepEqual(['::ffff:192.0.2.1', '192.0.2.1', '::1', '2001:DB8::1', '', 'Unsinn'].map(netOf), [
    '192.0.2.1',
    '192.0.2.1',
    '0:0:0:0',
    '2001:db8:0:0',
    '',
    'Unsinn',
  ])
})

test('der Code des zweiten Faktors lässt sich nicht über viele Adressen erraten', async () => {
  const id = await add('Doppelt')
  const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
  bench.panel.db.run('UPDATE users SET totp = ? WHERE id = ?', secret, id)
  const now = () => codeAt(secret, Math.floor(Date.now() / 30_000))
  const from = (address: number) => bench.visitor({ 'x-forwarded-for': `198.51.100.${address}` })
  for (let round = 0; round < 20; round++)
    await assert.rejects(from(round).post('session', { name: 'Doppelt', password: PASSWORD, code: 'falsch' }), refused(401))
  await assert.rejects(from(200).post('session', { name: 'Doppelt', password: PASSWORD, code: now() }), refused(429))
})

test('ein eingeschalteter zweiter Faktor lässt sich nicht ohne Passwort ersetzen', async () => {
  await add('Zweimal')
  const person = await signIn('Zweimal')
  const turnOn = async () => {
    const { secret } = await person.get<{ secret: string }>('account/second')
    return person.post('account/second', { secret, code: codeAt(secret, Math.floor(Date.now() / 30_000)) })
  }
  await turnOn()
  await assert.rejects(turnOn(), refused(409))
  await person.post('account/second/off', { password: PASSWORD })
  await turnOn()
})

test('eine Einladung gilt auch bei gleichzeitigen Anfragen nur einmal', async () => {
  const { code } = await bench.emi.post<{ code: string }>('users/invites', { admin: false, servers: [], days: 1 })
  const names = ['Mia', 'Lea', 'Emily', 'Emily-2']
  const answers = await Promise.all(
    names.map(async (name) => (await bench.visitor().raw('POST', 'invites/accept', { code, name, password: PASSWORD })).status),
  )
  assert.deepEqual(answers.sort(), [201, 410, 410, 410])
  const again = await bench.emi.post<{ code: string }>('users/invites', { admin: false, servers: [], days: 1 })
  await assert.rejects(bench.visitor().post('invites/accept', { code: again.code, name: 'Emi', password: PASSWORD }), refused(409))
  await bench.visitor().post('invites/accept', { code: again.code, name: 'Mia-2', password: PASSWORD })
})

test('zwei gleiche Namen im selben Moment enden mit einer klaren Antwort', async () => {
  const wish = { name: 'Zwilling', password: PASSWORD, admin: false, servers: [] }
  const answers = await Promise.all([1, 2].map(async () => (await bench.emi.raw('POST', 'users', wish)).status))
  assert.deepEqual(answers.sort(), [201, 409])
})

test('ein Kontingent hält auch bei gleichzeitigen Anfragen', async () => {
  await add('Sparsam', { quota: { servers: 1, memory: 2048 } })
  const person = await signIn('Sparsam')
  const wish = {
    name: 'Klein',
    software: 'paper',
    version: '26.4.1',
    memory: 1024,
    port: 30000,
    eula: true,
    start: false,
    whitelist: false,
  }
  const answers = await Promise.all([1, 2, 3].map(async () => (await person.raw('POST', 'servers', wish)).status))
  assert.deepEqual(answers.sort(), [201, 409, 409])
  const [made] = await person.get<Server[]>('servers')
  await bench.reach(made!.id, 'stopped')
  await until(async () => (await person.get<ServerDetail>(`servers/${made!.id}`)).task === null, 'das Ende der Einrichtung')
})

test('offene Leitungen enden mit dem Zugang, der sie geöffnet hat', async () => {
  const user = await add('Lauscherin', { servers: [{ id: survival, level: 'moderate' }] })
  const person = await signIn('Lauscherin')
  const { secret } = await person.post<{ secret: string }>('account/keys', { name: 'Anzeige', level: 'moderate', server: null, days: 1 })
  const door = await bench.listen()
  mock.timers.enable({ apis: ['setInterval'] })
  try {
    const byCookie = await listen(door.address, { cookie: person.cookie() })
    const byKey = await listen(door.address, { authorization: `Bearer ${secret}` })
    for (const live of [byCookie, byKey]) {
      live.send({ sub: `console:${survival}` })
      await until(() => live.frames.length > 0, 'der Verlauf')
    }
    const { db, live: lines } = bench.panel
    db.run("UPDATE access SET level = 'view' WHERE user_id = ?", user)
    mock.timers.tick(30_000)
    await sleep(30)
    assert.equal(lines.watchers(`console:${survival}`), 0)
    const gone = [byCookie, byKey].map(({ socket }) => once(socket, 'close'))
    db.run('UPDATE keys SET expires_at = 1 WHERE user_id = ?', user)
    db.run('DELETE FROM sessions WHERE user_id = ?', user)
    mock.timers.tick(30_000)
    assert.deepEqual(
      (await Promise.all(gone)).map(([code]) => code as number),
      [4001, 4001],
    )
  } finally {
    mock.timers.reset()
    await door.close()
  }
})

test('der frühere Besitzer hört nach einem Wechsel nicht weiter zu', async () => {
  const [first, second] = [await add('Vorher'), await add('Nachher')]
  await bench.emi.call('PUT', `servers/${creative}/owner`, { user: first })
  const person = await signIn('Vorher')
  const door = await bench.listen()
  try {
    const live = await listen(door.address, { cookie: person.cookie() })
    const gone = once(live.socket, 'close')
    await bench.emi.call('PUT', `servers/${creative}/owner`, { user: second })
    assert.equal((await gone)[0], 4001)
  } finally {
    await door.close()
  }
})

test('undurchsichtige Herkunft und fremde Kopfzeilen heben den Schutz vor fremden Seiten nicht auf', async () => {
  const wish = { name: 'Emi', password: PASSWORD }
  await assert.rejects(bench.visitor({ origin: 'null' }).post('session', wish), refused(403, /fremden Seite/))
  await assert.rejects(
    bench.visitor({ authorization: 'Basic eDp5', 'sec-fetch-site': 'same-site' }).post('session', wish),
    refused(403, /fremden Seite/),
  )
  await bench.visitor({ origin: 'https://panel.example.com', host: 'panel.example.com' }).post('session', wish)
  await bench.visitor({ origin: 'https://panel.example.com', host: 'intern:8080', 'sec-fetch-site': 'same-origin' }).post('session', wish)
})

test('Antworten der Schnittstelle führen nie Skripte aus, Abzeichen gehen auf fremden Seiten', async () => {
  const detail = await bench.emi.get<ServerDetail>(`servers/${survival}`)
  await bench.emi.call('PUT', `servers/${survival}`, { ...detail.settings, listed: 'count' })
  const look = (path: string) => bench.app.request(path, { headers: { cookie: bench.emi.cookie() } })
  const page = await look(`/api/servers/${survival}`)
  assert.match(page.headers.get('content-security-policy')!, /^default-src 'none'.*sandbox$/)
  assert.equal(page.headers.get('cross-origin-resource-policy'), 'same-origin')
  const badge = await look(`/api/status/${survival}.svg`)
  assert.equal(badge.status, 200)
  assert.equal(badge.headers.get('cross-origin-resource-policy'), 'cross-origin')
})

test('falsche Schlüssel von vielen Adressen sperren niemanden mit dem richtigen aus', async () => {
  const [key] = await bench.emi.post<{ code: string }[]>(`servers/${survival}/keys`, {
    title: 'Freunde',
    servers: [survival],
    uses: 0,
    until: null,
    stay: 0,
  })
  for (let round = 0; round < 500; round++)
    await bench.visitor({ 'x-forwarded-for': `10.1.${Math.floor(round / 10)}.1` }).raw('GET', 'doors/FALSCH')
  const friend = bench.visitor({ 'x-forwarded-for': '10.2.0.1' })
  await friend.get(`doors/${key!.code}`)
  await assert.rejects(friend.get('doors/FALSCH'), refused(404))
  await assert.rejects(friend.get(`doors/${key!.code}`), refused(429))
})

test('Modpacks lädt nur vorab, wer damit etwas anfangen darf', async () => {
  await add('Neugierig', { servers: [{ id: survival, level: 'view' }] })
  const person = await signIn('Neugierig')
  const wish = { source: 'modrinth', project: 'x', release: 'y' }
  await assert.rejects(person.post('packs/preview', wish), refused(403))
  await add('Bastlerin', { servers: [{ id: survival, level: 'view', areas: ['content'] }] })
  await assert.rejects((await signIn('Bastlerin')).post('packs/preview', wish), refused(404))
})

test('der letzte Zugang zu einem Konto ohne Passwort bleibt', async () => {
  const id = await add('Schlüsselfrau')
  const person = await signIn('Schlüsselfrau')
  const { db } = bench.panel
  db.run("UPDATE users SET password = '' WHERE id = ?", id)
  for (const key of ['eins', 'zwei'])
    db.run(
      'INSERT INTO passkeys (id, user_id, name, key, alg, counter, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      key,
      id,
      key,
      '',
      -7,
      0,
      1,
    )
  await person.call('DELETE', 'account/passkeys/eins')
  await assert.rejects(person.call('DELETE', 'account/passkeys/zwei'), refused(409, /Passkey/))
  assert.equal((await person.get<Session>('session')).me!.password, false)
})

test('Passwörter rechnen nur wenige Läufe zugleich, der Rest wartet oder wird abgewiesen', async () => {
  const folder = await emptyFolder()
  const db = openDatabase(join(folder.path, 'headland.db'))
  try {
    const auth = createAuth(db)
    const answers = await Promise.allSettled(
      Array.from({ length: 60 }, (_, index) => auth.signIn(`Name${index}`, 'falsch', '', `192.0.2.${index}`, '')),
    )
    const reasons = answers.map((answer) => (answer as PromiseRejectedResult).reason as { status: number })
    assert.deepEqual(
      [401, 429].map((wanted) => reasons.filter(({ status }) => status === wanted).length),
      [42, 18],
    )
  } finally {
    db.close()
    await folder.remove()
  }
})

test('vor dem Einspielen bleibt auch das gesichert, was nur im Protokoll der Datenbank steht', async () => {
  const folder = await emptyFolder()
  try {
    const config = readConfig({ DATA_DIR: join(folder.path, 'daten') })
    makeFolders(config)
    const file = join(config.data, 'headland.db')
    openDatabase(file).close()
    const output = new PassThrough()
    const parts: Buffer[] = []
    output.on('data', (part: Buffer) => parts.push(part))
    const say = () => undefined
    await run(config, ['backup'], { input: Readable.from([]), output, say })
    const db = openDatabase(file)
    db.writeSetting('zuletzt', 'wichtig')
    for (const ending of ['', '-wal']) await copyFile(`${file}${ending}`, `${file}.absturz${ending}`)
    db.close()
    for (const ending of ['', '-wal']) await copyFile(`${file}.absturz${ending}`, `${file}${ending}`)
    await run(config, ['restore'], { input: Readable.from([Buffer.concat(parts)]), output: new PassThrough(), say })
    const old = openDatabase(`${file}.vorher`)
    assert.equal(old.readSetting('zuletzt'), 'wichtig')
    old.close()
    const now = openDatabase(file)
    assert.equal(now.readSetting('zuletzt'), null)
    now.close()
  } finally {
    await folder.remove()
  }
})

test('Namen wie „constructor“ bringen weder Texte noch Farben durcheinander', () => {
  const speech = createSpeech('en', { Hallo: 'Hello' })
  for (const word of ['constructor', 'toString', '__proto__']) {
    assert.equal(speech.say(word), word)
    assert.equal(typeof colorOf(`minecraft:${word}`), 'number')
  }
  assert.equal(speech.say('Hallo'), 'Hello')
})

test('nach einem Fehler beginnt nichts Neues, und Laufendes wird noch abgewartet', async () => {
  const begun: number[] = []
  let ended = 0
  await assert.rejects(
    inParallel([0, 1, 2, 3, 4, 5], 2, async (item) => {
      begun.push(item)
      if (item === 0) throw new Error('kaputt')
      await sleep(20)
      ended++
    }),
    /kaputt/,
  )
  assert.deepEqual([begun, ended], [[0, 1], 1])
})

test('ein Ressourcenpaket verrät über eine Verknüpfung keine Dateien von Headland', async () => {
  const sha1 = createHash('sha1').update('echt').digest('hex')
  await writeFile(join(bench.folderOf(survival), 'server.properties'), `resource-pack-sha1=${sha1}\n`)
  await symlink(join(bench.config.data, 'headland.db'), join(bench.folderOf(survival), 'resourcepack.zip'))
  const answer = await bench.app.request(`/pack/${survival}/${sha1}.zip`)
  assert.equal(answer.status, 404)
  await rm(join(bench.folderOf(survival), 'resourcepack.zip'))
  await writeFile(join(bench.folderOf(survival), 'resourcepack.zip'), 'echt')
  assert.equal(await (await bench.app.request(`/pack/${survival}/${sha1}.zip`)).text(), 'echt')
})

test('ein Bild aus lauter Kommentaren hält Headland nicht an', () => {
  const start = performance.now()
  assert.equal(pictureType(Buffer.from(`${'<!---->'.repeat(28)}x`)), null)
  assert.ok(performance.now() - start < 500)
  assert.equal(pictureType(Buffer.from('<?xml version="1.0"?><!-- a --> <!-- b -- c --><svg>')), 'image/svg+xml')
})

test('Schlüssel mit Befehlen ändert und öffnet nur, wer Befehle eingeben darf', async () => {
  const wish = { title: 'Mit Befehl', servers: [survival], uses: 0, until: null, stay: 0, commands: 'op {player}' }
  const [key] = await bench.emi.post<GateKey[]>(`servers/${survival}/keys`, wish)
  await add('Türsteherin', { servers: [{ id: survival, level: 'moderate' }] })
  const person = await signIn('Türsteherin')
  const place = `servers/${survival}/keys/${key!.id}`
  await assert.rejects(person.call('PUT', place, { ...wish, commands: '' }), refused(403))
  await person.call('PUT', `${place}/on`, { on: false })
  await assert.rejects(person.call('PUT', `${place}/on`, { on: true }), refused(403))
  const [kept] = (await bench.emi.get<GateKey[]>(`servers/${survival}/keys`)).filter(({ id }) => id === key!.id)
  assert.equal(kept!.commands, 'op {player}')
  await person.call('DELETE', place)
})

test('zwei Server teilen sich keine öffentliche Adresse', async () => {
  const save = async (id: string, patch: object) => {
    const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
    return bench.emi.call('PUT', `servers/${id}`, { ...settings, page: { ...settings.page, ...patch } })
  }
  await save(survival, { on: true, slug: 'treffpunkt' })
  await save(survival, { text: 'Hallo' })
  await assert.rejects(save(creative, { on: true, slug: 'Treffpunkt ' }), refused(409, /benutzt schon ein anderer Server/))
  await save(creative, { on: false, slug: 'treffpunkt' })
  await bench.emi.post('templates', { name: 'Vorlage', server: survival })
  const [template] = await bench.emi.get<{ id: string }[]>('templates')
  const copy = await bench.make({ name: 'Abbild', template: template!.id } as object)
  assert.equal((await bench.emi.get<Server>(`servers/${copy}`)).page, null)
  assert.equal((await bench.visitor().get<{ name: string }>('public/treffpunkt')).name, 'Survival')
})
