import assert from 'node:assert/strict'
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { heightsOf, packLayers, paintRegion } from '../server/anvil.ts'
import { encodePng } from '../server/png.ts'
import { createWorld } from '../server/demo/world.ts'
import { regionOf, tag } from '../server/demo/region.ts'
import { borderIn } from '../server/worlds.ts'
import { homeOf, NEAREST, NOT_FOUND, STRUCTURES } from '../shared/finds.ts'
import { atLeast } from '../shared/software.ts'
import { CELLS, changesIn, NOTHING, readGround, readLayers, readPixels, REGION, slimeChunk } from '../shared/tiles.ts'
import type { Backup, BackupsState, Found, Job, MapInfo, PastMoment, ServerDetail, Words } from '../shared/types.ts'
import tree from './testserver/befehle.json' with { type: 'json' }
import { accepts } from './testserver/richter.ts'
import { openBench, until, type Bench } from './werkzeug.ts'

let bench: Bench
let id = ''
before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Karte', port: 28_595 })
})
after(() => bench.close())

const put = async (path: string, data: Buffer) => {
  const target = join(bench.folderOf(id), path)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, data)
}
const backUp = async (): Promise<Backup> => {
  await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/backups`, { note: '' }))
  return (await bench.emi.get<BackupsState>(`servers/${id}/backups`)).backups[0]!
}
const tile = async (path: string) => new Uint8Array(await (await bench.emi.raw('GET', path)).arrayBuffer())

test('Höhen, Licht und Wasser kommen ohne Zeichenfläche heil im Browser an', async () => {
  const pixels = Buffer.alloc(REGION * REGION * 4)
  const tops = new Int16Array(REGION * REGION).fill(NOTHING)
  const shine = new Uint8Array(REGION * REGION)
  for (let index = 0; index < tops.length; index += 7) {
    pixels[index * 4 + 3] = 255
    tops[index] = ((index * 31) % 384) - 64
    shine[index] = index % 32
  }
  const { heights, shine: read } = await readGround(encodePng(heightsOf(pixels, tops, shine), REGION))
  assert.deepEqual(heights, tops)
  for (const index of [0, 7, 14, 700, 77_777])
    assert.deepEqual([read[index * 2], read[index * 2 + 1]], [(index % 16) * 17, index % 32 > 15 ? 255 : 0])
})

test('die Oberfläche liest keine Zahlen aus einer Zeichenfläche zurück', async () => {
  const folder = join(import.meta.dirname, '../web/src')
  for (const name of await readdir(folder, { recursive: true }))
    if (/\.tsx?$/.test(name)) assert.doesNotMatch(await readFile(join(folder, name), 'utf8'), /getImageData|readPixels\(0/, name)
})

const { byte, bytes, list, long, longs, map, text } = tag
const layer = (more: Parameters<typeof map>[0] = {}, blocks: Parameters<typeof map>[0] = { palette: list([text('minecraft:stone')]) }) =>
  regionOf([{ x: 0, z: 0, block: '', minutes: 0 }], undefined, 'ids', {
    InhabitedTime: long(72_000),
    sections: list([map({ Y: byte(4), block_states: map(blocks), ...more })]),
  })

test('Licht steht in der Welt oder kommt von den Lampen', () => {
  const light = Buffer.alloc(2048)
  light[((15 << 8) | 3) >> 1] = 0x90
  const saved = paintRegion(layer({ BlockLight: bytes(light) }), false)
  assert.deepEqual([saved.tops[3], saved.shine[3], saved.shine[2], saved.lived[0]], [79, 9, 0, 3600])

  const places = new Array<bigint>(256).fill(0n)
  places[((15 << 8) | 2) >> 4] = 1n << 8n
  const lamp = paintRegion(layer({}, { palette: list([text('minecraft:stone'), text('minecraft:glowstone')]), data: longs(places) }), false)
  assert.deepEqual(
    [2, 7, 2 + 3 * REGION, 15 + 15 * REGION].map((at) => lamp.shine[at]),
    [15, 10, 12, 0],
  )
})

test('Biome und belebte Zeit kommen gepackt im Browser an', async () => {
  const painted = paintRegion(
    layer({ biomes: map({ palette: list([text('minecraft:plains'), text('minecraft:river')]), data: longs([1n << 48n]) }) }),
    false,
  )
  const { lived, biomes, names } = await readLayers(new Uint8Array(packLayers(painted)))
  assert.deepEqual([lived[0], lived[1]], [3600, 0])
  assert.deepEqual(
    [0, 1, CELLS + 3, 4].map((at) => names[biomes[at]!]),
    ['minecraft:river', 'minecraft:plains', 'minecraft:plains', ''],
  )
})

const SEVENTY_SEVEN =
  '-8,-10 8,-10 -10,-9 7,-9 -10,-8 -4,-8 8,-8 9,-5 1,-4 4,-4 -9,-3 -7,-3 9,-3 2,-2 3,-2 8,-2 9,-2 -7,-1 -1,-1 4,-1 8,-1 -8,0 -10,1 -8,1 9,1 -6,2 2,2 -9,3 -8,4 -6,4 -5,4 0,5 -7,6 3,8 1,9 7,9'
const LARGE =
  '-9,-10 -3,-10 7,-10 -4,-9 -1,-9 3,-9 7,-9 -8,-8 0,-8 5,-8 -6,-7 0,-7 5,-6 6,-6 -10,-5 -6,-5 -2,-5 -1,-5 2,-5 5,-5 6,-5 -4,-4 -3,-4 4,-4 9,-3 -7,-2 4,-2 1,0 3,0 -8,1 1,1 -10,2 -5,2 -5,3 -2,3 4,3 9,5 -9,7 2,8 0,9 4,9 9,9'

test('Schleim-Chunks stimmen mit denen von Java überein', () => {
  const found = [...Array(400).keys()].map((at): [number, number] => [(at % 20) - 10, Math.floor(at / 20) - 10])
  const chunks = (seed: bigint) => found.filter(([x, z]) => slimeChunk(seed, 987_234_911n, x, z)).map((spot) => spot.join())
  assert.equal(chunks(77n).join(' '), SEVENTY_SEVEN)
  assert.equal(chunks(-4_172_144_997_902_289_642n).join(' '), LARGE)
})

test('eine Weltgrenze wird in jeder Schreibweise gelesen', () => {
  assert.deepEqual(borderIn({ center_x: 8, center_z: -8, size: 400 }), { x: 8, z: -8, size: 400 })
  assert.deepEqual(borderIn({ BorderCenterX: 1, BorderCenterZ: 2, BorderSize: 300, BorderWarningTime: 15 }), { x: 1, z: 2, size: 300 })
  assert.equal(borderIn({ seed: 5 }), null)
})

test('jedes Bauwerk der Suche gibt es in Minecraft wirklich', () => {
  const ids = (name: 'worldgen/structure' | 'tag/worldgen/structure') => tree.registries[name].split(' ')
  for (const { id: wanted } of STRUCTURES)
    assert.ok(
      wanted.startsWith('#')
        ? ids('tag/worldgen/structure').includes(wanted.slice(11))
        : ids('worldgen/structure').includes(wanted.slice(10)),
      wanted,
    )
  assert.deepEqual(
    new Set(tree.registries['worldgen/biome'].split(' ').map(homeOf)),
    new Set(['minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end', null]),
  )
  assert.ok(STRUCTURES.every(({ since }) => atLeast('26.4.1', since)))
  assert.ok(NEAREST.test('The nearest #minecraft:village (minecraft:village_plains) is at [16, ~, -240] (240 blocks away)'))
  assert.ok(NEAREST.test('The nearest minecraft:desert is at [-120, 70, 8] (1 blocks away)'))
  assert.ok(NOT_FOUND.test('Could not find a structure of type "minecraft:mansion" nearby'))
})

test('der Testserver nimmt nur Befehle, die Minecraft kennt', () => {
  assert.ok(accepts('give Emi minecraft:diamond 3'))
  assert.ok(!accepts('give Emi minecraft:diamant 3'))
  assert.ok(!accepts('scoreboard objectives setdisplay belowName x'))
})

test('eine frühere Karte entsteht aus dem Backup, und Unterschiede fallen auf', async () => {
  const world = (stage: number) => createWorld(77, stage)(join(bench.folderOf(id), 'world'), 'world', 4, Date.now(), ['overworld'])
  await world(1)
  const first = await backUp()
  await world(5)
  const second = await backUp()
  const again = await backUp()
  const moments = await bench.emi.get<PastMoment[]>(`servers/${id}/map/past?dimension=minecraft:overworld`)
  assert.deepEqual(
    moments.map((moment) => moment.id),
    [first.id, second.id, again.id],
  )
  const keyOf = (moment: PastMoment) => moment.regions.find(([x, z]) => x === 0 && z === 0)![2]
  assert.notEqual(keyOf(moments[0]!), keyOf(moments[1]!))
  assert.equal(keyOf(moments[1]!), keyOf(moments[2]!))

  const info = await bench.emi.get<MapInfo>(`servers/${id}/map`)
  const area = `servers/${id}/map/world/minecraft:overworld/0.0`
  const [before, today] = await Promise.all([
    tile(`${area}?stand=${first.id}&k=${keyOf(moments[0]!)}&v=${info.drawing}`).then(readPixels),
    tile(`${area}?at=1&v=${info.drawing}`).then(readPixels),
  ])
  const { count, mask } = changesIn(before, today)
  assert.ok(count > 300 && count < 6000, String(count))
  assert.equal(mask.length, REGION * REGION)
  assert.deepEqual(changesIn(today, today).count, 0)
  assert.equal((await readLayers(await tile(`${area}?stand=${first.id}&schicht=1`))).names[0], '')
  assert.equal((await bench.emi.raw('GET', `servers/${id}/map/world/minecraft:overworld/9.9?stand=${first.id}`)).status, 204)
})

test('ohne das Recht auf Backups gibt es keine Zeitreise', async () => {
  await bench.emi.post('users', {
    name: 'Lea',
    password: 'geheim-genug-2',
    admin: false,
    servers: [{ id, level: 'view', areas: ['worlds'] }],
  })
  const lea = bench.visitor()
  await lea.post('session', { name: 'Lea', password: 'geheim-genug-2' })
  const [backup] = (await bench.emi.get<BackupsState>(`servers/${id}/backups`)).backups
  await assert.rejects(lea.get(`servers/${id}/map/past`), /Recht/)
  assert.equal((await lea.raw('GET', `servers/${id}/map/world/minecraft:overworld/0.0?stand=${backup!.id}`)).status, 404)
  assert.equal((await lea.raw('GET', `servers/${id}/map/world/minecraft:overworld/0.0`)).status, 200)
  assert.ok((await lea.get<MapInfo>(`servers/${id}/map`)).slime)
})

test('Seed, Weltgrenze und Uhrzeit stehen bei der Karte, der Seed nur für die Verwaltung der Welt', async () => {
  const info = await bench.emi.get<MapInfo>(`servers/${id}/map`)
  assert.deepEqual(info.slime, { seed: '77', salt: '987234911' })
  assert.deepEqual(info.dimensions[0]!.border, { x: 8, z: 8, size: 64 })
  assert.equal(info.finds, true)
  await put('spigot.yml', Buffer.from('world-settings:\n  default:\n    seed-village: 10387312\n    seed-slime: 4711\n'))
  assert.equal((await bench.emi.get<MapInfo>(`servers/${id}/map`)).slime!.salt, '4711')
  await bench.emi.post('users', { name: 'Mia', password: 'geheim-genug-3', admin: false, servers: [{ id, level: 'view' }] })
  const mia = bench.visitor()
  await mia.post('session', { name: 'Mia', password: 'geheim-genug-3' })
  assert.equal((await mia.get<MapInfo>(`servers/${id}/map`)).slime, null)
})

test('der Server findet das nächste Dorf und setzt die Weltgrenze', async () => {
  const find = (kind: string, what: string) =>
    bench.emi.post<Found>(`servers/${id}/map/find`, { kind, id: what, dimension: 'minecraft:overworld', x: 8, z: 8 })
  await assert.rejects(find('structure', '#minecraft:village'), /läuft gerade nicht/)
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  const found = await find('structure', '#minecraft:village')
  assert.equal(found.y, null)
  assert.equal(found.far, Math.round(Math.hypot(found.x - 8, found.z - 8)))
  assert.equal((await find('biome', 'minecraft:desert')).y, 70)
  await assert.rejects(find('structure', 'minecraft:mansion'), /in der Nähe nichts/)
  await assert.rejects(find('structure', 'dorf; stop'), /./)

  const { servers } = bench.panel
  const { send } = servers
  const sent: string[] = []
  servers.send = (server, command) => {
    sent.push(command)
    send(server, command)
  }
  await bench.emi.post(`servers/${id}/map/border`, { dimension: 'minecraft:the_nether', x: 10, z: -20, size: 500 })
  servers.send = send
  assert.deepEqual(sent.slice(0, 2), [
    'execute in minecraft:the_nether run worldborder center 10 -20',
    'execute in minecraft:the_nether run worldborder set 500',
  ])
  await assert.rejects(bench.emi.post(`servers/${id}/map/border`, { dimension: 'minecraft:overworld', x: 0, z: 0, size: 2 }), /./)
  await until(async () => (await bench.emi.get<ServerDetail>(`servers/${id}`)).state === 'running', 'läuft')
  assert.deepEqual(bench.docker.refused, [])
})

test('Gegenstände und Biome heißen wie im Spiel', async () => {
  const words = await bench.emi.get<Words>(`servers/${id}/words?language=de`)
  assert.equal(words.item.diamond_sword, 'Diamantschwert')
  assert.equal(words.biome.desert, 'Wüste')
  assert.equal(words.advancement['story/mine_diamond']![0], 'Diamanten!')
  assert.equal((await bench.emi.get<Words>(`servers/${id}/words?language=en`)).item.diamond_sword, 'Diamond Sword')
})
