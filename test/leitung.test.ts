import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { doneIn } from '../server/feats.ts'
import { type Gift, itemOf, type Kit, NO_SCORES } from '../shared/gifts.ts'
import type { Feats, PlayersState, Remark, ServerDetail, ServerSettings } from '../shared/types.ts'
import { accepts } from './testserver/richter.ts'
import { openBench, until, type Bench } from './werkzeug.ts'

const EMI = '11111111-2222-4333-8444-555555555555'
const gift = (patch: Partial<Gift> = {}): Gift => ({ item: 'diamond_sword', count: 1, name: '', charms: [], ...patch })

let bench: Bench
let id = ''
let sent: string[] = []
before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Leitung', port: 28_615 })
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
const uuidOf = async (name: string) =>
  (await bench.emi.get<PlayersState>(`servers/${id}/players`)).players.find((player) => player.name === name)!.uuid

test('ein Gegenstand mit Namen und Verzauberung passt zu jeder Version', () => {
  const sword = gift({ name: "Emis 'Bestes'", charms: [{ id: 'sharpness', level: 5 }] })
  const now = itemOf('26.4.1', sword)
  assert.equal(
    now,
    `minecraft:diamond_sword[minecraft:enchantments={"minecraft:sharpness":5},minecraft:custom_name={"text":"Emis 'Bestes'","italic":false}]`,
  )
  assert.ok(accepts(`give Emi ${now} 1`))
  assert.equal(
    itemOf('1.21.1', sword),
    `minecraft:diamond_sword[minecraft:enchantments={levels:{"minecraft:sharpness":5}},minecraft:custom_name='{"text":"Emis \\'Bestes\\'","italic":false}']`,
  )
  assert.equal(
    itemOf('1.20.1', sword),
    `minecraft:diamond_sword{Enchantments:[{id:"minecraft:sharpness",lvl:5s}],display:{Name:'{"text":"Emis \\'Bestes\\'","italic":false}'}}`,
  )
  assert.equal(itemOf('1.20.1', gift({ item: 'farmersdelight:tomato' })), 'farmersdelight:tomato')
  assert.match(itemOf('26.4.1', gift({ item: 'enchanted_book', charms: [{ id: 'mending', level: 1 }] })), /stored_enchantments/)
})

test('Gegenstände, Effekte und Wetter gehen als gültige Befehle an den Server', async () => {
  sent = []
  await bench.emi.post(`servers/${id}/master/give`, { to: 'Emi', gifts: [gift({ item: 'diamond', count: 3 })] })
  await bench.emi.post(`servers/${id}/master/effect`, { to: '@a', effect: 'speed', seconds: 30, level: 2, hidden: true })
  await bench.emi.post(`servers/${id}/master/effect`, { to: 'Emi', effect: 'night_vision', seconds: null, level: 1 })
  await bench.emi.post(`servers/${id}/master/effect`, { to: 'Emi', effect: null, seconds: null })
  await bench.emi.post(`servers/${id}/master/sky`, { time: 'noon' })
  await bench.emi.post(`servers/${id}/master/sky`, { weather: 'thunder' })
  await bench.emi.post(`servers/${id}/master/sky`, { difficulty: 'hard' })
  assert.deepEqual(sent, [
    'give Emi minecraft:diamond 3',
    'effect give @a minecraft:speed 30 1 true',
    'effect give Emi minecraft:night_vision infinite 0 false',
    'effect clear Emi',
    'time set 6000',
    'weather thunder',
    'difficulty hard',
  ])
  assert.deepEqual(bench.docker.refused, [])
  await assert.rejects(bench.emi.post(`servers/${id}/master/give`, { to: 'Emi', gifts: [gift({ count: 101 })] }), /lehnt das ab/)
  await assert.rejects(bench.emi.post(`servers/${id}/master/give`, { to: 'Mia', gifts: [gift()] }), /spielt gerade nicht/)
  await assert.rejects(bench.emi.post(`servers/${id}/master/give`, { to: 'Emi', gifts: [gift({ item: 'stein; stop' })] }), /./)
})

test('ein Kit gibt es im Chat, aber nicht zweimal', async () => {
  const kit: Kit = {
    id: 'kit000001',
    name: 'Start',
    items: [gift({ item: 'bread', count: 16 }), gift({ item: 'torch', count: 32 })],
    open: true,
    first: false,
    wait: 0,
  }
  await change({ kits: [kit] })
  sent = []
  bench.panel.servers.send(id, 'testchat Emi !kit')
  await until(() => sent.some((line) => /Diese Kits gibt es: !kit Start/.test(line)), 'die Auskunft')
  bench.panel.servers.send(id, 'testchat Emi !kit start')
  await until(() => sent.some((line) => /Hier ist dein Kit Start/.test(line)), 'das Kit')
  assert.deepEqual(
    sent.filter((line) => line.startsWith('give')),
    ['give Emi minecraft:bread 16', 'give Emi minecraft:torch 32'],
  )
  bench.panel.servers.send(id, 'testchat Emi !kit start')
  await until(() => sent.some((line) => /gibt es nur einmal/.test(line)), 'die Absage')
  assert.equal(sent.filter((line) => line.startsWith('give')).length, 2)

  await change({ kits: [{ ...kit, wait: 24 }] })
  bench.panel.servers.send(id, 'testchat Emi !kit Start')
  await until(() => sent.some((line) => /wieder in 24 Stunden/.test(line)), 'die Wartezeit')
  await bench.emi.post(`servers/${id}/master/kits/${kit.id}`, { to: '@a' })
  assert.equal(sent.filter((line) => line === 'give @a minecraft:bread 16').length, 1)
  await assert.rejects(change({ kits: [{ ...kit, name: 'zwei Wörter' }] }), /./)
})

test('die Anzeigetafel zeigt die Besten und schickt nur, was sich ändert', async () => {
  const uuid = await uuidOf('Emi')
  const stats = join(bench.folderOf(id), 'world/players/stats', `${uuid}.json`)
  await mkdir(dirname(stats), { recursive: true })
  const count = (ticks: number, deaths: number) =>
    writeFile(stats, JSON.stringify({ stats: { 'minecraft:custom': { 'minecraft:play_time': ticks, 'minecraft:deaths': deaths } } }))
  await count(72_000 * 14.5, 7)
  await change({ scores: { side: ['time', 'deaths'], seconds: 30, tab: 'health', under: null } })
  const known = Date.now
  sent = []
  try {
    await bench.panel.master.round()
    assert.deepEqual(sent, [
      'scoreboard objectives remove hl.time',
      'scoreboard objectives add hl.time dummy {"text":"Stunden gespielt","color":"gold","bold":true}',
      'scoreboard objectives remove hl.deaths',
      'scoreboard objectives add hl.deaths dummy {"text":"Tode","color":"gold","bold":true}',
      'scoreboard objectives remove hl.health',
      'scoreboard objectives add hl.health health {"text":"♥","color":"red"}',
      'scoreboard objectives modify hl.health rendertype hearts',
      'scoreboard objectives setdisplay list hl.health',
      'execute store success storage headland:zahl eins int 1 run data get storage headland:zahl',
      'execute store result score Emi hl.time run data get storage headland:zahl eins 14',
      'execute store result score Emi hl.deaths run data get storage headland:zahl eins 7',
      'scoreboard objectives setdisplay sidebar hl.time',
    ])
    sent = []
    await bench.panel.master.round()
    assert.deepEqual(sent, [])
    await count(72_000 * 14.6, 8)
    Date.now = () => known() + 200_000
    await bench.panel.master.round()
    assert.deepEqual(sent, [
      'execute store success storage headland:zahl eins int 1 run data get storage headland:zahl',
      'execute store result score Emi hl.deaths run data get storage headland:zahl eins 8',
      'scoreboard objectives setdisplay sidebar hl.deaths',
    ])
    sent = []
    await change({ scores: NO_SCORES })
    await bench.panel.master.round()
    assert.deepEqual(
      sent,
      ['time', 'deaths', 'health'].map((kind) => `scoreboard objectives remove hl.${kind}`),
    )
  } finally {
    Date.now = known
  }
  assert.deepEqual(
    bench.docker.refused,
    ['give Emi minecraft:diamond_sword 101'].filter(() => false),
  )
})

test('Erfolge stehen da, wo Minecraft sie ablegt', async () => {
  assert.deepEqual(
    [
      ...doneIn(
        JSON.stringify({
          'minecraft:story/mine_stone': { criteria: { get_stone: '2026-12-20 18:03:11 +0100' }, done: true },
          'minecraft:story/root': { criteria: { crafting_table: '2026-12-19 09:00:00 +0000' }, done: true },
          'minecraft:nether/root': { criteria: {}, done: false },
          'minecraft:recipes/misc/charcoal': { criteria: { a: '2026-12-20 18:03:11 +0100' }, done: true },
          'garten:rose': { criteria: {}, done: true },
          DataVersion: 5141,
        }),
      ),
    ],
    [
      ['story/mine_stone', Date.UTC(2026, 11, 20, 17, 3, 11)],
      ['story/root', Date.UTC(2026, 11, 19, 9)],
      ['garten:rose', null],
    ],
  )
  assert.equal(doneIn('kaputt').size, 0)
  const uuid = await uuidOf('Emi')
  const file = join(bench.folderOf(id), 'world/players/advancements', `${uuid}.json`)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ 'minecraft:story/root': { criteria: { a: '2026-12-19 09:00:00 +0000' }, done: true } }))
  await writeFile(join(dirname(file), `${EMI}.json`), '{}')
  const feats = await bench.emi.get<Feats>(`servers/${id}/feats`)
  assert.deepEqual(feats.people, [{ uuid, name: 'Emi', done: 1 }])
  assert.deepEqual(feats.reached['story/root'], { count: 1, by: [{ uuid, at: Date.UTC(2026, 11, 19, 9) }] })
})

test('die Akte merkt sich Notizen, Verwarnungen und Sperren auf Zeit', async () => {
  const uuid = await uuidOf('Emi')
  const area = `servers/${id}/players/${uuid}/remarks`
  sent = []
  await bench.emi.post(area, { kind: 'note', text: 'Baut den Hafen' })
  await bench.emi.post(area, { kind: 'warn', text: 'Bitte nicht im Chat brüllen' })
  assert.ok(sent.some((line) => /^title Emi subtitle .*brüllen/.test(line)))
  const later = Date.now() + 3_600_000
  await bench.emi.post(`servers/${id}/players`, { action: 'ban', name: 'Emi', reason: 'Pause', until: later })
  assert.ok(sent.some((line) => /^ban Emi Pause \(bis /.test(line)))
  let list = await bench.emi.get<Remark[]>(area)
  assert.deepEqual(
    list.map(({ kind, text, by, until }) => [kind, text, by, until]),
    [
      ['ban', 'Pause', 'Emi', later],
      ['warn', 'Bitte nicht im Chat brüllen', 'Emi', null],
      ['note', 'Baut den Hafen', 'Emi', null],
    ],
  )
  await bench.panel.records.release(later - 1000)
  assert.ok(!sent.includes('pardon Emi'))
  await bench.panel.records.release(later + 1000)
  assert.ok(sent.includes('pardon Emi'))
  list = await bench.emi.get<Remark[]>(area)
  assert.deepEqual([list[0]!.kind, list[0]!.by, list[1]!.until], ['unban', 'Headland', null])
  await bench.emi.call('DELETE', `${area}/${list.at(-1)!.id}`)
  assert.equal((await bench.emi.get<Remark[]>(area)).length, 3)
  await assert.rejects(bench.emi.post(`servers/${id}/players`, { action: 'ban', name: 'Emi', until: 5 }), /Vergangenheit/)
})

test('eine Nachricht wartet, bis die Person wieder da ist', async () => {
  const { servers } = bench.panel
  await change({ post: true })
  servers.send(id, 'testleave Emi')
  servers.send(id, 'testjoin Mia')
  await until(async () => (await bench.emi.get<ServerDetail>(`servers/${id}`)).online.join() === 'Mia', 'Mia')
  sent = []
  servers.send(id, 'testchat Mia !post emi Die Truhe steht am Brunnen')
  await until(() => sent.some((line) => /^tellraw Mia .*liest das beim nächsten Besuch/.test(line)), 'die Bestätigung')
  servers.send(id, 'testchat Mia !post Niemand Hallo')
  await until(() => sent.some((line) => /war noch nie hier/.test(line)), 'die Absage')
  servers.send(id, 'testjoin Emi')
  await until(() => sent.some((line) => /^tellraw Emi .*Die Truhe steht am Brunnen/.test(line)), 'die Nachricht', 8000)
  assert.deepEqual(bench.docker.refused, [])
})
