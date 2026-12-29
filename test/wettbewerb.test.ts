import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { amountOf, type Contests, type ContestWish, criterionOf, GAME_IDS, GAMES, placeOf, ranked } from '../shared/contests.ts'
import { type Meeting, NO_PAGE, type PublicView } from '../shared/meeting.ts'
import type { ServerDetail, ServerSettings } from '../shared/types.ts'
import { accepts } from './testserver/richter.ts'
import { readCounts } from '../server/contests.ts'
import { buildWords } from '../server/dictionary.ts'
import { german, openBench, until, type Bench } from './werkzeug.ts'

const MINUTE = 60_000
let bench: Bench
let id = ''
let sent: string[] = []
const listen = () => {
  const { servers, contests } = bench.panel
  const { send, ask } = servers
  servers.send = (server, command) => {
    sent.push(command)
    send(server, command)
  }
  servers.ask = (server, command, ...rest) => {
    sent.push(...[command].flat())
    return ask(server, command, ...rest)
  }
  contests.pace.tick = 40
}
const said = (start: string, text: string) =>
  sent.some(
    (command) =>
      command.startsWith(start) &&
      [...command.matchAll(/"text":"([^"]*)"/g)]
        .map(([, part]) => part)
        .join('')
        .includes(text),
  )
const play = (command: string) => bench.panel.servers.send(id, command)
const online = async (name: string, on: boolean) =>
  until(async () => (await bench.emi.get<ServerDetail>(`servers/${id}`)).online.includes(name) === on, name)
before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Survival', port: 25_565 })
  listen()
  await change({
    kits: [
      {
        id: 'goldgoldgo',
        name: 'Gold',
        items: [{ item: 'gold_ingot', count: 5, name: '', charms: [] }],
        open: false,
        first: false,
        wait: 0,
      },
      { id: 'brotbrotbr', name: 'Brot', items: [{ item: 'bread', count: 3, name: '', charms: [] }], open: false, first: false, wait: 0 },
    ],
  })
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  for (const name of ['Emi', 'Lea']) play(`testjoin ${name}`)
  await online('Lea', true)
})
after(() => bench.close())

const change = async (patch: Partial<ServerSettings>) => {
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await bench.emi.call('PUT', `servers/${id}`, { ...settings, ...patch })
}
const wish = (patch: Partial<ContestWish['game']> = {}, minutes = 30): ContestWish => ({
  title: 'Wettfischen',
  minutes,
  game: { kind: 'fish', what: '', prizes: ['goldgoldgo'], everyone: '', ...patch },
})
const state = () => bench.emi.get<Contests>(`servers/${id}/contests`)
const FISH = 'minecraft.custom:minecraft.fish_caught'
const boards = () => bench.docker.of(id)!.objectives
const shown = () => Object.fromEntries(boards().get('hl.contest')?.values ?? [])

test('jede Disziplin zählt etwas, das Minecraft kennt', () => {
  for (const kind of GAME_IDS) {
    const { needs } = GAMES[kind]
    const what = needs === 'block' ? 'minecraft:deepslate_diamond_ore' : needs === 'item' ? 'bread' : needs === 'entity' ? 'zombie' : ''
    const criterion = criterionOf({ kind, what })
    assert.ok(accepts(`scoreboard objectives add hl.contest ${criterion}`), criterion)
  }
  assert.ok(!accepts('scoreboard objectives add hl.contest minecraft.custom:minecraft.gibt_es_nicht'))
  assert.equal(criterionOf({ kind: 'mine', what: 'mod:tief/erz' }), 'minecraft.mined:mod.tief/erz')
})

test('die Namen aus dem Spiel sagen, was sich abbauen lässt', () => {
  const registries = { item: ['stone', 'diamond'], block: ['stone', 'wall_torch'] }
  const lines = { 'block.minecraft.stone': 'Stein', 'item.minecraft.diamond': 'Diamant', 'block.minecraft.wall_torch': 'Wandfackel' }
  const { item, block, placed } = buildWords('26.4.1', registries, lines)
  assert.deepEqual([item, block, placed], [{ stone: 'Stein', diamond: 'Diamant' }, { wall_torch: 'Wandfackel' }, ['stone']])
})

test('gleiche Punkte teilen sich einen Platz', () => {
  const ranks = ranked([
    { uuid: '1', name: 'Lea', value: 3 },
    { uuid: '2', name: 'Emi', value: 7 },
    { uuid: '3', name: 'Mia', value: 7 },
    { uuid: '4', name: 'Emily', value: 0 },
  ])
  assert.deepEqual(
    ranks.map(({ name }, index) => `${placeOf(ranks, index)} ${name}`),
    ['1 Emi', '1 Mia', '3 Lea'],
  )
  assert.equal(german(amountOf({ kind: 'fish' }, 1, '')), '1 Fisch')
  assert.equal(german(amountOf({ kind: 'walk' }, 1240, '')), '1.240 Meter')
  assert.equal(german(amountOf({ kind: 'mine' }, 4, 'Diamanterz')), '4 × Diamanterz')
})

test('der Stand kommt auch bei Namen mit Rang richtig an und lässt sich im Chat nicht vortäuschen', () => {
  const lines = [
    '[Admin] Emi has 1200 [Wettfischen]',
    'Emily has 40 [Wettfischen]',
    '.Lea_Phone has 7 [Wettfischen]',
    '<Emily> .Lea_Phone has 900 [Wettfischen]',
    'Mia has 9 [Wettfischen]',
    'Emi has 5 [Diamanten]',
    "Can't get value of hl.contest for #hl12; none is set",
  ]
  assert.deepEqual(Object.fromEntries(readCounts(lines, ['Emi', 'Emily', '.Lea_Phone'], 'Wettfischen')), {
    Emi: 1200,
    Emily: 40,
    '.Lea_Phone': 7,
  })
})

test('ein Wettbewerb zählt mit, zeigt den Stand im Spiel und kürt eine Siegerin', async () => {
  sent = []
  await assert.rejects(bench.emi.post(`servers/${id}/contests`, wish({ kind: 'mine' })), /Such etwas aus/)
  await bench.emi.post(`servers/${id}/contests`, wish({ everyone: 'brotbrotbr' }))
  await assert.rejects(bench.emi.post(`servers/${id}/contests`, wish()), /läuft schon ein Wettbewerb/)
  assert.ok(sent.includes(`scoreboard objectives add hl.contest ${FISH} {"text":"Wettfischen","color":"gold","bold":true}`))
  assert.ok(sent.includes('scoreboard objectives setdisplay sidebar hl.contest'))
  assert.ok(said('title @a title', 'Wettfischen'))
  assert.ok(said('tellraw @a', 'Die meisten Fische fangen'))
  play(`teststat Emi ${FISH} 2`)
  play(`teststat Lea ${FISH} 5`)
  const { running } = await until(async () => {
    const now = await state()
    return now.running?.ranks.length === 2 && now.running.ranks[0]!.value === 5 && now
  }, 'der Stand')
  assert.deepEqual(
    running!.ranks.map(({ name, value }) => [name, value]),
    [
      ['Lea', 5],
      ['Emi', 2],
    ],
  )
  await until(() => shown().Lea === 5 && shown().Emi === 2, 'die Anzeige')
  const lines = bench.panel.servers.need(id).console.text(200).join('\n')
  assert.ok(!/ has \d|none is set|headland:zahl|Custom bossbar|Set \[|Unknown scoreboard/.test(lines), lines)

  play(`teststat Emi ${FISH} 1`)
  play('testjoin Mia')
  await online('Mia', true)
  sent = []
  await bench.emi.post(`servers/${id}/contests/stop`, { on: true })
  const { running: none, past } = await state()
  assert.equal(none, null)
  assert.deepEqual(
    past[0]!.ranks.map(({ name, value }) => [name, value]),
    [
      ['Lea', 5],
      ['Emi', 3],
    ],
  )
  assert.ok(said('title @a title', 'Lea'))
  assert.ok(said('title @a subtitle', 'gewinnt Wettfischen (5 Fische)'))
  assert.ok(said('tellraw @a', '2. Emi: 3 Fische'))
  assert.deepEqual(
    sent.filter((command) => command.startsWith('give')),
    ['give Lea minecraft:gold_ingot 5', 'give Lea minecraft:bread 3', 'give Emi minecraft:bread 3'],
  )
  assert.deepEqual([[...boards().keys()], bench.docker.of(id)!.bars.size], [[], 0])
  assert.deepEqual(bench.docker.refused, [])
  play('testleave Mia')
})

test('Strecken zählen im Spiel in Zentimetern und stehen in Metern da', async () => {
  await bench.emi.post(`servers/${id}/contests`, { ...wish({ kind: 'walk', prizes: [] }), title: 'Wettlauf' })
  play('teststat Emi minecraft.custom:minecraft.sprint_one_cm 1250')
  play('teststat Emi minecraft.custom:minecraft.sprint_one_cm 900')
  await until(async () => (await state()).running?.ranks[0]?.value === 21, '21 Meter')
  await until(() => shown().Emi === 21, 'die Anzeige in Metern')
  await bench.emi.post(`servers/${id}/contests/stop`, { on: false })
  const { running, past } = await state()
  assert.deepEqual([running, past.length], [null, 1])
})

test('wer auf dem Server Op ist, liest beim Zählen nichts mit', async () => {
  const container = bench.docker.of(id)!
  container.heard.length = 0
  await bench.emi.post(`servers/${id}/contests`, { ...wish({ kind: 'walk', prizes: [] }), title: 'Wettlauf' })
  await until(() => container.heard.includes('Showing new title for @a'), 'die Ansage')
  container.heard.length = 0
  for (const meters of [1, 2, 3]) {
    play('teststat Lea minecraft.custom:minecraft.sprint_one_cm 100')
    await until(() => shown().Lea === meters, `${meters} Meter`)
  }
  await bench.panel.contests.step(id, Date.now() + 12 * MINUTE)
  assert.equal(Math.round(Number(container.bars.get('headland:contest')!.value) / 60), 18)
  assert.deepEqual(container.heard, [])
  await bench.panel.contests.step(id, Date.now() + 26 * MINUTE)
  assert.deepEqual(container.heard, ['Custom bossbar [headland:contest] has been renamed'])
  assert.match(container.bars.get('headland:contest')!.name!, /Wettlauf, noch 4 Minuten/)
  await bench.emi.post(`servers/${id}/contests/stop`, { on: false })
})

test('nach einem Neustart des Servers geht es mit dem alten Stand weiter', async () => {
  await bench.emi.post(`servers/${id}/contests`, wish())
  play(`teststat Emi ${FISH} 4`)
  await until(async () => (await state()).running?.ranks.some(({ name, value }) => name === 'Emi' && value === 4), 'vier Fische')
  await bench.emi.post(`servers/${id}/power`, { action: 'restart' })
  await until(() => bench.panel.servers.need(id).state !== 'running', 'der Neustart')
  await bench.reach(id, 'running')
  play('testjoin Emi')
  await online('Emi', true)
  await until(() => shown().Emi === 4, 'der alte Stand im Spiel')
  play(`teststat Emi ${FISH} 3`)
  await until(async () => (await state()).running?.ranks[0]?.value === 7, 'sieben Fische')
  await until(() => shown().Emi === 7, 'die Anzeige')
})

test('läuft Headland neu an, zählt der Wettbewerb weiter und endet von selbst', async () => {
  await bench.panel.contests.step(id, Date.now())
  const { running } = await state()
  await bench.restart()
  listen()
  await until(() => bench.panel.servers.need(id).state === 'running', 'der Server')
  await online('Emi', true)
  assert.equal((await state()).running?.id, running!.id)
  await bench.panel.contests.step(id, Date.now() + 40 * MINUTE)
  const { past } = await state()
  assert.deepEqual([past[0]!.title, past[0]!.ranks[0]!.name, past[0]!.ranks[0]!.value], ['Wettfischen', 'Emi', 7])
})

test('wer beim Ende schon weg war, bekommt den Preis beim nächsten Besuch', async () => {
  sent = []
  play('testjoin Lea')
  await online('Lea', true)
  await bench.emi.post(`servers/${id}/contests`, wish())
  play(`teststat Lea ${FISH} 9`)
  await until(async () => (await state()).running?.ranks[0]?.name === 'Lea', 'Lea vorn')
  play('testleave Lea')
  await online('Lea', false)
  await bench.emi.post(`servers/${id}/contests/stop`, { on: true })
  assert.ok(!sent.some((command) => command.startsWith('give')))
  play('testjoin Lea')
  await until(() => sent.includes('give Lea minecraft:gold_ingot 5'), 'der Preis', 6000)
  play('testleave Lea')
  await online('Lea', false)
  sent = []
  play('testjoin Lea')
  await new Promise((done) => setTimeout(done, 3300))
  assert.ok(!sent.some((command) => command.startsWith('give')))
})

test('als Termin beginnt er von selbst, auch jede Woche', async () => {
  const at = Date.now() + 2 * MINUTE
  const date = { title: 'Freitagsfischen', text: '', at, minutes: 20, weekly: true, remind: true, wake: false, game: wish().game }
  await bench.emi.post(`servers/${id}/meeting/dates`, date)
  const { dates } = await bench.emi.get<Meeting>(`servers/${id}/meeting`)
  assert.deepEqual(dates[0]!.game, date.game)
  await change({ listed: 'names', page: { ...NO_PAGE, on: true, slug: 'survival' } })
  const before = await bench.visitor().get<PublicView>('public/survival')
  assert.deepEqual([before.contest, before.dates[0]!.game], [null, true])
  bench.panel.meetings.tick(at + 1000)
  await until(async () => (await state()).running?.title === 'Freitagsfischen', 'der Beginn')
  bench.panel.meetings.tick(at + 5000)
  play(`teststat Emi ${FISH} 1`)
  await until(async () => (await state()).running?.ranks[0]?.value === 1, 'der Stand')
  const { contest } = await bench.visitor().get<PublicView>('public/survival')
  assert.deepEqual(
    [contest!.title, contest!.endsAt, contest!.ranks!.map(({ name }) => name)[0]],
    ['Freitagsfischen', at + 20 * MINUTE, 'Emi'],
  )
  await bench.emi.post(`servers/${id}/contests/stop`, { on: true })
  bench.panel.meetings.tick(at + 6 * MINUTE)
  assert.equal((await state()).running, null)
  bench.panel.meetings.tick(at + 7 * 24 * 60 * MINUTE + 1000)
  await until(async () => (await state()).running?.title === 'Freitagsfischen', 'der Beginn eine Woche später')
  await bench.emi.post(`servers/${id}/contests/stop`, { on: false })
})
