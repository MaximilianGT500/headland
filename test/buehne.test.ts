import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { marksOf } from '../server/greeter.ts'
import { heightIn, heightsOf } from '../server/anvil.ts'
import { encodePng } from '../server/png.ts'
import { nbtOf, tag } from '../server/demo/region.ts'
import { spotsIn } from '../server/places.ts'
import { readNbt } from '../server/nbt.ts'
import { reviewOf, rhythmOf } from '../server/review.ts'
import { announceCommands, centered, colorAt, componentOf, faded, lettersOf, nearest, widthOf, type Announcement } from '../shared/stage.ts'
import type { Place, PlacesState, PollsState, Review, Rhythm, ServerDetail, ServerSettings } from '../shared/types.ts'
import { german, openBench, until, type Bench } from './werkzeug.ts'

const EMI = '11111111-2222-4333-8444-555555555555'
const wish = (patch: Partial<Announcement> = {}): Announcement => ({
  way: 'chat',
  text: 'Hallo',
  under: '',
  colors: ['#ff0000'],
  bold: false,
  italic: false,
  seconds: 5,
  bar: 'red',
  ...patch,
})

let bench: Bench
let id = ''
let sent: string[] = []
before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Bühne', port: 28_575 })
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
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  servers.send(id, 'testjoin Emi')
  await until(async () => (await bench.emi.get<ServerDetail>(`servers/${id}`)).online.includes('Emi'), 'Emi')
})
after(() => bench.close())

const change = async (patch: Partial<ServerSettings>) => {
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await bench.emi.call('PUT', `servers/${id}`, { ...settings, ...patch })
}

test('ein Verlauf färbt jedes Zeichen und bleibt gültiges JSON', () => {
  assert.equal(colorAt(['#000000', '#ffffff'], 0.5), '#808080')
  assert.deepEqual(lettersOf('ab', ['#ff0000', '#0000ff']), [
    { text: 'a', color: '#ff0000' },
    { text: 'b', color: '#0000ff' },
  ])
  assert.deepEqual(lettersOf('a b', ['#ff0000']), [{ text: 'a b', color: '#ff0000' }])
  assert.equal(nearest('#fe5250'), 'red')
  assert.deepEqual(JSON.parse(componentOf(lettersOf('„"\\', ['#ffffff']), { bold: true })), {
    text: '',
    bold: true,
    extra: [{ text: '„"\\', color: '#ffffff' }],
  })
})

test('eine Ansage wird zu den richtigen Befehlen', () => {
  assert.deepEqual(announceCommands(wish({ way: 'title', under: 'Gleich' }), '@a', true), [
    'title @a times 10 100 20',
    'title @a subtitle {"text":"","extra":[{"text":"Gleich","color":"white"}]}',
    'title @a title {"text":"","extra":[{"text":"Hallo","color":"#ff0000"}]}',
  ])
  assert.equal(
    announceCommands(wish({ way: 'actionbar' }), 'Emi', false)[0],
    'title Emi actionbar {"text":"","extra":[{"text":"Hallo","color":"dark_red"}]}',
  )
  assert.equal(announceCommands(wish({ text: 'eins\nzwei' }), '@a', true).length, 2)
  assert.doesNotMatch(announceCommands(wish({ text: 'a\u0007b§c' }), '@a', true)[0]!, /\u0007|§/)
})

test('ein Balken läuft ab und verschwindet wieder', async () => {
  sent = []
  await bench.emi.post(`servers/${id}/announce`, { announce: wish({ way: 'bossbar', seconds: 2 }) })
  assert.ok(sent.some((line) => line === 'bossbar set headland:ansage max 2'))
  await until(() => sent.includes('bossbar remove headland:ansage'), 'das Ende des Balkens')
  assert.ok(sent.includes('execute store result bossbar headland:ansage value run data get storage headland:zahl eins 1'))
  assert.ok(!bench.docker.of(id)!.heard.some((line) => line.includes('changed value to 1')))
  await assert.rejects(bench.emi.post(`servers/${id}/announce`, { announce: wish(), player: 'Mia' }), /spielt gerade nicht/)
  await assert.rejects(bench.emi.post(`servers/${id}/announce`, { announce: wish({ colors: ['rot'] }) }))
})

test('aus dem Panel lässt sich mitreden', async () => {
  sent = []
  await bench.emi.post(`servers/${id}/chat`, { text: 'Bin gleich da' })
  assert.match(sent[0]!, /^tellraw @a .*\[Panel\] Emi: .*Bin gleich da/)
  const [event] = await bench.emi.get<{ player: string; text: string }[]>(`servers/${id}/events?kind=chat`)
  assert.equal(event!.player, '[Panel] Emi')
  assert.equal(german(event!.text), 'Bin gleich da')
})

test('Chatbefehle antworten, warten und führen aus', async () => {
  await change({
    replies: [
      { word: '!discord', answer: 'Hallo {player}, wir sind {players}', command: '', to: 'one', pause: 60 },
      { word: '!tag', answer: '', command: 'time set day', to: 'all', pause: 0 },
    ],
  })
  sent = []
  bench.panel.servers.send(id, 'testchat Emi !Discord bitte')
  await until(() => sent.some((line) => line.startsWith('tellraw Emi')), 'die Antwort')
  assert.match(
    sent.find((line) => line.startsWith('tellraw'))!,
    /Hallo Emi, wir sind 1/,
  )
  sent = []
  bench.panel.servers.send(id, 'testchat Emi !discord')
  bench.panel.servers.send(id, 'testchat Fremd !tag')
  bench.panel.servers.send(id, 'testchat Emi !tag')
  await until(() => sent.includes('time set day'), 'den Befehl')
  assert.equal(sent.filter((line) => line.startsWith('tellraw')).length, 0)
  assert.equal(sent.filter((line) => line === 'time set day').length, 1)
  await assert.rejects(change({ replies: [{ word: 'zwei Worte', answer: 'x', command: '', to: 'all', pause: 0 }] }))
  await assert.rejects(change({ replies: [{ word: '!leer', answer: '', command: '', to: 'all', pause: 0 }] }))
})

test('eine Umfrage zählt jede Person einmal', async () => {
  await bench.emi.post(`servers/${id}/polls`, { question: 'Neue Welt?', options: ['Ja', 'Nein'], minutes: 5 })
  await assert.rejects(
    bench.emi.post(`servers/${id}/polls`, { question: 'Noch eine?', options: ['Ja', 'Nein'], minutes: 5 }),
    /läuft schon/,
  )
  for (const text of ['1', '2', '7', 'zwei']) bench.panel.servers.send(id, `testchat Emi ${text}`)
  const state = () => bench.emi.get<PollsState>(`servers/${id}/polls`)
  await until(async () => (await state()).now?.votes[1] === 1, 'die Stimme')
  assert.deepEqual((await state()).now!.votes, [0, 1])
  await bench.emi.post(`servers/${id}/polls/stop`)
  const { now, past } = await state()
  assert.equal(now, null)
  assert.deepEqual([past[0]!.question, past[0]!.votes, past[0]!.over], ['Neue Welt?', [0, 1], true])
  await bench.emi.call('DELETE', `servers/${id}/polls/${past[0]!.startedAt}`)
  assert.equal((await state()).past.length, 0)
})

test('Belohnungen kommen einmal, wiederkehrende erst ab jetzt', async () => {
  assert.deepEqual([marksOf(3599, 1, false), marksOf(3600, 1, false), marksOf(36_000, 1, false), marksOf(36_000, 2, true)], [0, 1, 1, 5])
  await change({
    rewards: [
      { id: 'einmal1', hours: 1, again: false, command: 'give {player} diamond', say: '{player} spielt seit {hours} Stunden' },
      { id: 'immer01', hours: 1, again: true, command: 'xp add {player} 5', say: '' },
    ],
  })
  sent = []
  const hour = 3_600_000
  bench.panel.greeter.reward(Date.now() + 90 * 60_000)
  assert.ok(sent.includes('give Emi diamond'))
  assert.match(
    sent.find((line) => line.startsWith('tellraw'))!,
    /Emi spielt seit 1 Stunden/,
  )
  assert.ok(!sent.includes('xp add Emi 5'))
  sent = []
  bench.panel.greeter.reward(Date.now() + 90 * 60_000)
  assert.deepEqual(sent, [])
  bench.panel.greeter.reward(Date.now() + 2.5 * hour)
  assert.deepEqual(sent, ['xp add Emi 5'])
})

test('Schnellbefehle führen Zeile für Zeile aus', async () => {
  await change({ macros: [{ label: 'Morgen', commands: 'time set day\n/weather clear\n' }] })
  sent = []
  await bench.emi.post(`servers/${id}/macro`, { label: 'Morgen' })
  assert.deepEqual(sent, ['time set day', 'weather clear'])
  await assert.rejects(bench.emi.post(`servers/${id}/macro`, { label: 'Abend' }), /gibt es nicht mehr/)
})

test('Höhen überleben den Weg durch das Bild', () => {
  const pixels = Buffer.alloc(512 * 512 * 4)
  const tops = new Int16Array(512 * 512)
  for (const [x, z, y] of [
    [0, 0, -64],
    [511, 0, 319],
    [5, 511, 70],
  ] as const) {
    pixels[(z * 512 + x) * 4 + 3] = 255
    tops[z * 512 + x] = y
  }
  const picture = encodePng(heightsOf(pixels, tops), 512)
  assert.deepEqual(
    [heightIn(picture, 0, 0), heightIn(picture, 511, 0), heightIn(picture, 5, 511), heightIn(picture, 6, 6)],
    [-64, 319, 70, null],
  )
})

test('Tod und Bett stehen in alten und neuen Spielerdaten', () => {
  const { int, ints, map, text } = tag
  const fresh = readNbt(
    nbtOf({
      LastDeathLocation: map({ dimension: text('minecraft:the_nether'), pos: ints([1, 2, 3]) }),
      respawn: map({ dimension: text('minecraft:overworld'), pos: ints([4, 5, 6]) }),
    }),
  )
  assert.deepEqual(
    spotsIn(fresh, 'Emi', EMI).map(({ kind, dimension, x, y, z }) => [kind, dimension, x, y, z]),
    [
      ['death', 'minecraft:the_nether', 1, 2, 3],
      ['home', 'minecraft:overworld', 4, 5, 6],
    ],
  )
  const old = readNbt(nbtOf({ SpawnX: int(7), SpawnY: int(8), SpawnZ: int(9) }))
  assert.deepEqual(
    spotsIn(old, 'Emi', EMI).map(({ kind, x, y, z }) => [kind, x, y, z]),
    [['home', 7, 8, 9]],
  )
  assert.deepEqual(spotsIn(readNbt(nbtOf({})), 'Emi', EMI), [])
})

test('Orte lassen sich merken, ändern und ansteuern', async () => {
  const file = join(bench.folderOf(id), 'world', 'level.dat')
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, nbtOf({}))
  const spot = { world: 'world', dimension: 'minecraft:overworld', x: 10, y: 64, z: -20 }
  const place = await bench.emi.post<Place>(`servers/${id}/places`, { title: 'Hafen', color: '#2f81f7', ...spot })
  assert.equal(place.by, 'Emi')
  await bench.emi.call('PUT', `servers/${id}/places/${place.id}`, { title: 'Alter Hafen', color: '#2f81f7', ...spot })
  const { places } = await bench.emi.get<PlacesState>(`servers/${id}/places`)
  assert.deepEqual(
    places.map(({ title }) => title),
    ['Alter Hafen'],
  )
  sent = []
  await bench.emi.post(`servers/${id}/places/bring`, { player: 'Emi', ...spot })
  assert.deepEqual(sent, ['execute in minecraft:overworld run tp Emi 10.5 64 -19.5'])
  await assert.rejects(bench.emi.post(`servers/${id}/places/bring`, { player: 'Emi', ...spot, y: null }), /Höhe/)
  await assert.rejects(bench.emi.post(`servers/${id}/places/bring`, { player: '@a', ...spot }))
  await bench.emi.call('DELETE', `servers/${id}/places/${place.id}`)
  assert.equal((await bench.emi.get<PlacesState>(`servers/${id}/places`)).places.length, 0)
})

const at = (day: number, hour: number, minute = 0) => new Date(2026, 2, day, hour, minute).getTime()

test('das Raster zeigt, wann gespielt wird', () => {
  const visits = [
    { uuid: 'a', name: 'Emi', from: at(2, 20), until: at(2, 22) },
    { uuid: 'b', name: 'Mia', from: at(2, 21), until: at(2, 21, 30) },
  ]
  const { grid, most, least, weeks } = rhythmOf(visits, at(2, 0), at(9, 0))
  assert.equal(weeks, 1)
  assert.deepEqual([grid[0]![20], grid[0]![21], grid[0]![22], grid[1]![20]], [1, 1.5, 0, 0])
  assert.deepEqual([most!.day, most!.hour, most!.players], [0, 21, 1.5])
  assert.equal(least!.hour, 5)
  assert.equal(rhythmOf([], at(2, 0), at(9, 0)).most, null)
})

test('der Rückblick zählt richtig, auch über Mitternacht und Neujahr', () => {
  const visits = [
    { uuid: 'a', name: 'Emi', from: new Date(2025, 11, 31, 23).getTime(), until: new Date(2026, 0, 1, 1).getTime() },
    { uuid: 'a', name: 'Emi', from: at(2, 23), until: at(3, 1) },
    { uuid: 'b', name: 'Mia', from: at(3, 0), until: at(3, 0, 30) },
    { uuid: 'b', name: 'Mia', from: at(4, 0), until: at(4, 0, 30) },
  ]
  const review = reviewOf(visits, 2026, new Map([['b', at(3, 0)]]))
  assert.deepEqual([review.hours, review.people, review.fresh, review.visits, review.days], [4, 2, 1, 4, 4])
  assert.deepEqual(review.longest, { name: 'Emi', uuid: 'a', seconds: 7200, at: at(2, 23) })
  assert.deepEqual(review.busiest, { day: '2026-03-03', hours: 1.5, people: 2 })
  assert.deepEqual(review.crowd, { count: 2, at: at(3, 0) })
  assert.deepEqual(review.streak, { name: 'Emi', uuid: 'a', days: 2 })
  assert.deepEqual([review.months[0], review.months[2]], [1, 3])
  assert.deepEqual(
    review.top.map(({ name }) => name),
    ['Emi', 'Mia'],
  )
})

test('Raster und Rückblick kommen auch über die Schnittstelle', async () => {
  const rhythm = await bench.emi.get<Rhythm>(`servers/${id}/rhythm`)
  assert.equal(rhythm.grid.length, 7)
  const review = await bench.emi.get<Review>(`servers/${id}/review?year=1999`)
  assert.equal(review.year, new Date().getFullYear())
  assert.deepEqual(review.years, [new Date().getFullYear()])
})

test('die Zeile der Serverliste lässt sich mittig setzen und färben', () => {
  assert.equal(widthOf('iii'), 6)
  assert.equal(widthOf('§lAB'), 14)
  const line = centered('Hallo')
  assert.ok(Math.abs(widthOf(line) - (266 + widthOf('Hallo')) / 2) <= 4)
  assert.equal(faded('ab', ['#ff5555', '#5555ff'], '§l'), '§c§la§9§lb')
})
