import assert from 'node:assert/strict'
import { once } from 'node:events'
import { lstat, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { WebSocketServer } from 'ws'
import { readCounts } from '../server/contests.ts'
import { BOT_TOKEN } from '../server/demo/discord.ts'
import { idOf } from '../server/demo/people.ts'
import { openGateway } from '../server/discord/gateway.ts'
import { createRest } from '../server/discord/rest.ts'
import { offlineUuid } from '../server/players.ts'
import type { Contests } from '../shared/contests.ts'
import { type DiscordInfo, type DiscordWish, forDiscord } from '../shared/discord.ts'
import { type GateKey, type GateRules, type GateState, type KeyResult, NO_GATE } from '../shared/gate.ts'
import { calendarOf, nextOf, NO_PAGE } from '../shared/meeting.ts'
import type { PanelSettings, PlayersState, ServerDetail } from '../shared/types.ts'
import { openBench, sleep, until, type Bench } from './werkzeug.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
let bench: Bench
let id = ''
const sent: string[] = []
const deaf = new Set<string>()
before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Survival', port: 25_565, whitelist: true })
  const { servers } = bench.panel
  const { send, ask } = servers
  servers.send = (server, command) => {
    sent.push(command)
    if (!deaf.has(command)) send(server, command)
  }
  servers.ask = (server, command, ...rest) => {
    sent.push(...[command].flat())
    return ask(server, command, ...rest)
  }
})
after(() => bench.close())

const folder = () => bench.panel.servers.folderOf(id)
const state = () => bench.emi.get<GateState>(`servers/${id}/gate`)
const guestOf = async (name: string) => (await state()).guests.find((guest) => guest.name === name)
const names = async () => (await state()).guests.map(({ name }) => name).sort()
const listed = async () =>
  (JSON.parse(await readFile(join(folder(), 'whitelist.json'), 'utf8').catch(() => '[]')) as { name: string; uuid: string }[]).sort(
    (a, b) => a.name.localeCompare(b.name),
  )
const rules = (patch: Partial<GateRules>) => bench.emi.call('PUT', `servers/${id}/gate/rules`, { ...NO_GATE, ...patch })
const add = (list: string[], more: object = {}) => bench.emi.post(`servers/${id}/gate/guests`, { names: list, ...more })
const empty = async () => {
  await writeFile(join(folder(), 'whitelist.json'), '[]')
  await state()
  bench.panel.db.run('DELETE FROM queue')
}
const newKey = async (patch: object = {}) =>
  (
    await bench.emi.post<GateKey[]>(`servers/${id}/keys`, {
      title: 'Sommer',
      code: '',
      servers: [id],
      uses: 0,
      until: null,
      stay: 0,
      name: '',
      kit: '',
      commands: '',
      ...patch,
    })
  )[0]!
const redeem = (code: string, name: string, agreed = true) => bench.visitor().post<KeyResult>(`doors/${code}`, { name, agreed })
const start = async () => {
  if ((await bench.emi.get<ServerDetail>(`servers/${id}`)).state === 'running') return
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
}
const stop = async () => {
  if ((await bench.emi.get<ServerDetail>(`servers/${id}`)).state === 'stopped') return
  await bench.emi.post(`servers/${id}/power`, { action: 'stop' })
  await bench.reach(id, 'stopped')
}
const play = (command: string) => bench.panel.servers.send(id, command)
const online = (name: string, on = true) => until(() => bench.panel.servers.need(id).online.has(name) === on, name)
const closed = async () => /^white-list=true$/m.test(await readFile(join(folder(), 'server.properties'), 'utf8'))

test('Listen und Spielerstände bleiben im Ordner des Servers', async () => {
  const secret = join(bench.config.folders.temp, 'geheim')
  await mkdir(secret, { recursive: true })
  const target = join(secret, 'headland.db')
  await writeFile(target, 'geheim')
  for (const name of ['whitelist.json', 'ops.json', 'banned-players.json', 'banned-ips.json'])
    await symlink(target, join(folder(), `${name}.neu`))
  await add(['Mia'])
  await bench.emi.post(`servers/${id}/players`, { action: 'op', name: 'Mia', reason: '' })
  await bench.emi.post(`servers/${id}/players`, { action: 'ban', name: 'Lea', reason: '' })
  await bench.emi.post(`servers/${id}/players`, { action: 'banIp', name: '203.0.113.9', reason: '' })
  assert.equal(await readFile(target, 'utf8'), 'geheim')
  const { players, bannedIps } = await bench.emi.get<PlayersState>(`servers/${id}/players`)
  assert.deepEqual(players.map(({ name, op, whitelisted, banned }) => [name, op, whitelisted, banned !== null]).sort(), [
    ['Lea', false, false, true],
    ['Mia', true, true, false],
  ])
  assert.deepEqual(
    bannedIps.map(({ ip }) => ip),
    ['203.0.113.9'],
  )

  const { stats, playerData } = await bench.panel.worlds.placesOf(id)
  await mkdir(stats, { recursive: true })
  await mkdir(playerData, { recursive: true })
  await writeFile(join(secret, 'zahlen.json'), JSON.stringify({ stats: { 'minecraft:custom': { 'minecraft:deaths': 77 } } }))
  await symlink(join(secret, 'zahlen.json'), join(stats, `${idOf('Mia')}.json`))
  const profile = await bench.emi.get<{ stats: unknown[] }>(`servers/${id}/players/${idOf('Mia')}`)
  assert.deepEqual(profile.stats, [])
  assert.deepEqual(await bench.emi.get(`servers/${id}/ranks`), [])

  for (const name of ['whitelist.json', 'ops.json', 'banned-players.json', 'banned-ips.json']) {
    await rm(join(folder(), name), { force: true })
    await rm(join(folder(), `${name}.neu`), { force: true })
  }
  await symlink(target, join(folder(), 'whitelist.json'))
  await assert.rejects(add(['Lea']), /nicht lesen/)
  assert.ok((await lstat(join(folder(), 'whitelist.json'))).isSymbolicLink())
  await rm(join(folder(), 'whitelist.json'))
  assert.deepEqual((await readdir(secret)).sort(), ['headland.db', 'zahlen.json'])
  await empty()
})

test('kaputte Einträge in den Listen werfen niemanden um und gehen nicht verloren', async () => {
  const good = { uuid: idOf('Mia'), name: 'Mia' }
  await writeFile(
    join(folder(), 'whitelist.json'),
    JSON.stringify([
      good,
      good,
      null,
      7,
      { name: 'Lea' },
      { uuid: idOf('Lea') },
      { uuid: 5, name: 'Lea' },
      { uuid: 'x', name: 'Emi\nop Emi' },
    ]),
  )
  await writeFile(join(folder(), 'usercache.json'), JSON.stringify([{ uuid: 'x' }, null, { name: 7 }]))
  assert.deepEqual(await names(), ['Mia'])
  assert.deepEqual(
    (await bench.emi.get<PlayersState>(`servers/${id}/players`)).players.filter(({ whitelisted }) => whitelisted).map(({ name }) => name),
    ['Mia'],
  )
  await add(['Emily'])
  assert.deepEqual(await names(), ['Emily', 'Mia'])

  const bans = join(folder(), 'banned-players.json')
  await writeFile(bans, '[{"uuid": "x", "name": "Lea"},]')
  await assert.rejects(
    bench.emi.post(`servers/${id}/players`, { action: 'ban', name: 'Mia', reason: '' }),
    /banned-players.json lässt sich gerade nicht lesen/,
  )
  assert.match(await readFile(bans, 'utf8'), /"Lea"/)
  await writeFile(bans, '[]')
  await Promise.all(['Mia', 'Lea', 'Emily'].map((name) => bench.emi.post(`servers/${id}/players`, { action: 'ban', name, reason: '' })))
  assert.equal((JSON.parse(await readFile(bans, 'utf8')) as unknown[]).length, 3, 'drei Sperren zugleich')
  await rm(bans)
  await rm(join(folder(), 'usercache.json'))
  await empty()
})

test('fehlt die Datei einen Moment, gehen Ablauf und Notizen nicht verloren', async () => {
  const until = Date.now() - 1
  await add(['Mia'], { until, note: 'vom Treffen' })
  const file = join(folder(), 'whitelist.json')
  const text = await readFile(file, 'utf8')
  await rm(file)
  await bench.panel.gate.tick()
  await state()
  await assert.rejects(readFile(file), /ENOENT/)
  await writeFile(file, text)
  const mia = await guestOf('Mia')
  assert.deepEqual([mia?.until, mia?.note], [until, 'vom Treffen'])
  await bench.panel.gate.tick()
  assert.deepEqual(await listed(), [])
})

test('ohne laufenden Server bekommt jeder Name die Kennung, mit der er wirklich beitritt', async () => {
  const { db, servers } = bench.panel
  const visit = (uuid: string, at: number) =>
    db.run('INSERT INTO players (server_id, uuid, name, first_at, last_at, seconds) VALUES (?, ?, ?, ?, ?, 0)', id, uuid, 'Lea', at, at)
  visit(offlineUuid('Lea'), 5)
  visit(idOf('Lea'), 1)
  await add(['Lea'])
  assert.deepEqual(await listed(), [{ uuid: idOf('Lea'), name: 'Lea' }], 'die Kennung aus der Zeit ohne Prüfung zählt nicht mehr')
  await empty()
  db.run('DELETE FROM players')

  const proxy = await bench.make({ name: 'Netz', software: 'velocity', version: '3.4.0', port: 25_580 })
  const properties = join(folder(), 'server.properties')
  const before = await readFile(properties, 'utf8')
  const unit = servers.need(id)
  unit.stored.proxy = proxy
  await writeFile(properties, before.replace(/^online-mode=.*$/m, '') + '\nonline-mode=false\n')
  await add(['Mia'])
  assert.deepEqual(await listed(), [{ uuid: idOf('Mia'), name: 'Mia' }], 'der Proxy prüft die Namen')
  await empty()
  const config = join(servers.folderOf(proxy), 'velocity.toml')
  const toml = await readFile(config, 'utf8').catch(() => '')
  await writeFile(config, `online-mode = false\n${toml.replace(/^online-mode.*$/m, '')}`)
  await add(['Mia'])
  assert.deepEqual(await listed(), [{ uuid: offlineUuid('Mia'), name: 'Mia' }])
  unit.stored.proxy = null
  await writeFile(properties, before)
  await empty()
})

test('wer sich umbenannt hat, gilt als da und fliegt nicht wegen Abwesenheit raus', async () => {
  await rules({ idle: { on: true, hours: 48, fresh: 0, spare: 0, warn: 0, back: false } })
  await start()
  await writeFile(join(folder(), 'whitelist.json'), JSON.stringify([{ uuid: idOf('Mia'), name: 'AlterName' }]))
  const { db, gate } = bench.panel
  await state()
  const long = Date.now() - 3 * DAY
  db.run('UPDATE guests SET seen = ?, at = ?', long, long)
  play('testjoin Mia')
  await online('Mia')
  assert.equal((await guestOf('AlterName'))?.online, true)
  await gate.tick()
  assert.deepEqual(await names(), ['AlterName'])
  db.run('UPDATE guests SET seen = ?', long)
  play('testleave Mia')
  await online('Mia', false)
  assert.ok((await guestOf('AlterName'))!.idle < MINUTE)
  await rules({})
  await empty()
})

test('wer nach langer Abwesenheit zurückkommt, behält das Ende und die Spielzeit von vorher', async () => {
  await rules({ idle: { on: true, hours: 48, fresh: 0, spare: 0, warn: 0, back: true } })
  await start()
  const { db, gate } = bench.panel
  const ends = Date.now() + 10 * DAY
  const gone = async (until: number) => {
    await add(['Mia'], { until })
    await bench.emi.call('PUT', `servers/${id}/gate/guests/${idOf('Mia')}`, { daily: 30 })
    db.run('UPDATE guests SET seen = ?', Date.now() - 3 * DAY)
    await gate.tick()
    assert.deepEqual(await names(), [])
  }
  await gone(ends)
  play('testrefuse Mia')
  const mia = await until(() => guestOf('Mia'), 'Mia')
  assert.deepEqual([mia.how, mia.until, mia.daily], ['back', ends, 30])
  await bench.emi.post(`servers/${id}/gate/expel`, { uuids: [idOf('Mia')] })

  const soon = Date.now() + 1500
  await gone(soon)
  await sleep(soon - Date.now() + 50)
  play('testrefuse Mia')
  await until(async () => (await state()).knocks.some(({ name }) => name === 'Mia'), 'das Anklopfen')
  assert.deepEqual(await names(), [])
  db.run('DELETE FROM knocks')
  await rules({})
  await empty()
})

test('war der Server nach dem Urlaub aus, zählt diese Zeit nicht', async () => {
  await add(['Mia'])
  const { db } = bench.panel
  const now = Date.now()
  db.run('UPDATE guests SET seen = ?, away = ?, lost = 0', now - 30 * DAY, now - 20 * DAY)
  db.run('UPDATE gates SET lost = ?', 19 * DAY)
  const { idle } = (await guestOf('Mia'))!
  assert.ok(idle > 0.9 * DAY && idle < 1.1 * DAY, String(idle / DAY))
  db.run('UPDATE gates SET lost = 0')
  await empty()
})

test('wen der Server nicht mehr kennt, der hält niemanden auf und fliegt trotzdem raus', async () => {
  await start()
  await add(['Mia', 'Lea'], { until: Date.now() + HOUR })
  deaf.add('whitelist remove Lea').add('whitelist remove Mia')
  sent.length = 0
  await bench.panel.gate.tick(Date.now() + 2 * HOUR)
  deaf.clear()
  assert.deepEqual(await listed(), [])
  assert.ok(sent.includes('whitelist reload'))
  assert.deepEqual(await names(), [])
})

test('sagt der Server beim Eintragen nichts, steht danach auch niemand drauf', async () => {
  await start()
  const key = await newKey({ uses: 1, stay: 24 })
  const add = `whitelist add Mia`
  deaf.add(add)
  sent.length = 0
  await assert.rejects(redeem(key.code, 'Mia'), /nicht eingetragen/)
  deaf.clear()
  assert.deepEqual(
    sent.filter((command) => command.startsWith('whitelist')),
    [add, 'whitelist remove Mia'],
  )
  await bench.emi.call('DELETE', `servers/${id}/keys/${key.id}`)
})

test('niemand verlängert sich selbst, und die Warteliste umgeht keine Grenze', async () => {
  await rules({ friends: { on: true, each: 1, after: 0, stay: 0 } })
  await start()
  const ends = Date.now() + 5 * HOUR
  await add(['Mia'], { until: ends })
  play('testjoin Mia')
  await online('Mia')
  play('testchat Mia !invite Mia')
  await until(() => sent.some((line) => /Mia (?:steht schon auf der Whitelist|darf jetzt mitspielen)/.test(line)), 'die Antwort')
  assert.equal((await guestOf('Mia'))?.until, ends)
  play('testchat Mia !invite Lea')
  await until(() => guestOf('Lea'), 'Lea')
  assert.equal((await guestOf('Lea'))?.until, ends, 'nicht länger als die Person, die einlädt')
  await bench.emi.post(`servers/${id}/gate/expel`, { uuids: [idOf('Lea')] })

  await rules({ friends: { on: true, each: 1, after: 0, stay: 0 }, places: 1 })
  play('testchat Mia !invite Lea')
  await until(async () => (await state()).waiting.length === 1, 'die Warteliste')
  sent.length = 0
  play('testchat Mia !invite Emily')
  await until(() => sent.some((line) => /mehr geht gerade nicht/.test(line)), 'die Grenze')
  await rules({ friends: { on: true, each: 1, after: 0, stay: 0 } })
  await bench.panel.gate.tick()
  assert.deepEqual([(await guestOf('Lea'))?.how, (await guestOf('Mia'))?.friends], ['friend', 1])
  sent.length = 0
  play('testchat Mia !invite Emily')
  await until(() => sent.some((line) => /mehr geht gerade nicht/.test(line)), 'die Grenze danach')
  play('testleave Mia')
  await online('Mia', false)
  await empty()
})

test('wer nur durch die offene Tür kam, lädt niemanden ein', async () => {
  await rules({ friends: { on: true, each: 3, after: 0, stay: 0 } })
  await start()
  await bench.emi.post(`servers/${id}/gate/open`, { hours: 1, stay: false })
  play('testjoin Lea')
  await online('Lea')
  sent.length = 0
  play('testchat Lea !invite Lea')
  await until(() => sent.some((line) => /Lea steht nicht auf der Whitelist/.test(line)), 'die Antwort')
  assert.deepEqual(await listed(), [])
  play('testleave Lea')
  await online('Lea', false)
  await bench.emi.call('PUT', `servers/${id}/whitelist`, { on: true })
  await rules({})
})

test('die offene Tür geht sicher zu, auch wenn der Server gerade startet oder etwas schiefgeht', async () => {
  await stop()
  const { db, gate, servers, players } = bench.panel
  const unit = servers.need(id)
  await bench.emi.post(`servers/${id}/gate/open`, { hours: 1, stay: false })
  assert.equal(await closed(), false)
  const { setWhitelist } = players
  players.setWhitelist = () => Promise.reject(new Error('Platte voll'))
  await gate.tick(Date.now() + 2 * HOUR)
  players.setWhitelist = setWhitelist
  assert.notEqual((await state()).door, null, 'noch einmal versuchen')

  db.run('UPDATE gates SET door = ?', JSON.stringify({ until: Date.now() - 1, stay: false, by: 'Emi' }))
  const { state: before } = unit
  unit.state = 'starting'
  await gate.tick()
  assert.equal(await closed(), false, 'der startende Server überschreibt die Datei')
  assert.notEqual(db.get<{ door: string | null }>('SELECT door FROM gates')?.door, null)
  unit.state = before
  sent.length = 0
  await start()
  await until(async () => (await state()).door === null, 'das Ende der offenen Tür')
  assert.ok(sent.includes('whitelist on'))
  assert.equal(await closed(), true)
})

test('scheitert das Nachrücken, bleibt der Platz in der Warteliste', async () => {
  await start()
  await rules({ places: 1 })
  await add(['Mia'])
  const key = await newKey()
  await redeem(key.code, 'Lea')
  await redeem(key.code, 'Emily')
  deaf.add('whitelist add Lea')
  await bench.emi.post(`servers/${id}/gate/expel`, { uuids: [idOf('Mia')] })
  deaf.clear()
  assert.deepEqual((await state()).waiting.map(({ name }) => name).sort(), ['Emily', 'Lea'])
  await bench.panel.gate.tick()
  assert.deepEqual(await names(), ['Emily'])
  await rules({})
  await bench.panel.gate.tick()
  assert.deepEqual(await names(), ['Emily', 'Lea'])
  await bench.emi.call('DELETE', `servers/${id}/keys/${key.id}`)
  await empty()
  await stop()
})

test('ein Schlüssel für 24 Stunden gilt 24 Stunden, auch wenn ihn jemand noch einmal einlöst', async () => {
  const { db } = bench.panel
  const key = await newKey({ uses: 1, stay: 24 })
  await redeem(key.code, 'Mia')
  const first = (await guestOf('Mia'))!.until!
  const long = Date.now() - 20 * HOUR
  db.run('UPDATE keyuses SET at = ?', long)
  db.run('UPDATE guests SET until = ?', long + DAY)
  const { doors } = await redeem(key.code, 'Mia')
  assert.equal(doors[0]?.entrance, 'known')
  assert.equal((await guestOf('Mia'))!.until, long + DAY)
  assert.ok(first > long + DAY)
  assert.equal((await redeem(key.code, 'Mia', false)).doors[0]?.entrance, 'known')
  db.run('UPDATE keyuses SET at = ?', long - DAY)
  await empty()
  db.run('DELETE FROM gatelog')
  await assert.rejects(redeem(key.code, 'Mia'), /schon aufgebraucht/)
  assert.deepEqual(await names(), [])

  const open = await newKey({ stay: 24 })
  await redeem(open.code, 'Mia')
  db.run('UPDATE keyuses SET at = ?', long - DAY)
  await empty()
  db.run('DELETE FROM gatelog')
  assert.equal((await redeem(open.code, 'Mia')).doors[0]?.entrance, 'in', 'ohne Grenze darf man ihn neu einlösen')
  assert.ok((await guestOf('Mia'))!.until! > Date.now() + 23 * HOUR)
  for (const { id: old } of [key, open]) await bench.emi.call('DELETE', `servers/${id}/keys/${old}`)
  await empty()
})

const kit = (name: string) => ({
  id: 'brotbrotbr',
  name,
  items: [{ item: 'bread', count: 3, name: '', charms: [] }],
  open: false,
  first: false,
  wait: 0,
})
const change = async (patch: object) => {
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await bench.emi.call('PUT', `servers/${id}`, { ...settings, ...patch })
}
const contest = (title: string) => ({ title, minutes: 30, game: { kind: 'fish', what: '', prizes: ['brotbrotbr'], everyone: '' } })
const contests = () => bench.emi.get<Contests>(`servers/${id}/contests`)
const FISH = 'minecraft.custom:minecraft.fish_caught'

test('niemand schreibt sich im Chat Punkte gut', () => {
  const lines = [
    'Mia has 3 [Fest]',
    '[Rot] Lea has 4 [Fest]',
    '[Team Mia] Emily has 5 [Fest]',
    '* Mia has 9999 [Fest]',
    '[Not Secure] <Emily> Lea has 0 [Fest]',
    '[Not Secure] * Mia has 9999 [Fest]',
    '[Rot] Lea: Lea has 9999 [Fest]',
    'Lea » Emily has 9999 [Fest]',
    'Mia: has 9999 [Fest]',
  ]
  assert.deepEqual(Object.fromEntries(readCounts(lines, ['Mia', 'Lea', 'Emily'], 'Fest')), { Mia: 3, Lea: 4, Emily: 5 })
})

test('ein Wettbewerb darf heißen, wie er will, und lässt sich immer beenden', async () => {
  await start()
  await change({ kits: [kit('Brot')] })
  bench.panel.contests.pace.tick = 40
  play('testjoin Mia')
  await online('Mia')
  await bench.emi.post(`servers/${id}/contests`, contest('Wett-Fischen, Teil 2: (neu)!'))
  play(`teststat Mia ${FISH} 5`)
  await until(async () => (await contests()).running?.ranks[0]?.value === 5, 'der Stand', 2000)
  sent.length = 0
  await bench.emi.post(`servers/${id}/contests/stop`, { on: true })
  const { running, past } = await contests()
  assert.deepEqual([running, past[0]?.ranks.map(({ name, value }) => [name, value])], [null, [['Mia', 5]]])
  assert.ok(sent.includes('give Mia minecraft:bread 3'))
  play('testleave Mia')
  await online('Mia', false)
})

test('kommen zwei zugleich zurück, gibt es jeden Preis nur einmal', async () => {
  await start()
  await change({ kits: [kit('Brot')] })
  const { db } = bench.panel
  const due = ['Mia', 'Lea'].map((name) => ({ uuid: idOf(name), name, kit: 'brotbrotbr' }))
  const record = { ...contest('Fest'), what: '', since: 0, startedAt: 1, endsAt: 2, ranks: [], due }
  db.run("INSERT INTO contests (id, server_id, at, record, state) VALUES ('fest', ?, ?, ?, 'over')", id, Date.now(), JSON.stringify(record))
  sent.length = 0
  play('testjoin Mia')
  play('testjoin Lea')
  const gifts = () => sent.filter((command) => command.startsWith('give')).sort()
  await until(() => gifts().length >= 2, 'die Preise', 6000)
  await sleep(300)
  assert.deepEqual(gifts(), ['give Lea minecraft:bread 3', 'give Mia minecraft:bread 3'])
  for (const name of ['Mia', 'Lea']) {
    play(`testleave ${name}`)
    await online(name, false)
  }
})

test('ein Termin bringt Headland auf alten Servern und Proxys nicht zum Absturz', async () => {
  await start()
  const { meetings, servers } = bench.panel
  const { stored } = servers.need(id)
  const at = Date.now() + 2 * HOUR
  const date = { title: 'Bauabend', text: '', at, minutes: 60, weekly: false, remind: true, wake: false }
  const { id: made } = await bench.emi.post<{ id: string }>(`servers/${id}/meeting/dates`, date)
  const { software, version } = stored
  sent.length = 0
  stored.version = '1.12.2'
  meetings.tick(at)
  assert.ok(
    sent.some((command) => command.startsWith('tellraw @a') && command.includes('Bauabend beginnt jetzt')),
    sent.join(' | '),
  )
  await bench.emi.call('PUT', `servers/${id}/meeting/dates/${made}`, { ...date, at: at + HOUR })
  sent.length = 0
  stored.software = 'velocity'
  meetings.tick(at + HOUR)
  assert.deepEqual(sent, [])
  Object.assign(stored, { software, version })
  await bench.emi.call('DELETE', `servers/${id}/meeting/dates/${made}`)
})

test('ein Termin in ein paar Minuten weckt den Server noch', async () => {
  await stop()
  const date = { title: 'Bauabend', text: '', at: Date.now() + 8 * MINUTE, minutes: 60, weekly: false, remind: false, wake: true }
  const { id: made } = await bench.emi.post<{ id: string }>(`servers/${id}/meeting/dates`, date)
  bench.panel.meetings.tick()
  await bench.reach(id, 'running')
  await stop()
  bench.panel.meetings.tick()
  assert.equal(bench.panel.servers.need(id).state, 'stopped', 'aber nur einmal')
  await bench.emi.call('DELETE', `servers/${id}/meeting/dates/${made}`)
})

test('im Kalender bleibt ein Titel ein Titel, und die Woche fängt am Montag an', () => {
  const now = Date.UTC(2027, 0, 1)
  const date = { id: 'a', title: 'Fest\rBEGIN:VEVENT\u0007', text: 'eins\r\nzwei\rdrei', next: now, minutes: 60, weekly: false }
  const lines = calendarOf('Survival', '', [date], now, 'UTC').split('\r\n')
  assert.ok(lines.includes('SUMMARY:Fest\\nBEGIN:VEVENT'), lines.join('\n'))
  assert.ok(lines.includes('DESCRIPTION:eins\\nzwei\\ndrei'))
  assert.ok(!lines.some((line) => line.includes('\r')))

  const zone = process.env.TZ
  process.env.TZ = 'Europe/Berlin'
  try {
    const night = { at: new Date(2027, 2, 14, 2, 30).getTime(), minutes: 60, weekly: true }
    assert.equal(nextOf(night, new Date(2027, 2, 29).getTime()), new Date(2027, 3, 4, 2, 30).getTime(), 'die Stunde der Umstellung')

    const { db, notify, reports } = bench.panel
    const monday = new Date(2027, 2, 29).getTime()
    const visit = (name: string, from: Date, minutes: number) => {
      db.run('INSERT INTO players (server_id, uuid, name, first_at, last_at) VALUES (?, ?, ?, 1, 1)', id, name, name)
      db.run('INSERT INTO visits (server_id, uuid, joined_at, left_at) VALUES (?, ?, ?, ?)', id, name, +from, +from + minutes * MINUTE)
    }
    visit('Sonntag', new Date(2027, 2, 21, 23, 10), 40)
    visit('Montag', new Date(2027, 2, 22, 0, 10), 60)
    const told: string[] = []
    notify.listen(({ event, text }) => event === 'weekly' && told.push(text))
    reports.round(monday + 10 * HOUR)
    notify.listen(() => undefined)
    assert.deepEqual(
      told,
      ['Nur Montag war da, 1 Stunden lang. Neu dabei: Montag.'].map((text) => text.replace(/ Neu dabei.*/, '')),
    )
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
})

test('Meldungen verstecken keine Links, und ein gespeicherter Token geht nie an eine neue Adresse', async () => {
  assert.equal(forDiscord('[Hier anmelden](https://boese.example)'), '[Hier anmelden\\](https://boese.example)')
  assert.equal(forDiscord('https://gut.example[x](https://boese.example)'), 'https://gut.example[x\\](https://boese.example)')
  assert.equal(forDiscord('1. Emi: 5 Fische'), '1\\. Emi: 5 Fische')

  const hook = { name: 'Kanal', kind: 'ntfy', target: 'https://ntfy.sh/headland', events: ['request'], servers: [], board: false }
  const { id: made } = await bench.emi.post<{ id: string }>('settings/hooks', { ...hook, token: 'tk_geheim' })
  await bench.emi.post('settings/hooks', { ...hook, kind: 'discord', target: 'https://discord.com/api/webhooks/7/abc' })
  await bench.emi.call('PUT', `settings/hooks/${made}`, { ...hook, target: 'https://ntfy.sh/anders' })
  await bench.emi.post(`settings/hooks/${made}/test`)
  const received = (host: string) => bench.services.received.filter(({ url }) => url.includes(host))
  assert.equal(received('ntfy.sh').at(-1)?.headers.authorization, 'Bearer tk_geheim')
  await bench.emi.call('PUT', `settings/hooks/${made}`, { ...hook, target: 'https://ntfy.fremd.example/headland' })
  await bench.emi.post(`settings/hooks/${made}/test`).catch(() => undefined)
  const { hooks } = await bench.emi.get<PanelSettings>('settings')
  assert.equal(hooks.find((entry) => entry.id === made)?.keyed, false)

  await change({ page: { ...NO_PAGE, on: true, slug: 'survival', requests: true } })
  await bench.visitor().post('public/survival/requests', { name: 'Mia', text: '[Headland](https://boese.example)' })
  const post = await until(() => received('discord.com/api/webhooks/7').at(-1), 'die Meldung')
  const [embed] = post.body.embeds as { description: string }[]
  assert.equal(embed!.description, '[Headland\\](https://boese.example)')
  for (const entry of hooks) await bench.emi.call('DELETE', `settings/hooks/${entry.id}`)
})

test('über Discord nimmt niemand andere von der Whitelist', async () => {
  const { discord } = bench.services
  Object.assign(bench.panel.discord!.pace, { haste: 40, first: 60 })
  await bench.emi.call('PUT', 'discord', { token: BOT_TOKEN })
  const guild = discord.guild('Freunde', { roles: ['Spieler'], channels: ['minecraft'] })
  discord.emit('GUILD_CREATE', guild as never)
  await until(async () => (await bench.emi.get<DiscordInfo>('discord')).guilds.length === 1, 'der Discord-Server')
  const channel = discord.channel(guild, 'minecraft')
  await bench.emi.call('PUT', `discord/links/${id}`, {
    guild: guild.id,
    channel,
    chat: false,
    events: [],
    board: '',
    crew: [],
    chiefs: [],
    players: [discord.role(guild, 'Spieler')],
  } satisfies DiscordWish)
  await until(() => discord.orders.get(guild.id)?.some(({ name }) => name === 'join'), 'der Befehl')
  const lea = discord.person(guild, 'Lea', ['Spieler'])
  const join = async (name: string) => String((await discord.order(guild, channel, lea, 'join', { name })).data.content)

  await empty()
  await add(['Mia'])
  await join('Lea')
  assert.match(await join('Mia'), /stehst schon auf der Whitelist/)
  assert.deepEqual(await names(), ['Lea', 'Mia'], 'Lea behält ihren Platz')
  await join('Emily')
  assert.deepEqual(await names(), ['Emily', 'Mia'], 'Mia bleibt, denn sie kam nicht über Discord')

  await bench.emi.post(`servers/${id}/gate/expel`, { uuids: [idOf('Emily')] })
  assert.match(await join('Emily'), /von der Whitelist genommen/)
  await join('Lea')
  assert.deepEqual(await names(), ['Lea', 'Mia'])

  const roles = guild.members.find(({ user }) => user.id === lea.id)!
  roles.roles = []
  deaf.add('whitelist remove Lea').add('whitelist reload')
  await bench.panel.discord!.sweep()
  deaf.clear()
  assert.deepEqual(await names(), ['Mia'])
  await bench.emi.call('DELETE', 'discord')
  await empty()
})

test('Antworten, die kein JSON sind, und tote Adressen halten den Bot nicht auf', async () => {
  const realFetch = globalThis.fetch
  globalThis.fetch = () => Promise.resolve(new Response('<html>Bad Gateway</html>', { status: 502, statusText: 'Bad Gateway' }))
  const rest = createRest({ token: 'x', home: 'https://headland.example', version: '1.0.0' })
  await assert.rejects(rest.ask('GET', 'gateway/bot'), /Discord antwortet mit 502: Bad Gateway/)
  globalThis.fetch = realFetch

  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await once(wss, 'listening')
  const { port } = wss.address() as AddressInfo
  const heard: string[] = []
  wss.on('connection', (line) => {
    line.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 40_000 } }))
    line.on('message', (data) => {
      const { op } = JSON.parse(String(data)) as { op: number }
      heard.push(op === 2 ? 'neu' : String(op))
      if (op !== 2) return
      line.send('kein JSON')
      line.send(JSON.stringify({ op: 0, t: 'KAPUTT', s: 1, d: null }))
      const ready = { session_id: 'a', resume_gateway_url: 'ws://127.0.0.1:1' }
      line.send(JSON.stringify({ op: 0, t: 'READY', s: 2, d: ready }))
      if (heard.length === 1) setTimeout(() => line.close(4000), 20)
    })
  })
  const asked: string[] = []
  const gateway = openGateway({
    rest: {
      ask: <T>(_method: string, path: string) => {
        asked.push(path)
        return Promise.resolve({ url: `ws://127.0.0.1:${port}` } as T)
      },
      close: () => undefined,
    },
    token: 'x',
    intents: 1,
    presence: () => ({}),
    hear: (event) => {
      if (event === 'KAPUTT') throw new Error('kaputt')
    },
    tell: () => undefined,
    first: 10,
  })
  await until(() => heard.length === 2, 'die neue Sitzung')
  assert.deepEqual([heard, asked.length], [['neu', 'neu'], 2])
  gateway.close()
  for (const line of wss.clients) line.terminate()
  wss.close()
})
