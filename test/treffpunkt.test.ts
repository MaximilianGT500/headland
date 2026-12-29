import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createWorld } from '../server/demo/world.ts'
import { join } from 'node:path'
import { checkEndpoint, newVapid, passFor, seal } from '../server/push.ts'
import { mondayOf, tellWeek } from '../server/report.ts'
import { calendarOf, type Meeting, type MeetingDate, nextOf, NO_PAGE, type PublicPage, type PublicView, slugOf } from '../shared/meeting.ts'
import { readPixels } from '../shared/tiles.ts'
import type { MapInfo, PublicServer, PushDevice, ServerDetail, ServerSettings } from '../shared/types.ts'
import { newPhone, refusalOf } from './testserver/post.ts'
import { german, openBench, until, type Bench } from './werkzeug.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
let bench: Bench
let id = ''
let sent: string[] = []
before(async () => {
  bench = await openBench()
  await bench.emi.call('PUT', 'settings', { address: 'mc.example.com' })
  id = await bench.make({ name: 'Survival', port: 25_565 })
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

const change = async (patch: Partial<ServerSettings>) => {
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await bench.emi.call('PUT', `servers/${id}`, { ...settings, ...patch })
}
const open = (patch: Partial<PublicPage> = {}) => change({ page: { ...NO_PAGE, on: true, slug: 'survival', ...patch } })
const guest = () => bench.visitor()
const wish = (at: number, patch: object = {}) => ({
  title: 'Bauabend',
  text: 'Am Hafen',
  at,
  minutes: 120,
  weekly: false,
  remind: true,
  wake: false,
  ...patch,
})

test('ein wöchentlicher Termin bleibt bei seiner Uhrzeit', () => {
  const at = new Date(2026, 9, 18, 20, 0).getTime()
  const date = { at, minutes: 120, weekly: true }
  assert.equal(nextOf(date, at - DAY), at)
  assert.equal(nextOf(date, at + HOUR), at)
  const later = new Date(nextOf(date, at + 60 * DAY))
  assert.deepEqual([later.getDay(), later.getHours()], [0, 20])
  assert.ok(later.getTime() + 120 * MINUTE > at + 60 * DAY)
  assert.equal(nextOf({ ...date, weekly: false }, at + 60 * DAY), at)
  assert.equal(slugOf('Zahnräder & Größe 2'), 'zahnraeder-groesse-2')
})

test('der Kalender hält sich an das Format', () => {
  const next = Date.UTC(2026, 11, 31, 19)
  const now = Date.UTC(2026, 11, 1)
  const long = `Zeile eins\nZeile zwei; ${'ä'.repeat(60)}`
  const text = calendarOf(
    'Survival',
    'mc.example.com',
    [{ id: 'a1', title: 'Bauabend, groß', text: long, next, minutes: 90, weekly: true }],
    now,
    'Europe/Berlin',
  )
  const lines = text.split('\r\n')
  assert.ok(
    lines.every((line) => Buffer.byteLength(line) <= 75),
    String(lines.map((line) => Buffer.byteLength(line))),
  )
  assert.ok(text.replaceAll('\r\n ', '').includes('SUMMARY:Bauabend\\, groß\r\nDESCRIPTION:Zeile eins\\nZeile zwei\\; ää'))
  for (const line of [
    'DTSTART;TZID=Europe/Berlin:20261231T200000',
    'DTEND;TZID=Europe/Berlin:20261231T213000',
    'RRULE:FREQ=WEEKLY',
    'LOCATION:mc.example.com',
    'DTSTART:20271031T030000',
  ])
    assert.ok(lines.includes(line), line)
  const summer = lines.indexOf('DTSTART:20270328T020000')
  assert.deepEqual(lines.slice(summer - 1, summer + 4), [
    'BEGIN:DAYLIGHT',
    'DTSTART:20270328T020000',
    'TZOFFSETFROM:+0100',
    'TZOFFSETTO:+0200',
    'END:DAYLIGHT',
  ])
  const once = calendarOf('S', '', [{ id: 'b', title: 'Umzug', text: '', next, minutes: 60, weekly: false }], now, 'Europe/Berlin')
  assert.ok(once.includes('DTSTART:20261231T190000Z') && !once.includes('VTIMEZONE'))
  const fixed = calendarOf('S', '', [{ id: 'c', title: 'T', text: '', next, minutes: 60, weekly: true }], now, 'Asia/Tokyo')
  assert.ok(fixed.includes('TZOFFSETTO:+0900') && fixed.includes('DTSTART;TZID=Asia/Tokyo:20270101T040000'))
})

test('die öffentliche Seite zeigt nur, was freigegeben ist', async () => {
  await assert.rejects(guest().get('public/survival'), /gibt es nicht/)
  await assert.rejects(open({ slug: 'Große Welt' }), /./)
  await open({ text: 'Willkommen', requests: true, question: 'Wer bist du?' })
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  bench.panel.servers.send(id, 'testjoin Emi')
  await until(async () => (await bench.emi.get<ServerDetail>(`servers/${id}`)).online.includes('Emi'), 'Emi')
  const view = await guest().get<PublicView>('public/survival')
  assert.deepEqual(
    [view.name, view.address, view.online, view.players, view.text, view.map, view.requests, view.question],
    ['Survival', 'mc.example.com', 1, null, 'Willkommen', false, true, 'Wer bist du?'],
  )
  await change({ listed: 'names' })
  assert.deepEqual(
    (await guest().get<PublicView>('public/survival')).players!.map(({ name }) => name),
    ['Emi'],
  )
  assert.equal((await guest().get<PublicServer[]>('status'))[0]!.page, 'survival')
  await assert.rejects(guest().get('public/survival/map'), /gibt es nicht/)
  assert.equal((await guest().raw('GET', 'public/survival/map/world/minecraft:overworld/0.0')).status, 404)
  await assert.rejects(guest().get(`servers/${id}/public`), /./)
})

test('die öffentliche Karte verrät weder Spieler noch Seed', async () => {
  await createWorld(77)(join(bench.folderOf(id), 'world'), 'world', 3, Date.now(), ['overworld'])
  await bench.emi.post(`servers/${id}/places`, {
    title: 'Hafen',
    color: '#2f81f7',
    world: 'world',
    dimension: 'minecraft:overworld',
    x: 5,
    y: 70,
    z: 6,
  })
  await open({ map: true })
  const { info, places } = await guest().get<{ info: MapInfo; places: unknown[] }>('public/survival/map')
  assert.deepEqual([info.players, info.slime, info.finds, places], [[], null, false, []])
  await open({ map: true, places: true })
  assert.equal((await guest().get<{ places: unknown[] }>('public/survival/map')).places.length, 1)
  const tile = await guest().raw('GET', `public/survival/map/world/minecraft:overworld/0.0?at=1&v=${info.drawing}`)
  assert.equal(tile.headers.get('cache-control'), 'public, max-age=31536000')
  assert.ok((await readPixels(new Uint8Array(await tile.arrayBuffer()))).some((value) => value > 0))
  assert.equal((await guest().raw('GET', `public/survival/map/logs/minecraft:overworld/0.0`)).status, 404)
})

test('wer mitspielen will, meldet sich und kommt auf die Whitelist', async () => {
  await assert.rejects(guest().post('public/survival/requests', { name: 'Mia' }), /niemand melden/)
  await open({ requests: true })
  const mia = guest()
  await assert.rejects(mia.post('public/survival/requests', { name: 'Mia Meier' }), /./)
  await assert.rejects(mia.post('public/survival/requests', { name: 'Bot', mail: 'a@example.com' }), /./)
  await mia.post('public/survival/requests', { name: 'Mia', text: 'Ich baue gern' })
  await assert.rejects(mia.post('public/survival/requests', { name: 'mia' }), /schon eine Anfrage/)
  await mia.post('public/survival/requests', { name: 'Lea', text: '' })
  await assert.rejects(
    (async () => {
      for (let count = 0; count < 6; count++) await mia.post('public/survival/requests', { name: `Emily${count}` })
    })(),
    /viele Anfragen/,
  )
  const { requests } = await bench.emi.get<Meeting>(`servers/${id}/meeting`)
  const find = (name: string) => requests.find((entry) => entry.name === name)!
  assert.equal(find('Mia').text, 'Ich baue gern')
  sent = []
  await bench.emi.post(`servers/${id}/meeting/requests/${find('Mia').id}`, { yes: true })
  await bench.emi.post(`servers/${id}/meeting/requests/${find('Lea').id}`, { yes: false })
  assert.deepEqual(sent, ['whitelist add Mia'])
  await assert.rejects(bench.emi.post(`servers/${id}/meeting/requests/${find('Mia').id}`, { yes: false }), /schon entschieden/)
  const after = (await bench.emi.get<Meeting>(`servers/${id}/meeting`)).requests
  assert.deepEqual(
    ['Mia', 'Lea'].map((name) => after.find((entry) => entry.name === name)!.state),
    ['yes', 'no'],
  )
})

test('ein Termin meldet sich vorher im Spiel und startet den Server', async () => {
  const now = Date.now()
  const at = now + 3 * HOUR
  const date = await bench.emi.post<MeetingDate>(`servers/${id}/meeting/dates`, wish(at, { wake: true }))
  assert.equal((await guest().get<PublicView>('public/survival')).dates[0]!.title, 'Bauabend')
  const calendar = await (await guest().raw('GET', 'public/survival/dates.ics')).text()
  assert.match(calendar, /SUMMARY:Bauabend/)
  const { meetings } = bench.panel
  sent = []
  meetings.tick(at - 61 * MINUTE)
  assert.deepEqual(sent, [])
  meetings.tick(at - 60 * MINUTE)
  meetings.tick(at - 59 * MINUTE)
  assert.equal(sent.length, 1)
  assert.match(sent[0]!, /^tellraw @a .*Bauabend beginnt um .* in 60 Minuten/)
  meetings.tick(at - 14 * MINUTE)
  assert.match(sent[1]!, /in 15 Minuten/)
  meetings.tick(at + 1000)
  assert.ok(sent.some((line) => /^title @a title .*/.test(line)))
  assert.equal((await bench.emi.get<Meeting>(`servers/${id}/meeting`)).dates[0]!.id, date.id)

  await bench.emi.post(`servers/${id}/power`, { action: 'stop' })
  await bench.reach(id, 'stopped')
  const second = await bench.emi.post<MeetingDate>(`servers/${id}/meeting/dates`, wish(at + DAY, { wake: true, remind: false }))
  meetings.tick(at + DAY - 9 * MINUTE)
  await bench.reach(id, 'running')
  await bench.emi.call('PUT', `servers/${id}/meeting/dates/${second.id}`, wish(at + DAY, { title: 'Umzug' }))
  await bench.emi.call('DELETE', `servers/${id}/meeting/dates/${second.id}`)
  assert.equal((await bench.emi.get<Meeting>(`servers/${id}/meeting`)).dates.length, 1)
  await assert.rejects(bench.emi.post(`servers/${id}/meeting/dates`, wish(at, { title: '' })), /./)
  assert.deepEqual(bench.docker.refused, [])
})

test('die Verschlüsselung für den Browser stimmt mit dem Beispiel aus RFC 8291 überein', () => {
  const phone = newPhone('https://push.example', { private: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94', auth: 'BTBZMqHH6r4Tts7J_aSIgg' })
  assert.equal(phone.keys.p256dh, 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4')
  const sealed = seal(
    Buffer.from('When I grow up, I want to be a watermelon'),
    phone.keys,
    Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'),
    Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'),
  )
  assert.equal(
    sealed.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  )
  assert.equal(phone.open(sealed), 'When I grow up, I want to be a watermelon')
  const vapid = newVapid()
  const url = new URL('https://fcm.googleapis.com/fcm/send/abc')
  const headers = (contact: string) =>
    new Headers({ authorization: passFor(url.href, contact, vapid), 'content-encoding': 'aes128gcm', ttl: '60' })
  assert.equal(refusalOf(url, headers('https://example.com'), vapid.publicKey), null)
  assert.equal(refusalOf(new URL('https://web.push.apple.com/x'), headers('https://example.com'), vapid.publicKey), 403)
  for (const bad of [
    'http://fcm.googleapis.com/x',
    'https://127.0.0.1/x',
    'https://fcm.googleapis.com.example.com/x',
    'https://fcm.googleapis.com:8443/x',
  ])
    assert.throws(() => checkEndpoint(bad), bad)
})

test('Meldungen landen verschlüsselt auf dem Handy, aber nur, was man sehen darf', async () => {
  const phone = newPhone('https://fcm.googleapis.com/fcm/send/emi-abcdefghijklmnopqrstuvwx')
  const { key } = await bench.emi.get<{ key: string; devices: PushDevice[] }>('account/push')
  const got: { title: string; text: string; to: string }[] = []
  let answer = 201
  bench.services.post = (url, body, headers) => {
    const refused = refusalOf(url, headers, key)
    if (refused) return new Response('', { status: refused })
    if (answer < 400) got.push(JSON.parse(phone.open(body)) as (typeof got)[number])
    return new Response('', { status: answer })
  }
  const { id: device } = await bench.emi.post<{ id: string }>('account/push', {
    endpoint: phone.endpoint,
    keys: phone.keys,
    agent: 'Test',
    events: ['crash', 'date', 'request'],
    servers: [],
  })
  await bench.emi.post(`account/push/${device}/test`)
  assert.equal(got[0]!.title, 'Headland ist verbunden')
  bench.panel.servers.send(id, 'testcrash')
  await until(() => got.some(({ title }) => /ist abgestürzt/.test(title)), 'die Meldung')
  assert.equal(got.at(-1)!.to, `/server/${id}`)
  await assert.rejects(
    bench.emi.post('account/push', { endpoint: 'https://127.0.0.1/x', keys: phone.keys, agent: '', events: [], servers: [] }),
    /kennt Headland nicht/,
  )

  await bench.emi.post('users', { name: 'Lea', password: 'geheim-genug-2', admin: false, servers: [] })
  const lea = bench.visitor()
  await lea.post('session', { name: 'Lea', password: 'geheim-genug-2' })
  await lea.post('account/push', {
    endpoint: `${phone.endpoint}-lea-00000000000000000000`,
    keys: phone.keys,
    agent: '',
    events: ['crash'],
    servers: [],
  })
  const before = got.length
  await bench.panel.pushes.tell({ event: 'crash', server: { id, name: 'Survival' }, title: 'Absturz', text: '' })
  assert.equal(got.length, before + 1)
  answer = 410
  await bench.panel.pushes.tell({ event: 'crash', server: { id, name: 'Survival' }, title: 'Absturz', text: '' })
  assert.deepEqual((await bench.emi.get<{ devices: PushDevice[] }>('account/push')).devices, [])
})

test('der Wochenbericht zählt nur die letzte Woche', () => {
  const { reports, db } = bench.panel
  const monday = mondayOf(new Date(2026, 11, 30, 15).getTime())
  assert.deepEqual([new Date(monday).getDay(), new Date(monday).getHours()], [1, 0])
  const from = monday - 7 * DAY
  const [person] = db.all<{ uuid: string }>("SELECT uuid FROM players WHERE server_id = ? AND name = 'Emi'", id)
  db.run('DELETE FROM visits WHERE server_id = ?', id)
  for (const [start, end] of [
    [from - 2 * HOUR, from + HOUR],
    [from + DAY, from + DAY + 3 * HOUR],
    [monday - HOUR, monday + 5 * HOUR],
  ] as const)
    db.run('INSERT INTO visits (server_id, uuid, joined_at, left_at) VALUES (?, ?, ?, ?)', id, person!.uuid, start, end)
  const week = reports.weekOf(id, from, monday)!
  assert.deepEqual(week.people, [{ name: 'Emi', hours: 5 }])
  assert.equal(
    german(
      tellWeek({
        people: [
          { name: 'Emi', hours: 5.26 },
          { name: 'Mia', hours: 2 },
        ],
        fresh: ['Mia'],
        crashes: 1,
        most: 2,
      }),
    ),
    '2 Personen spielten zusammen 7,3 Stunden. Am längsten: Emi mit 5,3 Stunden. Gleichzeitig waren es bis zu 2. Neu dabei: Mia. Der Server ist einmal abgestürzt.',
  )
  assert.equal(reports.weekOf(id, from - 90 * DAY, from - 80 * DAY), null)
})
