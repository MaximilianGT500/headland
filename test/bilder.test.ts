import assert from 'node:assert/strict'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { zipOf } from '../server/demo/services.ts'
import { readItem } from '../server/items.ts'
import type { Tag } from '../server/nbt.ts'
import { drawPicture, spacesIn } from '../server/pictures/paint.ts'
import { decodePng, encodePng } from '../server/png.ts'
import type { PicturesState } from '../shared/types.ts'
import { type Bench, emptyFolder, openBench, until } from './werkzeug.ts'

const flat = (color: number[], side = 16) =>
  encodePng(
    new Uint8Array(side * side * 4).map((_, at) => color[at % 4]!),
    side,
  )
const paper = (value: unknown) => Buffer.from(JSON.stringify(value))
const at = (pixels: Uint8Array, x: number, y: number, side = 64) => [...pixels.subarray((y * side + x) * 4, (y * side + x) * 4 + 4)]

function packed(color: number, depth: number, width: number, rows: Buffer, ...more: [string, Buffer][]) {
  const part = (type: string, body: Buffer) => {
    const chunk = Buffer.concat([Buffer.alloc(4), Buffer.from(type, 'latin1'), body, Buffer.alloc(4)])
    chunk.writeUInt32BE(body.length, 0)
    chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + body.length)), 8 + body.length)
    return chunk
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(rows.length / (Math.ceil((width * depth) / 8) + 1), 4)
  head.set([depth, color, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    part('IHDR', head),
    ...more.map(([type, body]) => part(type, body)),
    part('IDAT', deflateSync(rows)),
    part('IEND', Buffer.alloc(0)),
  ])
}

test('Bilder überstehen Schreiben und Lesen', () => {
  const pixels = new Uint8Array(7 * 5 * 4).map((_, index) => (index * 37) % 256)
  const again = decodePng(encodePng(pixels, 7, 5))
  assert.deepEqual([again.width, again.height], [7, 5])
  assert.deepEqual([...again.pixels], [...pixels])
})

test('auch Bilder mit Farbtabelle und wenigen Bits je Punkt', () => {
  const table = Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9])
  const { pixels } = decodePng(packed(3, 2, 4, Buffer.from([0, 0b00_01_10_11]), ['PLTE', table], ['tRNS', Buffer.from([255, 128])]))
  assert.deepEqual([...pixels], [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 9, 9, 9, 255])
  const gray = decodePng(packed(0, 1, 8, Buffer.from([0, 0b1010_0000])))
  assert.deepEqual(
    [0, 1, 2, 3].map((column) => gray.pixels[column * 4]),
    [255, 0, 255, 0],
  )
  assert.throws(() => decodePng(Buffer.from('kein Bild, nur Text')), /PNG/)
})

const CUBE = {
  gui_light: 'side',
  display: { gui: { rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] } },
}
const cube = (side: string, top = side) => ({
  parent: 'minecraft:block/block',
  textures: { side, top },
  elements: [
    {
      from: [0, 0, 0],
      to: [16, 16, 16],
      faces: Object.fromEntries(
        ['down', 'up', 'north', 'south', 'west', 'east'].map((face) => [face, { texture: face === 'up' ? '#top' : '#side' }]),
      ),
    },
  ],
})
const pointed = (model: string, tints?: object[]) => ({ model: { type: 'minecraft:model', model, ...(tints ? { tints } : {}) } })

test('ein Block steht schräg da, ein Gegenstand liegt flach', async () => {
  const folder = await emptyFolder()
  const jar = join(folder.path, 'client.jar')
  await writeFile(
    jar,
    await zipOf([
      { name: 'assets/minecraft/items/kiste.json', from: paper(pointed('minecraft:block/kiste')) },
      { name: 'assets/minecraft/models/block/block.json', from: paper(CUBE) },
      { name: 'assets/minecraft/models/block/kiste.json', from: paper(cube('minecraft:block/holz', 'minecraft:block/deckel')) },
      { name: 'assets/minecraft/textures/block/holz.png', from: flat([200, 100, 50, 255]) },
      { name: 'assets/minecraft/textures/block/deckel.png', from: flat([40, 220, 60, 255]) },
      {
        name: 'assets/minecraft/items/kappe.json',
        from: paper(pointed('minecraft:item/kappe', [{ type: 'minecraft:dye', default: -6265536 }])),
      },
      { name: 'assets/minecraft/models/item/generated.json', from: paper({ parent: 'builtin/generated', gui_light: 'front' }) },
      {
        name: 'assets/minecraft/models/item/kappe.json',
        from: paper({ parent: 'minecraft:item/generated', textures: { layer0: 'minecraft:item/kappe' } }),
      },
      { name: 'assets/minecraft/textures/item/kappe.png', from: flat([255, 255, 255, 255]) },
    ]),
  )
  const spaces = { minecraft: [jar] }
  const block = decodePng(Buffer.from(drawPicture(spaces, 'minecraft:kiste', null)!)).pixels
  assert.equal(at(block, 1, 1)[3], 0)
  const [top, left, right] = [at(block, 32, 14), at(block, 18, 40), at(block, 46, 40)]
  assert.ok(top[1]! > top[0]! && top[1]! > 200, `oben ${top}`)
  assert.ok(left[0]! > left[1]! && right[0]! > right[1]!, `Seiten ${left} und ${right}`)
  assert.notEqual(left[0], right[0])
  const plain = decodePng(Buffer.from(drawPicture(spaces, 'minecraft:kappe', null)!)).pixels
  assert.deepEqual(at(plain, 32, 32), [160, 101, 64, 255])
  const red = decodePng(Buffer.from(drawPicture(spaces, 'minecraft:kappe', 0xb02e26)!)).pixels
  assert.deepEqual(at(red, 0, 0), [176, 46, 38, 255])
  assert.equal(drawPicture(spaces, 'minecraft:gibtsnicht', null), null)
  assert.equal(drawPicture({ minecraft: [join(folder.path, 'fehlt.jar')] }, 'minecraft:kiste', null), null)
  await folder.remove()
})

test('Gegenstände sehen in alter und neuer Schreibweise gleich aus', () => {
  const old: Tag = {
    Slot: 3,
    id: 'minecraft:diamond_sword',
    Count: 1,
    tag: {
      Damage: 120,
      display: { Name: '{"text":"Bis ","extra":[{"text":"morgen","color":"red"}]}', Lore: ['{"text":"Von Emi"}'] },
      Enchantments: [{ id: 'minecraft:sharpness', lvl: 5 }],
    },
  }
  const fresh: Tag = {
    Slot: 3,
    id: 'minecraft:diamond_sword',
    count: 1,
    components: {
      'minecraft:damage': 120,
      'minecraft:custom_name': { text: 'Bis ', extra: [{ text: 'morgen', color: 'red' }] },
      'minecraft:lore': [{ text: 'Von Emi' }],
      'minecraft:enchantments': { 'minecraft:sharpness': 5 },
    },
  }
  assert.deepEqual(readItem(old), {
    slot: 3,
    id: 'diamond_sword',
    count: 1,
    damage: 120,
    enchanted: true,
    name: 'Bis morgen',
    lore: ['Von Emi'],
    spells: [['sharpness', 5]],
  })
  assert.deepEqual(readItem(fresh), readItem(old))
})

test('Tränke, Leder und volle Kisten werden mitgelesen', () => {
  assert.equal(readItem({ id: 'minecraft:potion', Count: 1, tag: { Potion: 'minecraft:long_swiftness' } })!.tint, 0x33ebff)
  assert.equal(readItem({ id: 'minecraft:leather_boots', count: 1, components: { 'minecraft:dyed_color': 11546150 } })!.tint, 0xb02e26)
  const boxed = readItem({
    id: 'minecraft:shulker_box',
    count: 1,
    components: { 'minecraft:container': [{ slot: 5, item: { id: 'minecraft:bread', count: 12 } }] },
  })
  const older = readItem({
    id: 'minecraft:shulker_box',
    Count: 1,
    tag: { BlockEntityTag: { Items: [{ Slot: 5, id: 'minecraft:bread', Count: 12 }] } },
  })
  assert.deepEqual(boxed!.inside, [{ slot: 5, id: 'bread', count: 12, damage: null, enchanted: false }])
  assert.deepEqual(older, boxed)
  assert.equal(readItem({ id: 'minecraft:air', Count: 0 }), null)
})

let bench: Bench
before(async () => {
  bench = await openBench()
})
after(() => bench.close())

const state = () => bench.emi.get<PicturesState>('pictures')

test('Headland holt den Client und zeichnet daraus', async () => {
  const { stamp, version } = await until(async () => {
    const now = await state()
    return now.stamp ? now : null
  }, 'die Bilder')
  assert.equal(version, '26.4.1')
  const answer = await bench.emi.raw('GET', `pictures/${stamp}/diamond.png`)
  assert.deepEqual([answer.status, answer.headers.get('content-type')], [200, 'image/png'])
  assert.match(answer.headers.get('cache-control')!, /^private, .*immutable$/)
  assert.equal(decodePng(Buffer.from(await answer.arrayBuffer())).width, 64)
  assert.equal((await bench.emi.raw('GET', `pictures/${stamp}/gibtsnicht.png`)).status, 404)
  assert.equal((await bench.emi.raw('GET', `pictures/${stamp}/..%2f..%2fgeheim.png`)).status, 404)
  assert.equal((await bench.visitor().raw('GET', `pictures/${stamp}/diamond.png`)).status, 401)
  assert.equal(bench.services.calls.filter(({ url }) => url.endsWith('/client.jar')).length, 1)
})

test('umbenannte Gegenstände älterer Versionen haben ein Bild', async () => {
  const { stamp } = await state()
  const bytes = async (name: string) => Buffer.from(await (await bench.emi.raw('GET', `pictures/${stamp}/${name}.png`)).arrayBuffer())
  assert.deepEqual(await bytes('sign'), await bytes('oak_sign'))
  assert.ok((await bytes('sign')).length > 100)
})

test('auch Mods bringen ihre Bilder mit', async () => {
  const id = await bench.make({ name: 'Mods', software: 'fabric' })
  const mods = join(bench.folderOf(id), 'mods')
  await mkdir(mods, { recursive: true })
  await writeFile(
    join(mods, 'kran.jar'),
    await zipOf([
      { name: 'assets/kran/items/haken.json', from: paper(pointed('kran:item/haken')) },
      {
        name: 'assets/kran/models/item/haken.json',
        from: paper({ parent: 'minecraft:item/generated', textures: { layer0: 'kran:item/haken' } }),
      },
      { name: 'assets/kran/textures/item/haken.png', from: flat([12, 34, 56, 255]) },
    ]),
  )
  assert.deepEqual(Object.keys(spacesIn([join(mods, 'kran.jar')])), ['kran'])
  const { stamp } = await state()
  const answer = await bench.emi.raw('GET', `servers/${id}/pictures/${stamp}/kran/haken.png`)
  assert.equal(answer.status, 200)
  assert.deepEqual(at(decodePng(Buffer.from(await answer.arrayBuffer())).pixels, 32, 32), [12, 34, 56, 255])
  assert.equal((await bench.emi.raw('GET', `servers/${id}/pictures/${stamp}/fremd/haken.png`)).status, 404)
})

test('ausgeschaltet bleibt nichts davon liegen', async () => {
  const { stamp } = await state()
  await bench.emi.call('PUT', 'pictures', { on: false })
  assert.deepEqual(await state(), { on: false, stamp: null, version: null, busy: false, problem: null })
  assert.equal((await bench.emi.raw('GET', `pictures/${stamp}/diamond.png`)).status, 404)
  assert.deepEqual(await readdir(join(bench.config.folders.cache, 'bilder')).catch(() => []), [])
  await bench.emi.call('PUT', 'pictures', { on: true })
  await until(async () => (await state()).stamp, 'die Bilder')
})
