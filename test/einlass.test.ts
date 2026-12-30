import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { createApp } from '../server/app.ts'
import { readSignal } from '../server/console.ts'
import { offlineUuid } from '../server/players.ts'
import {
  freshCode,
  type GateKey,
  type GateRules,
  type GateState,
  idleOut,
  type KeyResult,
  type KeyView,
  NO_GATE,
  outAt,
  tidyCode,
  troubleOf,
} from '../shared/gate.ts'
import { NO_PAGE } from '../shared/meeting.ts'
import type { ServerDetail } from '../shared/types.ts'
import { idOf } from '../server/demo/people.ts'
import { openBench, PASSWORD, until, type Bench } from './werkzeug.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
let bench: Bench
let id = ''
const sent: string[] = []
before(async () => {
  bench = await openBench()
  await bench.emi.call('PUT', 'settings', { address: 'mc.example.com' })
  id = await bench.make({ name: 'Survival', port: 25_565, whitelist: true })
  const { servers } = bench.panel
  const { send, ask } = servers
  servers.send = (server, command) => {
    sent.push(command)
    send(server, command)
  }
  servers.ask = (server, command, ...rest) => {
    sent.push(...[command].flat())
    return ask(server, command, ...rest)
  }
})
after(() => bench.close())

const state = (server = id) => bench.emi.get<GateState>(`servers/${server}/gate`)
const names = async (server = id) => (await state(server)).guests.map(({ name }) => name).sort()
const listed = async (server = id) =>
  (JSON.parse(await readFile(join(bench.panel.servers.folderOf(server), 'whitelist.json'), 'utf8').catch(() => '[]')) as { name: string }[])
    .map(({ name }) => name)
    .sort()
const rules = (patch: Partial<GateRules>, server = id) => bench.emi.call('PUT', `servers/${server}/gate/rules`, { ...NO_GATE, ...patch })
const add = (list: string[], more: object = {}, server = id) => bench.emi.post(`servers/${server}/gate/guests`, { names: list, ...more })
const empty = async (server = id) => {
  const { guests } = await state(server)
  if (guests.length > 0) await bench.emi.post(`servers/${server}/gate/expel`, { uuids: guests.map(({ uuid }) => uuid) })
}
const keyWish = (patch: object = {}) => ({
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
const newKey = async (patch: object = {}) => (await bench.emi.post<GateKey[]>(`servers/${id}/keys`, keyWish(patch)))[0]!
const redeem = (code: string, name: string, more: object = {}) => bench.visitor().post<KeyResult>(`doors/${code}`, { name, ...more })
const start = async (server = id) => {
  if ((await bench.emi.get<ServerDetail>(`servers/${server}`)).state === 'running') return
  await bench.emi.post(`servers/${server}/power`, { action: 'start' })
  await bench.reach(server, 'running')
}
const stop = async (server = id) => {
  if ((await bench.emi.get<ServerDetail>(`servers/${server}`)).state === 'stopped') return
  await bench.emi.post(`servers/${server}/power`, { action: 'stop' })
  await bench.reach(server, 'stopped')
}
const later = (time: number) => bench.panel.gate.tick(Date.now() + time)

test('das Protokoll verrät, wer abgewiesen wurde', () => {
  const nobody = () => false
  assert.deepEqual(
    readSignal('[19:04:27] [Server thread/INFO]: Disconnecting Mia (/203.0.113.9:37536): You are not white-listed on this server!', nobody),
    {
      kind: 'refused',
      player: 'Mia',
      uuid: null,
      ip: '203.0.113.9',
    },
  )
  assert.deepEqual(
    readSignal(
      '[04:34:25] [Server thread/INFO]: Disconnecting com.mojang.authlib.GameProfile@3557a2f2[id=ca5bfccc-f243-45e0-b53e-ad2096062435,name=Lea_Y,properties={textures=[com.mojang.authlib.properties.Property@68c9705c]},legacy=false] (/203.0.113.9:50442): You are not white-listed on this server!',
      nobody,
    ),
    { kind: 'refused', player: 'Lea_Y', uuid: 'ca5bfccc-f243-45e0-b53e-ad2096062435', ip: '203.0.113.9' },
  )
  assert.equal(readSignal('[04:34:25] [Server thread/INFO]: <Mia> Disconnecting Lea (/1.1.1.1:1): nein', nobody)?.kind, 'chat')
  assert.equal(offlineUuid('Notch'), 'b50ad385-829d-3141-a216-7e7d7539ba7f')
})

test('Schlüssel und Fristen rechnen richtig', () => {
  const now = Date.now()
  const guest = {
    uuid: '',
    name: 'Mia',
    how: 'panel' as const,
    by: '',
    at: 0,
    until: null,
    kept: false,
    away: null,
    note: '',
    online: false,
    op: false,
    lastAt: now - 5 * HOUR,
    seconds: 0,
    idle: 5 * HOUR,
    friends: 0,
    daily: null,
    today: 0,
  }
  const idle = { ...NO_GATE.idle, on: true, hours: 24, fresh: 6 }
  assert.equal(idleOut(guest, idle, now), now + 19 * HOUR)
  assert.equal(idleOut({ ...guest, lastAt: null }, idle, now), now + HOUR)
  assert.equal(idleOut({ ...guest, kept: true }, idle, now), null)
  assert.equal(idleOut({ ...guest, op: true }, idle, now), null)
  assert.equal(idleOut({ ...guest, seconds: 40 * 3600 }, { ...idle, spare: 40 }, now), null)
  assert.deepEqual(outAt({ ...guest, until: now + HOUR }, { idle }, now), { at: now + HOUR, why: 'until' })
  assert.deepEqual(outAt(guest, { idle }, now), { at: now + 19 * HOUR, why: 'idle' })
  assert.equal(outAt(guest, { idle: { ...idle, on: false } }, now), null)
  assert.match(
    freshCode(() => 0),
    /^AAAA-AAAA-AAAA$/,
  )
  assert.equal(tidyCode(' sommer 26 '), 'SOMMER-26')
  const used = [{ name: 'Mia', uuid: '', at: 0, way: 'web' as const }]
  assert.equal(troubleOf({ off: false, until: null, uses: 1, used }, now), 'empty')
  assert.equal(troubleOf({ off: false, until: null, uses: 0, used }, now), null)
  assert.equal(troubleOf({ off: false, until: now - 1, uses: 0, used }, now), 'late')
})

test('wer eingetragen wird, steht mit Herkunft in der Liste', async () => {
  await add(['Mia', 'lea'], { note: 'vom Treffen' })
  assert.deepEqual(await listed(), ['Lea', 'Mia'])
  const { guests, on, log } = await state()
  assert.equal(on, true)
  assert.deepEqual(guests.map(({ name, how, by, note }) => [name, how, by, note]).sort(), [
    ['Lea', 'panel', 'Emi', 'vom Treffen'],
    ['Mia', 'panel', 'Emi', 'vom Treffen'],
  ])
  assert.deepEqual(
    log.slice(0, 2).map(({ what }) => what),
    ['in', 'in'],
  )
  await assert.rejects(add(['Gibtsnicht']), /gibt es nicht/)
  const file = join(bench.panel.servers.folderOf(id), 'whitelist.json')
  const list = JSON.parse(await readFile(file, 'utf8')) as { uuid: string; name: string }[]
  await writeFile(file, JSON.stringify([...list.filter(({ name }) => name !== 'Lea'), { uuid: idOf('Emily'), name: 'Emily' }]))
  const next = await state()
  assert.deepEqual(next.guests.map(({ name, how }) => [name, how]).sort(), [
    ['Emily', 'game'],
    ['Mia', 'panel'],
  ])
  assert.deepEqual(
    next.log
      .slice(0, 2)
      .map(({ what, name }) => `${what} ${name}`)
      .sort(),
    ['in Emily', 'out Lea'],
  )
  await writeFile(file, 'kaputt')
  assert.equal((await state()).guests.length, 2)
  await writeFile(file, JSON.stringify(list))
  await empty()
  assert.deepEqual(await listed(), [])
})

test('ein Schlüssel bringt direkt auf die Whitelist', async () => {
  const key = await newKey({ uses: 2, stay: 48 })
  assert.match(key.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  const view = await bench.visitor().get<KeyView>(`doors/${key.code.toLowerCase()}`)
  assert.deepEqual(
    [view.title, view.left, view.stay, view.doors[0]?.name, view.doors[0]?.address],
    ['Sommer', 2, 48, 'Survival', 'mc.example.com'],
  )
  const { doors, name } = await redeem(key.code, 'mia')
  assert.equal(name, 'Mia')
  assert.equal(doors[0]?.entrance, 'in')
  const [guest] = (await state()).guests
  assert.deepEqual([guest?.name, guest?.how, guest?.by], ['Mia', 'key', 'Sommer'])
  assert.ok(Math.abs(guest!.until! - Date.now() - 48 * HOUR) < 60_000)
  await redeem(key.code, 'Mia')
  assert.equal((await bench.emi.get<GateKey[]>(`servers/${id}/keys`))[0]?.used.length, 1, 'noch einmal zählt nicht')
  await redeem(key.code, 'Lea')
  await assert.rejects(redeem(key.code, 'Emily'), /schon aufgebraucht/)
  await assert.rejects(redeem('ABCD-ABCD-ABCD', 'Emily'), /gibt es nicht/)
  await bench.emi.call('PUT', `servers/${id}/keys/${key.id}/on`, { on: false })
  await assert.rejects(redeem(key.code, 'Mia'), /ausgeschaltet/)
  await bench.emi.call('DELETE', `servers/${id}/keys/${key.id}`)
  assert.deepEqual(await bench.emi.get(`servers/${id}/keys`), [])
  await empty()
})

test('ein Schlüssel kann eigenen Text, Namen und Regeln haben', async () => {
  const own = await newKey({ code: 'hafen 26', name: 'Lea' })
  assert.equal(own.code, 'HAFEN-26')
  await assert.rejects(newKey({ code: 'HAFEN-26' }), /schon vergeben/)
  await assert.rejects(newKey({ code: 'kurz' }), /6 bis 32/)
  await assert.rejects(redeem('hafen-26', 'Mia'), /für jemand anderen/)
  await rules({ text: 'Sei nett.' })
  assert.equal((await bench.visitor().get<KeyView>('doors/HAFEN-26')).text, 'Sei nett.')
  await assert.rejects(redeem('hafen-26', 'Lea'), /Stimm zuerst den Regeln zu/)
  await redeem('hafen-26', 'Lea', { agreed: true })
  assert.deepEqual(await names(), ['Lea'])
  await bench.emi.post(`servers/${id}/players`, { action: 'disallow', name: 'Lea', reason: '' })
  await assert.rejects(redeem('hafen-26', 'Lea', { agreed: true }), /von der Whitelist genommen/)
  await rules({})
  const many = await bench.emi.post<GateKey[]>(`servers/${id}/keys`, { ...keyWish({ uses: 1 }), count: 5 })
  assert.equal(new Set(many.map(({ code }) => code)).size, 5)
  for (const { id: key } of await bench.emi.get<GateKey[]>(`servers/${id}/keys`))
    await bench.emi.call('DELETE', `servers/${id}/keys/${key}`)
})

test('zwei gleichzeitig: ein Schlüssel für einen gilt nur einmal', async () => {
  const key = await newKey({ uses: 1 })
  const results = await Promise.allSettled([redeem(key.code, 'Mia'), redeem(key.code, 'Lea')])
  assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1)
  assert.equal((await names()).length, 1)
  await bench.emi.call('DELETE', `servers/${id}/keys/${key.id}`)
  await empty()
})

test('ein Schlüssel gilt für mehrere Server, auf Wunsch mit Kit und Befehlen', async () => {
  const other = await bench.make({ name: 'Kreativ', port: 25_570, whitelist: true })
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await bench.emi.call('PUT', `servers/${id}`, {
    ...settings,
    kits: [
      { id: 'k1k1k1k1', name: 'Start', items: [{ item: 'bread', count: 3, name: '', charms: [] }], open: false, first: false, wait: 0 },
    ],
  })
  const key = await newKey({ servers: [id, other], kit: 'start', commands: 'say Willkommen {player}' })
  const { doors } = await redeem(key.code, 'Mia')
  assert.deepEqual(doors.map(({ name, entrance }) => [name, entrance]).sort(), [
    ['Kreativ', 'in'],
    ['Survival', 'in'],
  ])
  assert.deepEqual(await listed(other), ['Mia'])
  await start()
  bench.panel.servers.send(id, 'testjoin Mia')
  await until(() => sent.includes('say Willkommen Mia'), 'der Befehl zum ersten Besuch', 9000)
  assert.ok(sent.some((line) => line.startsWith('give Mia minecraft:bread')))
  await stop()
  await bench.emi.call('DELETE', `servers/${id}/keys/${key.id}`)
  await empty()
})

test('wer zu lange nicht da war, fliegt raus, und kommt beim Anklopfen wieder rein', async () => {
  await rules({ idle: { on: true, hours: 48, fresh: 12, spare: 0, warn: 6, back: true } })
  await add(['Mia', 'Lea', 'Emily'])
  await start()
  bench.panel.servers.send(id, 'testjoin Lea')
  await until(async () => (await state()).guests.some(({ name, online }) => name === 'Lea' && online), 'Lea')
  const mia = (await state()).guests.find(({ name }) => name === 'Mia')!
  await bench.emi.call('PUT', `servers/${id}/gate/guests/${mia.uuid}`, { kept: true })
  const told: string[] = []
  const { listen } = bench.panel.notify
  listen(({ event, title, text }) => event === 'gate' && told.push(`${title}: ${text}`))
  await bench.panel.gate.tick(Date.now())
  bench.panel.db.run('UPDATE gates SET ticked = ?', Date.now() + 7 * HOUR)
  await later(7 * HOUR)
  assert.match(told.join(), /Bald nicht mehr/)
  assert.deepEqual(await names(), ['Emily', 'Lea', 'Mia'])
  bench.panel.db.run('UPDATE gates SET ticked = ?', Date.now() + 13 * HOUR)
  await later(13 * HOUR)
  assert.deepEqual(await listed(), ['Lea', 'Mia'], 'Emily kam nie, Mia ist geschützt, Lea spielt')
  assert.match(told.at(-1)!, /Zu lange nicht da: .*Emily/)
  bench.panel.servers.send(id, 'testrefuse Emily')
  await until(async () => (await state()).guests.some(({ name, how }) => name === 'Emily' && how === 'back'), 'Emily zurück')
  assert.match(told.at(-1)!, /Emily ist zurück/)
  await rules({})
  listen(() => undefined)
  await stop()
  await empty()
})

test('Zeiten, in denen der Server aus war, zählen nicht', async () => {
  await rules({ idle: { on: true, hours: 10, fresh: 0, spare: 0, warn: 0, back: false } })
  await add(['Mia'])
  await bench.panel.gate.tick(Date.now())
  await later(30 * HOUR)
  assert.deepEqual(await listed(), ['Mia'])
  assert.ok((await state()).guests[0]!.idle < HOUR)
  await rules({})
  await empty()
})

test('ein Gast mit Ablauf fliegt pünktlich raus, auch mitten im Spiel', async () => {
  await start()
  await add(['Mia'], { until: Date.now() + 8 * 60_000 })
  bench.panel.servers.send(id, 'testjoin Mia')
  await until(async () => (await state()).guests[0]?.online, 'Mia')
  await later(0)
  await until(() => sent.some((line) => /Dein Zugang endet in 8 Minuten/.test(line)), 'der Hinweis')
  await later(9 * 60_000)
  assert.deepEqual(await listed(), [])
  await until(() => sent.some((line) => line.startsWith('kick Mia ')), 'der Rauswurf')
  assert.equal((await state()).log[0]?.what, 'over')
  await stop()
})

test('Plätze sind begrenzt, und die Warteliste rückt nach', async () => {
  await rules({ places: 1 })
  await add(['Mia'])
  const key = await newKey()
  assert.equal((await redeem(key.code, 'Lea')).doors[0]?.entrance, 'waiting')
  assert.deepEqual(
    (await state()).waiting.map(({ name, by }) => [name, by]),
    [['Lea', 'Sommer']],
  )
  await empty()
  assert.deepEqual(await listed(), ['Lea'])
  assert.deepEqual((await state()).waiting, [])
  assert.equal((await state()).guests[0]?.how, 'queue')
  await redeem(key.code, 'Mia')
  const [waiting] = (await state()).waiting
  await bench.emi.post(`servers/${id}/gate/queue/${waiting!.id}`, { yes: true })
  assert.deepEqual(await listed(), ['Lea', 'Mia'], 'von Hand geht es über die Grenze')
  await rules({ places: 2, queue: false })
  await assert.rejects(redeem(key.code, 'Emily'), /kein Platz mehr frei/)
  await rules({})
  await bench.emi.call('DELETE', `servers/${id}/keys/${key.id}`)
  await empty()
})

test('Anklopfen steht im Panel, einmal am Tag, und lässt sich abschalten', async () => {
  await start()
  const told: string[] = []
  bench.panel.notify.listen(({ event, title, ref }) => event === 'knock' && told.push(`${title} ${ref}`))
  for (let round = 0; round < 3; round++) bench.panel.servers.send(id, 'testrefuse Emily')
  await until(async () => (await state()).knocks[0]?.count === 3, 'drei Versuche')
  assert.deepEqual(told, ['Emily wollte auf Survival Emily'])
  await bench.emi.call('PUT', `servers/${id}/gate/knocks`, { name: 'Emily', quiet: true })
  assert.equal((await state()).knocks[0]?.quiet, true)
  await add(['Emily'], { how: 'knock' })
  const { knocks, guests } = await state()
  assert.deepEqual([knocks.length, guests[0]?.how], [0, 'knock'])
  bench.panel.servers.send(id, 'testrefuse Emily')
  bench.panel.servers.send(id, 'testline fertig')
  await until(() => sent.includes('testline fertig'), 'das Ende')
  assert.equal((await state()).knocks.length, 0, 'wer auf der Liste steht, klopft nicht an')
  bench.panel.notify.listen(() => undefined)
  await stop()
  await empty()
})

test('Spieler laden im Chat Freunde ein und melden sich ab', async () => {
  await rules({ friends: { on: true, each: 1, after: 0, stay: 24 }, idle: { ...NO_GATE.idle, on: true } })
  await add(['Mia'])
  await start()
  bench.panel.servers.send(id, 'testjoin Mia')
  await until(async () => (await state()).guests[0]?.online, 'Mia')
  bench.panel.servers.send(id, 'testchat Mia !einladen Lea')
  await until(async () => (await state()).guests.some(({ name }) => name === 'Lea'), 'Lea')
  const lea = (await state()).guests.find(({ name }) => name === 'Lea')!
  assert.deepEqual([lea.how, lea.by, (await state()).guests.find(({ name }) => name === 'Mia')?.friends], ['friend', 'Mia', 1])
  assert.ok(Math.abs(lea.until! - Date.now() - DAY) < 60_000)
  bench.panel.servers.send(id, 'testchat Mia !invite Emily')
  await until(() => sent.some((line) => /mehr geht gerade nicht/.test(line)), 'die Grenze')
  bench.panel.servers.send(id, 'testchat Mia !away 14')
  await until(async () => (await state()).guests.some(({ name, away }) => name === 'Mia' && away !== null), 'die Abmeldung')
  await rules({})
  await stop()
  await empty()
})

test('die Spielzeit am Tag ist begrenzt, für alle oder für einzelne', async () => {
  await empty()
  await add(['Lea', 'Mia'])
  await rules({ daily: 60 })
  await start()
  const { db, gate, servers } = bench.panel
  const noon = new Date().setHours(12, 0, 0, 0)
  const MINUTE = 60_000
  const since = (name: string, at: number) =>
    db.run('UPDATE visits SET joined_at = ? WHERE server_id = ? AND uuid = ? AND left_at IS NULL', at, id, idOf(name))
  for (const name of ['Lea', 'Mia']) {
    servers.send(id, `testjoin ${name}`)
    await until(() => servers.need(id).online.has(name), name)
    db.run('DELETE FROM visits WHERE server_id = ? AND uuid = ? AND left_at IS NOT NULL', id, idOf(name))
    since(name, noon - 52 * MINUTE)
  }
  const lea = (await state()).guests.find(({ name }) => name === 'Lea')!
  await bench.emi.call('PUT', `servers/${id}/gate/guests/${lea.uuid}`, { daily: 0 })
  sent.length = 0
  const told = () => sent.filter((command) => /^(?:tellraw|kick)/.test(command))
  await gate.tick(noon)
  assert.equal(told().length, 1, told().join(' | '))
  assert.match(told()[0]!, /^tellraw Mia .*noch 8 Minuten spielen/)
  await gate.tick(noon + MINUTE)
  assert.equal(told().length, 1, 'nicht jede Minute')
  await gate.tick(noon + 7.5 * MINUTE)
  assert.match(told()[1]!, /noch 1 Minute spielen/)
  await gate.tick(noon + 9 * MINUTE)
  assert.match(told()[2]!, /^kick Mia Deine Spielzeit für heute ist um/)
  assert.ok(!told().some((command) => command.includes('Lea')))
  assert.equal((await state()).guests.find(({ name }) => name === 'Lea')!.daily, 0)
  await rules({})
  servers.send(id, 'testleave Lea')
  await until(() => !servers.need(id).online.has('Lea'), 'der Abschied')
  await empty()
})

test('an einem Tag der offenen Tür darf jeder rein, und wer kommt, darf bleiben', async () => {
  await start()
  await bench.emi.post(`servers/${id}/gate/open`, { hours: 2, stay: true })
  assert.deepEqual([(await state()).on, (await state()).door?.stay], [false, true])
  bench.panel.servers.send(id, 'testjoin Lea')
  await until(async () => (await state()).guests.some(({ name }) => name === 'Lea'), 'Lea auf der Liste', 9000)
  await later(3 * HOUR)
  const { on, door, guests, log } = await state()
  assert.deepEqual([on, door, guests[0]?.how, log[0]?.what], [true, null, 'door', 'shut'])
  await bench.emi.post(`servers/${id}/gate/open`, { hours: 2, stay: false })
  await bench.emi.call('PUT', `servers/${id}/whitelist`, { on: true })
  assert.equal((await state()).door, null)
  await stop()
  await empty()
})

test('nur wer darf, legt Schlüssel mit Befehlen an', async () => {
  const servers = [{ id, level: 'view', areas: ['players'] }]
  const { code } = await bench.emi.post<{ code: string }>('users/invites', { admin: false, servers, days: 7 })
  const mia = bench.visitor()
  await mia.post('invites/accept', { code, name: 'Mia', password: PASSWORD })
  await mia.post(`servers/${id}/keys`, keyWish())
  await assert.rejects(mia.post(`servers/${id}/keys`, keyWish({ commands: 'op Mia' })), /fehlt dir das Recht/)
  await assert.rejects(
    mia.post(`servers/${id}/gate/admit`, { name: 'Lea', by: 'x', gift: { kit: '', commands: 'op Lea' } }),
    /fehlt dir das Recht/,
  )
  const other = (await bench.emi.get<{ id: string; name: string }[]>('servers')).find(({ name }) => name === 'Kreativ')!
  await assert.rejects(mia.post(`servers/${id}/keys`, keyWish({ servers: [id, other.id] })), /gibt es nicht/)
  await bench.emi.post(`servers/${id}/keys`, keyWish({ title: 'Mit Befehl', commands: 'op {player}' }))
  const seen = await mia.get<GateKey[]>(`servers/${id}/keys`)
  assert.ok(seen.every(({ commands }) => commands === ''))
})

test('Bedrock-Spieler kommen mit ihrem Punkt auf die Liste, ob der Server läuft oder nicht', async () => {
  await rules({})
  await empty()
  await stop()
  const { done } = await bench.emi.post<{ done: string[] }>(`servers/${id}/gate/guests`, { names: ['.EmiAmHandy'] })
  assert.deepEqual(done, ['.EmiAmHandy'])
  const list = async () =>
    JSON.parse(await readFile(join(bench.panel.servers.folderOf(id), 'whitelist.json'), 'utf8')) as { uuid: string; name: string }[]
  assert.deepEqual(await list(), [{ uuid: '00000000-0000-0000-0009-01f6aa10b2c4', name: '.EmiAmHandy' }])
  await start()
  sent.length = 0
  const { code } = await newKey()
  const { name } = await redeem(code, '.Mia_Tablet')
  assert.equal(name, '.Mia_Tablet')
  assert.deepEqual((await list())[1], { uuid: '00000000-0000-0000-0009-01f64c1b7a32', name: '.Mia_Tablet' })
  assert.ok(sent.includes('whitelist reload') && !sent.some((command) => command.startsWith('whitelist add')), sent.join(' | '))
  const { guests } = await state()
  await bench.emi.post(`servers/${id}/gate/expel`, { uuids: guests.map(({ uuid }) => uuid) })
  assert.deepEqual(await list(), [])
  await assert.rejects(redeem(code, '.Gibtsnicht'), /gibt es nicht/)
  bench.services.shyGeyser = true
  await assert.rejects(redeem(code, '.NieGesehen'), /Geyser kennt .NieGesehen noch nicht/)
  bench.services.shyGeyser = false
})

test('beim Teilen zeigt der Link, wohin er führt', async () => {
  const web = join(bench.config.folders.temp, 'oberflaeche')
  await mkdir(web, { recursive: true })
  await writeFile(join(web, 'index.html'), '<html lang="de"><head><title>Headland</title></head><body><div id="root"></div></body></html>')
  const app = createApp(bench.panel, web)
  const { code } = await newKey({ title: 'Fest' })
  const look = async (path: string, agent: string) =>
    (await app.request(path, { headers: { 'user-agent': agent, host: 'panel.example.com', 'x-forwarded-proto': 'https' } })).text()
  const page = await look(`/k/${code}`, 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)')
  assert.ok(page.includes('<title>Einladung auf Survival</title>'), page)
  assert.ok(page.includes('<meta property="og:title" content="Einladung auf Survival" />'))
  assert.match(page, /og:description" content="Emi lädt dich ein\./)
  assert.ok(page.includes(`<meta property="og:url" content="https://panel.example.com/k/${code}" />`))
  assert.ok(!(await look(`/k/${code}`, 'Mozilla/5.0 (Windows NT 10.0) Firefox/146.0')).includes('og:title'))
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await bench.emi.call('PUT', `servers/${id}`, { ...settings, name: 'Haus "am" See', page: { ...NO_PAGE, on: true, slug: 'haus' } })
  const home = await look('/s/haus', 'WhatsApp/2.23.20.0')
  assert.ok(home.includes('<meta property="og:title" content="Haus &#34;am&#34; See" />'), home)
  assert.match(home, /og:description" content="Paper 26\.4\.1[^"]*Adresse: mc\.example\.com/)
  assert.ok(!(await look('/s/gibtsnicht', 'WhatsApp/2.23.20.0')).includes('og:title'))
})

test('wer Codes errät oder einen Schlüssel ausreizt, wird ausgebremst', async () => {
  await rules({})
  await empty()
  const { code } = await newKey()
  let entered = 0
  await assert.rejects(async () => {
    for (; entered <= 30; entered++) await redeem(code, 'Lea')
  }, /viele Anfragen/)
  assert.ok(entered > 5 && entered <= 30, String(entered))
  assert.equal((await bench.visitor().get<KeyView>(`doors/${code}`)).doors.length, 1)
  for (let wrong = 0; wrong < 10; wrong++) await bench.visitor().raw('GET', `doors/FALSCH-${wrong}`)
  await assert.rejects(bench.visitor().get(`doors/${code}`), /viele falsche Schlüssel/)
})
