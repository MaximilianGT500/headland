import assert from 'node:assert/strict'
import { mkdir, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { deflateSync, gzipSync } from 'node:zlib'
import { idOf } from '../server/demo/people.ts'
import { nbtOf, packRegion, tag, type Value } from '../server/demo/region.ts'
import type { StockFind, StockState } from '../shared/stock.ts'
import type { Job } from '../shared/types.ts'
import { type Bench, openBench, PASSWORD, until } from './werkzeug.ts'

const { byte, int, list, map, real, text } = tag
const EMI = '0a5f8b7e-1111-4222-8333-444455556666'
let bench: Bench
let id = ''
let world = ''

const stack = (slot: number, name: string, count: number, more: Record<string, Value> = {}) =>
  map({ Slot: byte(slot), id: text(`minecraft:${name}`), count: int(count), ...more })
const old = (slot: number, name: string, count: number, more: Record<string, Value> = {}) =>
  map({ Slot: byte(slot), id: text(`minecraft:${name}`), Count: byte(count), ...more })
const chest = (x: number, y: number, z: number, items: Value[], more: Record<string, Value> = {}) =>
  map({ id: text('minecraft:chest'), x: int(x), y: int(y), z: int(z), Items: list(items), ...more })
const region = async (path: string, chunks: { x: number; z: number; root: Record<string, Value> }[]) => {
  await mkdir(join(world, path, '..'), { recursive: true })
  await writeFile(join(world, path), packRegion(chunks.map(({ x, z, root }) => ({ x, z, data: deflateSync(nbtOf(root)) }))))
}
const count = async () => bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/stock`))
const state = () => bench.emi.get<StockState>(`servers/${id}/stock`)
const find = (item: string) => bench.emi.get<StockFind>(`servers/${id}/stock/places?item=${item}`)

before(async () => {
  bench = await openBench()
  id = await bench.make()
  world = join(bench.folderOf(id), 'world')
  await region('region/r.0.0.mca', [
    {
      x: 1,
      z: 0,
      root: {
        DataVersion: int(5141),
        block_entities: list([
          chest(20, 64, 5, [stack(0, 'diamond', 12), stack(4, 'bread', 3)], { CustomName: text('Vorrat') }),
          chest(21, 64, 5, [
            stack(0, 'shulker_box', 1, {
              components: map({
                'minecraft:container': list([map({ slot: int(2), item: map({ id: text('minecraft:diamond'), count: int(40) }) })]),
              }),
            }),
          ]),
          map({ id: text('minecraft:chest'), x: int(22), y: int(64), z: int(5), LootTable: text('minecraft:chests/village') }),
          map({
            id: text('kran:lager'),
            x: int(23),
            y: int(64),
            z: int(5),
            inhalt: map({ faecher: list([map({ id: text('kran:haken'), Count: byte(7) })]) }),
          }),
        ]),
      },
    },
    { x: 2, z: 0, root: { DataVersion: int(5141), block_entities: list([]) } },
  ])
  await region('DIM-1/region/r.0.0.mca', [
    {
      x: 0,
      z: 0,
      root: {
        DataVersion: int(2586),
        Level: map({
          TileEntities: list([chest(3, 40, 4, [old(0, 'diamond', 1), old(1, 'gold_ingot', 20)])]),
          Entities: list([
            map({
              id: text('minecraft:zombie'),
              Pos: list([real(1), real(40), real(1)]),
              HandItems: list([map({ id: text('minecraft:iron_sword'), Count: byte(1) })]),
            }),
          ]),
        }),
      },
    },
  ])
  await region('entities/r.0.0.mca', [
    {
      x: 0,
      z: 0,
      root: {
        DataVersion: int(5141),
        Entities: list([
          map({
            id: text('minecraft:chest_minecart'),
            Pos: list([real(8.5), real(65), real(-3.2)]),
            Items: list([stack(0, 'diamond', 2)]),
          }),
          map({
            id: text('minecraft:villager'),
            Pos: list([real(9), real(65), real(9)]),
            Offers: map({ Recipes: list([map({ sell: map({ id: text('minecraft:diamond'), count: int(1) }) })]) }),
          }),
        ]),
      },
    },
  ])
  await mkdir(join(world, 'playerdata'), { recursive: true })
  await writeFile(
    join(world, 'playerdata', `${EMI}.dat`),
    gzipSync(
      nbtOf({
        Dimension: text('minecraft:the_end'),
        Pos: list([real(100.7), real(50), real(-2.1)]),
        Inventory: list([stack(0, 'diamond', 5)]),
        equipment: map({ head: map({ id: text('minecraft:diamond_helmet'), count: int(1) }) }),
        EnderItems: list([stack(3, 'diamond', 30)]),
      }),
    ),
  )
  await writeFile(join(bench.folderOf(id), 'usercache.json'), JSON.stringify([{ uuid: EMI, name: 'Emi' }]))
})
after(() => bench.close())

test('vor dem ersten Zählen steht nichts da', async () => {
  assert.deepEqual(await state(), { at: null, world: '', holders: 0, items: 0, lines: [] })
  assert.deepEqual(await find('diamond'), { count: 0, holders: 0, places: [] })
})

test('gezählt werden Kisten, Loren, Inventare und Endertruhen in jeder Schreibweise', async () => {
  await count()
  const { at, holders, lines, world: name } = await state()
  assert.ok(at)
  assert.deepEqual([name, holders], ['world', 7])
  const line = (item: string) => lines.find((entry) => entry.id === item)
  assert.deepEqual([line('diamond')!.count, line('diamond')!.holders], [90, 6])
  assert.deepEqual([line('diamond')!.most, line('diamond')!.best.x], [40, 21])
  assert.equal(line('gold_ingot')!.count, 20)
  assert.equal(line('kran:haken')!.count, 7)
  assert.equal(line('diamond_helmet')!.best.name, 'Emi')
  assert.equal(line('iron_sword'), undefined)
})

test('die Suche nennt die Orte mit dem Inhalt', async () => {
  const { count: all, holders, places } = await find('minecraft:diamond')
  assert.deepEqual([all, holders], [90, 6])
  assert.deepEqual(
    places.map(({ kind, id: holder, count: here, x, y, z, dimension, name }) => [kind, holder, here, x, y, z, dimension, name]),
    [
      ['block', 'chest', 40, 21, 64, 5, 'minecraft:overworld', null],
      ['ender', EMI, 30, 100, 50, -3, 'minecraft:the_end', 'Emi'],
      ['block', 'chest', 12, 20, 64, 5, 'minecraft:overworld', 'Vorrat'],
      ['player', EMI, 5, 100, 50, -3, 'minecraft:the_end', 'Emi'],
      ['entity', 'chest_minecart', 2, 8, 65, -4, 'minecraft:overworld', null],
      ['block', 'chest', 1, 3, 40, 4, 'minecraft:the_nether', null],
    ],
  )
  assert.equal(places[0]!.items[0]!.inside![0]!.count, 40)
  await assert.rejects(find('../geheim'), /So heißt kein Gegenstand/)
})

test('beim nächsten Mal liest Headland nur, was sich geändert hat', async () => {
  const folder = join(
    bench.config.folders.cache,
    (await readdir(bench.config.folders.cache)).find((name) => name.startsWith('karten'))!,
    id,
  )
  const marks = async () => {
    const found: Record<string, number> = {}
    for (const name of await readdir(join(folder, 'bestand')))
      if (/region/.test(name)) found[name] = (await stat(join(folder, 'bestand', name))).mtimeMs
    return found
  }
  const before = await marks()
  await region('DIM-1/region/r.0.0.mca', [{ x: 0, z: 0, root: { DataVersion: int(5141), block_entities: list([]) } }])
  await utimes(join(world, 'DIM-1/region/r.0.0.mca'), new Date(), new Date(Date.now() + 5000))
  await count()
  const now = await marks()
  assert.equal(Object.keys(now).length, 2)
  assert.equal(Object.entries(now).filter(([name, at]) => before[name] === at).length, 1)
  assert.equal((await find('diamond')).count, 89)
  await rm(join(world, 'playerdata'), { recursive: true })
  await count()
  assert.equal((await find('diamond')).count, 54)
})

test('nur wer die Spieler verwalten darf, sieht fremde Kisten', async () => {
  await bench.emi.post('users', { name: 'Mia', password: PASSWORD, admin: false, servers: [{ id, level: 'view' }] })
  const mia = bench.visitor()
  await mia.post('session', { name: 'Mia', password: PASSWORD })
  assert.equal((await mia.raw('GET', `servers/${id}/stock`)).status, 403)
  assert.equal((await mia.raw('GET', `servers/${id}/stock/places?item=diamond`)).status, 403)
})

test('weggenommen wird nur, was noch genau dort liegt', async () => {
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  const uuid = idOf('Emi')
  const save = (items: Value[]) => {
    const data = gzipSync(
      nbtOf({ Pos: list([real(0), real(64), real(0)]), Inventory: list(items), EnderItems: list([stack(2, 'emerald', 9)]) }),
    )
    return mkdir(join(world, 'playerdata'), { recursive: true }).then(() => writeFile(join(world, 'playerdata', `${uuid}.dat`), data))
  }
  await save([stack(0, 'tnt', 64), stack(12, 'diamond', 5)])
  const sent: string[] = []
  const { servers } = bench.panel
  const { ask } = servers
  servers.ask = (server, command, ...rest) => {
    sent.push(...[command].flat())
    return ask(server, command, ...rest)
  }
  const take = (wish: object) => bench.emi.post(`servers/${id}/players/${uuid}/take`, wish)
  const tnt = { slot: 0, chest: false, id: 'tnt', count: 64 }
  await assert.rejects(take(tnt), /solange die Person spielt/)
  servers.send(id, 'testjoin Emi')
  await until(async () => servers.need(id).online.has('Emi'), 'Emi')
  await take(tnt)
  await take({ slot: 12, chest: false, id: 'diamond', count: 5 })
  await take({ slot: 2, chest: true, id: 'emerald', count: 9 })
  assert.deepEqual(
    sent.filter((command) => command.startsWith('item')),
    ['hotbar.0', 'inventory.3', 'enderchest.2'].map((place) => `item replace entity Emi ${place} with minecraft:air`),
  )
  await assert.rejects(take({ ...tnt, count: 63 }), /inzwischen etwas anderes/)
  await assert.rejects(take({ ...tnt, slot: 5 }), /inzwischen etwas anderes/)
  assert.equal(sent.filter((command) => command.startsWith('item')).length, 3)
})
