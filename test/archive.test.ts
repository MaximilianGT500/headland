import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rename, rm, stat, symlink, truncate, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { after, before, beforeEach, test } from 'node:test'
import { promisify } from 'node:util'
import { crc32, deflateRawSync, deflateSync, gzipSync, zstdCompress } from 'node:zlib'
import { openChunk, paintRegion, slotsOf, spliceRegion, trimRegion } from '../server/anvil.ts'
import { unpack, unpackIn } from '../server/archive.ts'
import { nbtOf, packRegion, tag, type Value } from '../server/demo/region.ts'
import { unpackLz4 } from '../server/lz4.ts'
import { readNbt } from '../server/nbt.ts'
import { tarEntries, tarParts } from '../server/tar.ts'
import { openZip, unzip, zipParts, type Packing } from '../server/zip.ts'
import { skipper } from '../server/backups.ts'
import type { Backup, BackupsState, ContentState, Job, ResourcePack, World } from '../shared/types.ts'
import { emptyFolder, german, openBench, PASSWORD, type Bench } from './werkzeug.ts'

let bench: Bench
before(async () => (bench = await openBench()))
after(() => bench.close())

let folder: Awaited<ReturnType<typeof emptyFolder>>
let root = ''
let secret = ''
const made: (typeof folder)[] = []
beforeEach(async () => {
  folder = await emptyFolder()
  made.push(folder)
  root = join(folder.path, 'server')
  secret = join(folder.path, 'geheim')
  await mkdir(root)
  await mkdir(secret)
  await writeFile(join(secret, 'headland.db'), 'geheim')
})
after(() => Promise.all(made.map(({ remove }) => remove())))

const untouched = async () => {
  assert.equal(await readFile(join(secret, 'headland.db'), 'utf8'), 'geheim')
  assert.deepEqual(await readdir(secret), ['headland.db'])
}
const all = async (parts: AsyncIterable<Buffer>) => Buffer.concat(await Array.fromAsync(parts))
const zipOf = (files: Packing[]) => all(zipParts(files))
const openFiles = () => readdirSync('/proc/self/fd').length

interface Faked {
  name: string
  body: Buffer
  size?: number
  packed?: number
  method?: number
  at?: number
}
function fakeZip(files: Faked[], tell: { count?: number; length?: number; start?: number } = {}): Buffer {
  const parts: Buffer[] = []
  const listing: Buffer[] = []
  let position = 0
  for (const { name, body, size = body.length, packed = body.length, method = 0, at = position } of files) {
    const title = Buffer.from(name)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(method, 8)
    head.writeUInt32LE(packed, 18)
    head.writeUInt32LE(size, 22)
    head.writeUInt16LE(title.length, 26)
    parts.push(head, title, body)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(method, 10)
    entry.writeUInt32LE(crc32(body), 16)
    entry.writeUInt32LE(packed, 20)
    entry.writeUInt32LE(size, 24)
    entry.writeUInt16LE(title.length, 28)
    entry.writeUInt32LE(at, 42)
    listing.push(entry, title)
    position += 30 + title.length + body.length
  }
  const directory = Buffer.concat(listing)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(tell.count ?? files.length, 8)
  end.writeUInt16LE(tell.count ?? files.length, 10)
  end.writeUInt32LE(tell.length ?? directory.length, 12)
  end.writeUInt32LE(tell.start ?? position, 16)
  return Buffer.concat([...parts, directory, end])
}
function tarHead(name: string, size: string, kind = '0'): Buffer {
  const head = Buffer.alloc(512)
  head.write(name, 0)
  head.write(size, 124, 'latin1')
  head.write(kind, 156)
  head.fill(0x20, 148, 156)
  head.write(
    `${head
      .reduce((sum, byte) => sum + byte, 0)
      .toString(8)
      .padStart(6, '0')}\0 `,
    148,
  )
  return head
}
const octal = (size: number) => size.toString(8).padStart(11, '0')
const block = (text: string | Buffer) => {
  const data = Buffer.from(text as string)
  return Buffer.concat([data, Buffer.alloc((512 - (data.length % 512)) % 512)])
}
const END = Buffer.alloc(1024)

test('beim Entpacken führt keine Verknüpfung aus dem Ordner eines Servers hinaus', async () => {
  const files = [{ name: 'plugins/headland.db', from: Buffer.from('erfunden') }]
  await writeFile(join(root, 'welt.zip'), await zipOf(files))
  await writeFile(join(root, 'welt.tar'), await all(tarParts(files.map((file) => ({ ...file, at: 0 })))))
  await symlink(secret, join(root, 'plugins'))
  for (const name of ['welt.zip', 'welt.tar']) await assert.rejects(unpackIn(root, name, ''), /führt aus dem Server heraus/)
  await untouched()
  await rm(join(root, 'plugins'))
  await mkdir(join(root, 'plugins'))
  await symlink(join(secret, 'headland.db'), join(root, 'plugins/headland.db'))
  await assert.rejects(unpackIn(root, 'welt.tar', ''), /führt aus dem Server heraus/)
  assert.equal(await unpackIn(root, 'welt.zip', ''), 1)
  assert.equal(await readFile(join(root, 'plugins/headland.db'), 'utf8'), 'erfunden')
  await untouched()
  await symlink(join(secret, 'headland.db'), join(root, 'fremd.zip'))
  await assert.rejects(unpackIn(root, 'fremd.zip', ''), /führt aus dem Server heraus/)
  for (const name of ['welt.zip', 'welt.tar']) assert.equal(await unpackIn(root, name, 'neu'), 1)
  assert.equal(await readFile(join(root, 'neu/plugins/headland.db'), 'utf8'), 'erfunden')
})

test('ein ZIP mit erfundenen Größen wird abgelehnt und füllt weder Speicher noch Platte', async () => {
  const path = join(root, 'falsch.zip')
  const zeros = deflateRawSync(Buffer.alloc(20_000_000))
  for (const broken of [
    fakeZip([{ name: 'klein.txt', body: zeros, size: 9_000_000, method: 8 }]),
    fakeZip([{ name: 'klein.txt', body: zeros, size: 10, method: 8 }]),
    fakeZip([{ name: 'klein.txt', body: deflateRawSync(Buffer.from('Hallo')), size: 500, method: 8 }]),
    fakeZip([{ name: 'klein.txt', body: Buffer.alloc(3_000_000), size: 10 }]),
    fakeZip([{ name: 'klein.txt', body: Buffer.from('Hallo'), packed: 0xfffffff0 }]),
    fakeZip([{ name: 'klein.txt', body: Buffer.from('Hallo') }], { length: 200_000_000 }),
    fakeZip([{ name: 'klein.txt', body: Buffer.from('Hallo') }], { count: 900 }),
    fakeZip([{ name: 'klein.txt', body: Buffer.from('Hallo') }]).subarray(0, -4),
  ]) {
    await writeFile(path, broken)
    await assert.rejects(unzip(path, join(root, 'ziel')), /beschädigt oder keine ZIP-Datei/)
    assert.deepEqual(await readdir(join(root, 'ziel')).catch(() => []), [])
  }
  await writeFile(path, fakeZip([{ name: 'plugin.yml', body: Buffer.alloc(3_000_000), size: 10 }]))
  const zip = await openZip(path)
  await assert.rejects(zip.read(zip.entries[0]!, 1000), /beschädigt/)
  await zip.close()
})

test('ein TAR mit riesigen Namen, erfundenen Größen oder ohne Ende wird abgelehnt', async () => {
  const path = join(root, 'falsch.tar.gz')
  const bomb = (kind: string) => Buffer.concat([tarHead('x', octal(64 * 1024 * 1024), kind), Buffer.alloc(64 * 1024 * 1024, 97), END])
  for (const broken of [
    bomb('L'),
    bomb('x'),
    Buffer.concat([tarHead('klein.txt', '-0000000005'), END]),
    Buffer.concat([block('Das ist gar kein Archiv, sondern ein Text.'), END]),
    Buffer.concat([tarHead('klein.txt', octal(5)), block('Hallo'), Buffer.alloc(100, 1)]),
  ]) {
    await writeFile(path, gzipSync(broken))
    await assert.rejects(unpack(path, join(root, 'ziel')), /beschädigt/)
  }
  const cut = (await all(tarParts([{ name: 'a.txt', at: 0, from: Buffer.from('Hallo') }]))).subarray(0, 1024)
  const names = async (whole: boolean) => {
    const found: string[] = []
    for await (const { name } of tarEntries(Readable.from([cut]), whole)) found.push(name)
    return found
  }
  assert.deepEqual(await names(false), ['a.txt'])
  await assert.rejects(names(true), /beschädigt/)
})

test('ein TAR darf Namen und Größe in einem eigenen Eintrag nennen', async () => {
  const note = (text: string) => `${text.length + 4} ${text}\n`
  const notes = note('path=tief/Zeile\nzwei.txt') + note('size=000005')
  await writeFile(
    join(root, 'groß.tar'),
    Buffer.concat([
      tarHead('pax', octal(notes.length), 'x'),
      block(notes),
      tarHead('kurz', octal(0)),
      block('Hallo'),
      tarHead('b', octal(0)),
      END,
    ]),
  )
  assert.equal(await unpackIn(root, 'groß.tar', ''), 2)
  assert.equal(await readFile(join(root, 'tief/Zeile\nzwei.txt'), 'utf8'), 'Hallo')
})

test('beim Packen bleibt draußen, was während des Lesens ausgetauscht wurde', async () => {
  await symlink(join(secret, 'headland.db'), join(root, 'foto.png'))
  await writeFile(join(root, 'echt.txt'), 'Hallo Emi')
  const files = ['foto.png', 'echt.txt'].map((name) => ({ name, from: name, root, at: 0 }))
  const packed = join(folder.path, 'paket.zip')
  await writeFile(packed, await zipOf(files))
  const zip = await openZip(packed)
  assert.deepEqual(
    zip.entries.map(({ name }) => name),
    ['echt.txt'],
  )
  await zip.close()
  await assert.rejects(all(tarParts(files)), /führt aus dem Server heraus/)
})

test('abgebrochenes Herunterladen hält keine Datei offen, und ferne Zeiten stören nicht', async () => {
  await writeFile(join(root, 'groß.bin'), Buffer.alloc(60 * 1024 * 1024, 7))
  const start = openFiles()
  for (let round = 0; round < 3; round++)
    for (const parts of [
      zipParts([{ name: 'groß.bin', from: join(root, 'groß.bin') }]),
      tarParts([{ name: 'b', at: 0, from: join(root, 'groß.bin') }]),
    ]) {
      for (let step = 0; step <= round; step++) await parts.next()
      await parts.return(undefined)
    }
  assert.equal(openFiles(), start)
  await writeFile(join(root, 'später.txt'), 'Hallo')
  await utimes(join(root, 'später.txt'), new Date('2200-01-01'), new Date('2200-01-01'))
  const { mtimeMs } = await stat(join(root, 'später.txt'))
  const packed = join(root, 'später.zip')
  await writeFile(packed, await zipOf([{ name: 'später.txt', from: join(root, 'später.txt'), at: mtimeMs }]))
  await unzip(packed, join(root, 'ziel'))
  assert.equal(await readFile(join(root, 'ziel/später.txt'), 'utf8'), 'Hallo')
})

const listOf = (type: number, count: number, body = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5)
  head[0] = type
  head.writeInt32BE(count, 1)
  return { type: 9, body: Buffer.concat([head, body]) }
}
const longsOf = (count: number) => {
  const body = Buffer.alloc(4)
  body.writeInt32BE(count)
  return { type: 12, body }
}
const grass = (y: number) =>
  tag.map({ Y: tag.byte(y), block_states: tag.map({ palette: tag.list([tag.map({ Name: tag.text('minecraft:grass_block') })]) }) })
const chunkOf = (values: Record<string, { type: number; body: Buffer }>) =>
  deflateSync(nbtOf({ DataVersion: tag.int(4000), Status: tag.text('minecraft:full'), ...values }))
const air = tag.map({ Name: tag.text('minecraft:air') })
const good = chunkOf({ yPos: tag.int(-4), sections: tag.list([grass(0)]) })

test('ein bösartiger Chunk hält weder die Karte an noch verdirbt er die Region', () => {
  const evil: Record<string, Value>[] = [
    { a: longsOf(-1) },
    { Heightmaps: tag.map({ WORLD_SURFACE: longsOf(-6) }) },
    { sections: tag.list([tag.map({ BlockLight: { ...longsOf(-17), type: 7 } })]) },
    { sections: tag.list([tag.map({ block_states: tag.map({ data: longsOf(-4) }) })]) },
    { sections: tag.list([tag.map({ block_states: tag.map({ palette: listOf(0, 0x7fffffff) }) })]) },
    { sections: tag.list([tag.map({ biomes: tag.map({ palette: listOf(0, 0x7fffffff) }) })]) },
    { sections: listOf(1, 0x7fffffff) },
    {
      yPos: tag.int(-0x80000000),
      sections: tag.list([tag.map({ Y: tag.byte(0), block_states: tag.map({ palette: tag.list([air, air]) }) })]),
    },
    { sections: tag.list([tag.map({ Y: tag.int(0x7fffffff), Palette: tag.list([air, air]) })]) },
    {
      sections: tag.list([
        tag.map({
          Y: tag.byte(0),
          block_states: tag.map({
            palette: tag.list(['stone', 'dirt'].map((name) => tag.map({ Name: tag.text(`minecraft:${name}`) }))),
            data: tag.longs([0n]),
          }),
        }),
      ]),
    },
  ]
  const region = packRegion([...evil.map((values, x) => ({ x, z: 0, data: chunkOf(values) })), { x: 20, z: 20, data: good }])
  const { pixels } = paintRegion(region, false)
  assert.equal(pixels[((20 * 16 + 5) * 512 + 20 * 16 + 5) * 4 + 3], 255)
})

test('ein Chunk, der sich auf Gigabytes entpackt, bleibt gepackt', () => {
  const bomb = deflateSync(Buffer.alloc(80 * 1024 * 1024))
  const region = packRegion([{ x: 0, z: 0, data: bomb }])
  assert.equal(openChunk(region, slotsOf(region)[0]!), null)
  const packed = Buffer.alloc(21 + 10)
  packed.write('LZ4Block')
  packed[8] = 0x20
  packed.writeUInt32LE(10, 9)
  packed.writeUInt32LE(0xf0000000, 13)
  assert.throws(() => unpackLz4(packed), /beschädigt/)
  packed.writeUInt32LE(500, 9)
  packed.writeUInt32LE(600, 13)
  packed[21] = 0xf0
  packed[22] = 0xff
  assert.throws(() => unpackLz4(packed), /beschädigt/)
})

test('beim Umbauen einer Region zählt nur, was dem Chunk gehört', async () => {
  await mkdir(join(root, 'world/region'), { recursive: true })
  const path = join(root, 'world/region/r.0.0.mca')
  const long = tag.long(1_000_000)
  const chunks = [1, 2, 3].map((x) => ({ x, z: 0, data: chunkOf({ InhabitedTime: x === 2 ? tag.long(0) : long }) }))
  const region = packRegion(chunks)
  region.writeUInt32BE(0x3ffffff0, slotsOf(region)[0]!.start)
  await writeFile(path, region)
  trimRegion(path, 1200, true)
  const smaller = await readFile(path)
  assert.equal(smaller.length, 8192 + 2 * 4096)
  assert.deepEqual(
    slotsOf(smaller).map(({ index, start, sectors }) => [index, start, sectors]),
    [
      [1, 8192, 1],
      [3, 12288, 1],
    ],
  )
  assert.ok(openChunk(smaller, slotsOf(smaller)[1]!))
  await writeFile(
    path,
    packRegion([
      { x: 0, z: 0, data: chunkOf({ InhabitedTime: tag.long(0) }) },
      { x: 1, z: 0, data: chunkOf({}) },
    ]),
  )
  trimRegion(path, 1200, true)
  assert.deepEqual(
    slotsOf(await readFile(path)).map(({ index }) => index),
    [1],
  )
})

test('Regionen werden nur im Ordner des Servers umgebaut', async () => {
  await mkdir(join(root, 'world/region'), { recursive: true })
  await writeFile(join(root, 'world/region/r.0.0.mca'), packRegion([{ x: 0, z: 0, data: chunkOf({ InhabitedTime: tag.long(0) }) }]))
  await symlink(join(secret, 'headland.db'), join(root, 'world/region/r.0.0.mca.neu'))
  await symlink(secret, join(root, 'world/entities'))
  const old = packRegion([{ x: 1, z: 0, data: good }])
  assert.equal(spliceRegion(root, 'world/region/r.0.0.mca', old, [1]), 1)
  assert.throws(() => spliceRegion(root, 'world/entities/r.0.0.mca', old, [1]), /führt aus dem Server heraus/)
  assert.equal(slotsOf(await readFile(join(root, 'world/region/r.0.0.mca'))).length, 2)
  await untouched()
})

test('eine NBT-Datei darf weder entpacken noch verschachteln, was sie will', () => {
  assert.throws(() => readNbt(gzipSync(Buffer.concat([nbtOf({}), Buffer.alloc(100 * 1024 * 1024)]))))
  for (const values of [
    { a: longsOf(0x0fffffff) },
    { a: longsOf(-1), b: longsOf(-1) },
    { a: listOf(0, 5) },
    { a: listOf(10, 6_000_000, Buffer.alloc(6_000_000)) },
    { a: { type: 9, body: Buffer.concat(Array.from({ length: 4000 }, () => listOf(9, 1).body)) } },
  ] satisfies Record<string, Value>[] as Record<string, Value>[])
    assert.throws(() => readNbt(nbtOf(values)), /keine lesbare Datei/)
  const sneaky = readNbt(nbtOf({ ['__proto__']: tag.map({ id: tag.text('minecraft:diamond') }), ok: tag.int(1) }))
  assert.equal(sneaky.id, undefined)
  assert.equal(sneaky.ok, 1)
})

const work = async <T>(method: string, path: string, body?: unknown) =>
  (await bench.finished(await bench.emi.call<{ job: Job }>(method, path, body))).result as T
const put = async (id: string, path: string, content: string | Buffer) => {
  const file = join(bench.folderOf(id), path)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content)
}
const text = (id: string, path: string) => readFile(join(bench.folderOf(id), path), 'utf8')
const upload = async (name: string, data: Buffer) =>
  (await bench.emi.upload<{ id: string }>('POST', `uploads?name=${encodeURIComponent(name)}`, data)).id
const backupsOf = async (id: string) => (await bench.emi.get<BackupsState>(`servers/${id}/backups`)).backups
const backUp = async (id: string): Promise<Backup> => {
  await work('POST', `servers/${id}/backups`, { note: '' })
  return (await backupsOf(id))[0]!
}
const storeOf = (id: string) => join(bench.config.folders.backups, id)
const blocksIn = (id: string) =>
  readdir(join(storeOf(id), 'blocks'), { recursive: true }).then((names) => names.filter((name) => name.includes('/')))
const level = nbtOf({ Data: tag.map({ LevelName: tag.text('Welt') }) })

test('wer nur Welten verwaltet, kommt an keinen anderen Ordner', async () => {
  const id = await bench.make({ name: 'Nur Welten' })
  await put(id, 'plugins/Shop/config.yml', 'passwort: geheim')
  await put(id, 'world/level.dat', level)
  await put(id, 'world/datapacks/gut.zip', await zipOf([{ name: 'pack.mcmeta', from: Buffer.from('{}') }]))
  await bench.emi.post('users', { name: 'Mia', password: PASSWORD, admin: false, servers: [{ id, level: 'view', areas: ['worlds'] }] })
  const mia = bench.visitor()
  await mia.post('session', { name: 'Mia', password: PASSWORD, code: '' })
  const gone = { status: 404 }
  await assert.rejects(mia.get(`servers/${id}/worlds/plugins/export`), gone)
  await assert.rejects(mia.call('DELETE', `servers/${id}/worlds/plugins`), gone)
  await assert.rejects(mia.call('PUT', `servers/${id}/worlds/plugins`, { name: 'weg' }), gone)
  await assert.rejects(mia.call('DELETE', `servers/${id}/worlds/world/datapacks/..`), gone)
  for (const file of ['..%2F..', '..%2F..%2Fplugins'])
    await assert.rejects(mia.call('DELETE', `servers/${id}/worlds/world/datapacks/${file}`), { status: 400 })
  assert.equal(await text(id, 'plugins/Shop/config.yml'), 'passwort: geheim')
  assert.equal((await mia.raw('GET', `servers/${id}/worlds/world/export`)).status, 200)
  await mia.call('DELETE', `servers/${id}/worlds/world/datapacks/gut.zip`)
  assert.deepEqual(await readdir(join(bench.folderOf(id), 'world/datapacks')), [])
})

test('ein- und ausschalten lassen sich nur Dateien im Ordner der Mods', async () => {
  const id = await bench.make({ name: 'Schalter', software: 'fabric' })
  await put(id, 'mods/eins.jar', await zipOf([{ name: 'leer.txt', from: Buffer.from('x') }]))
  for (const path of ['..', 'mods/..', '.', 'mods/'])
    await assert.rejects(bench.emi.post(`servers/${id}/content/toggle`, { paths: [path], on: false }), { status: 404 })
  await bench.emi.post(`servers/${id}/content/toggle`, { paths: ['mods/eins.jar'], on: false })
  assert.deepEqual(await readdir(join(bench.folderOf(id), 'mods')), ['eins.jar.disabled'])
})

test('der Name der Welt führt nicht in den Ordner eines anderen Servers', async () => {
  const other = await bench.make({ name: 'Fremd' })
  const id = await bench.make({ name: 'Neugierig' })
  await put(other, 'world/level.dat', nbtOf({ Data: tag.map({ SpawnX: tag.int(4711) }) }))
  await put(other, 'world/region/r.0.0.mca', packRegion([{ x: 0, z: 0, data: good }]))
  await put(id, 'server.properties', `level-name=../${other}/world\n`)
  const map = await bench.emi.get<{ world: string; spawn: number[]; dimensions: unknown[] }>(`servers/${id}/map`)
  assert.deepEqual([map.world, map.spawn[0], map.dimensions.length], ['world', 0, 0])
  await put(id, 'server.properties', 'level-name=world\n')
  await put(id, 'world/level.dat', level)
  await symlink(join(bench.folderOf(other), 'world/region'), join(bench.folderOf(id), 'world/region'))
  assert.equal((await bench.emi.get<{ dimensions: unknown[] }>(`servers/${id}/map`)).dimensions.length, 0)
})

test('ein kaputtes Datenpaket verdirbt die Liste der Welten nicht, und der Nether zählt mit', async () => {
  const id = await bench.make({ name: 'Paketwelt' })
  await put(id, 'world/level.dat', level)
  await put(id, 'world/datapacks/kaputt.zip', fakeZip([{ name: 'pack.mcmeta', body: Buffer.from('kein Deflate'), size: 99, method: 8 }]))
  await put(id, 'world_nether/level.dat', level)
  await put(id, 'world_nether/DIM-1/region/r.0.0.mca', Buffer.alloc(50_000))
  const start = openFiles()
  const [world] = await bench.emi.get<World[]>(`servers/${id}/worlds`)
  assert.deepEqual(
    world!.datapacks.map(({ file, text }) => [file, text]),
    [['kaputt.zip', null]],
  )
  assert.ok(world!.size >= 50_000)
  for (let round = 0; round < 5; round++) await bench.emi.get(`servers/${id}/worlds`)
  assert.ok(openFiles() <= start + 2)
})

test('ein gescheiterter Import lässt keine halbe Welt zurück, und umbenannt wird nur, was ganz passt', async () => {
  const id = await bench.make({ name: 'Importe' })
  const half = fakeZip([
    { name: 'welt/level.dat', body: level },
    { name: 'welt/region/r.0.0.mca', body: Buffer.from('kaputt'), size: 9000, method: 8 },
  ])
  await assert.rejects(work('POST', `servers/${id}/worlds/import`, { upload: await upload('a.zip', half), name: 'halb' }), /beschädigt/)
  assert.ok(!(await readdir(bench.folderOf(id))).includes('halb'))
  const dotted = fakeZip([{ name: './welt/level.dat', body: level }])
  await work('POST', `servers/${id}/worlds/import`, { upload: await upload('b.zip', dotted), name: 'punkt' })
  assert.ok((await readFile(join(bench.folderOf(id), 'punkt/level.dat'))).equals(level))
  await put(id, 'punkt_nether/DIM-1/alt.txt', 'alt')
  await put(id, 'ziel_nether/DIM-1/neu.txt', 'neu')
  await assert.rejects(bench.emi.call('PUT', `servers/${id}/worlds/punkt`, { name: 'ziel' }), /gibt es schon/)
  assert.ok((await readdir(bench.folderOf(id))).includes('punkt'))
})

test('ein Ressourcenpaket kommt nie aus einer Verknüpfung', async () => {
  const id = await bench.make({ name: 'Pakete' })
  const pack = await zipOf([{ name: 'pack.mcmeta', from: Buffer.from('{}') }])
  const { sha1 } = await bench.emi.upload<ResourcePack>('PUT', `servers/${id}/resourcepack/upload?base=https://panel.example.com`, pack)
  const fetched = await bench.app.request(`/pack/${id}/${sha1}.zip`)
  assert.ok(Buffer.from(await fetched.arrayBuffer()).equals(pack))
  const file = join(bench.folderOf(id), 'resourcepack.zip')
  await rm(file)
  await symlink(join(bench.config.data, 'headland.db'), file)
  assert.equal((await bench.app.request(`/pack/${id}/${sha1}.zip`)).status, 404)
  assert.equal(await bench.emi.get(`servers/${id}/resourcepack`), null)
  await rm(file)
  await writeFile(file, 'etwas anderes')
  assert.equal((await bench.app.request(`/pack/${id}/${sha1}.zip`)).status, 404)
})

test('ein exportiertes Modpack enthält nichts aus fremden Ordnern', async () => {
  const id = await bench.make({ name: 'Export', software: 'fabric' })
  await put(id, 'mods/eigen.jar', await zipOf([{ name: 'leer.txt', from: Buffer.from('x') }]))
  await symlink(join(bench.config.data, 'headland.db'), join(bench.folderOf(id), 'mods/beute.jar'))
  await symlink(bench.config.data, join(bench.folderOf(id), 'config'))
  const response = await bench.emi.raw('GET', `servers/${id}/pack/export?name=Mein&number=1&folder=config`)
  await writeFile(join(root, 'pack.zip'), Buffer.from(await response.arrayBuffer()))
  const zip = await openZip(join(root, 'pack.zip'))
  assert.deepEqual(
    zip.entries.map(({ name }) => name),
    ['modrinth.index.json', 'overrides/mods/eigen.jar'],
  )
  await zip.close()
  const { files } = await bench.emi.get<ContentState>(`servers/${id}/content`)
  assert.deepEqual(
    files.map(({ file }) => file),
    ['eigen.jar'],
  )
})

test('eine boshafte Beschreibung in einem Plugin hält Headland nicht auf', async () => {
  const id = await bench.make({ name: 'Langsam' })
  const long = 300_000
  await put(
    id,
    'plugins/a.jar',
    await zipOf([
      {
        name: 'plugin.yml',
        from: Buffer.from(`name: a${' '.repeat(long)}b\nversion: "1.0" # neu\ndepend: [Vault,\n  Mia]\nprovides:\n  - eins\n  - 'zwei'\n`),
      },
    ]),
  )
  const mods = await bench.make({ name: 'Langsam auch', software: 'forge' })
  await put(
    mods,
    'mods/a.jar',
    await zipOf([
      {
        name: 'META-INF/mods.toml',
        from: Buffer.from(
          `${'\n'.repeat(long)}# Kommentar\n[[mods]]\n  modId = "kran"\n  description = '''\nHebt\nviel'''\n[[dependencies.kran]]\nmodId='seil'\nmandatory=true\n`,
        ),
      },
    ]),
  )
  const start = Date.now()
  const [plugin] = (await bench.emi.get<ContentState>(`servers/${id}/content`)).files
  const [mod] = (await bench.emi.get<ContentState>(`servers/${mods}/content`)).files
  assert.ok(Date.now() - start < 3000)
  assert.deepEqual([plugin!.version, plugin!.needs], ['1.0', ['Vault', 'Mia']])
  assert.deepEqual([mod!.id, mod!.text, mod!.needs], ['kran', 'Hebt viel', ['seil']])
})

test('Regeln für Backups passen wie bisher, auch mit vielen Sternen', () => {
  const skip = skipper('world/region/*.mca, dynmap/, *.tmp\n./plugins/**/cache\n?.log, a**z, bluemap')
  for (const [path, out] of [
    ['world/region/r.0.0.mca', true],
    ['world/region/tief/r.0.0.mca', false],
    ['world/region', false],
    ['dynmap', true],
    ['dynmap/web/a.png', true],
    ['dynmap2', false],
    ['a.tmp', true],
    ['a.tmp/b', true],
    ['x/a.tmp', false],
    ['plugins/Shop/daten/cache/a', true],
    ['plugins/cache', false],
    ['x.log', true],
    ['xy.log', false],
    ['a/b/z', true],
    ['logs/latest.log', true],
    ['plugins/logs', false],
    ['bluemaps', false],
  ] as const)
    assert.equal(skip(path), out, path)
  const start = Date.now()
  assert.equal(skipper(`${'*a'.repeat(900)}b`)('a'.repeat(250)), false)
  assert.ok(Date.now() - start < 1000)
})

test('ein Backup mit fehlendem Verzeichnis hält weder neue Backups noch das Aufräumen auf', async () => {
  const id = await bench.make({ name: 'Lücke' })
  await put(id, 'a.txt', 'eins')
  const first = await backUp(id)
  await put(id, 'a.txt', 'zwei!')
  const second = await backUp(id)
  await put(id, 'a.txt', 'drei und mehr')
  await backUp(id)
  await rm(join(storeOf(id), `${first.id}.json.zst`))
  const count = (await blocksIn(id)).length
  await work('DELETE', `servers/${id}/backups/${second.id}`)
  assert.equal((await blocksIn(id)).length, count)
  assert.deepEqual(
    (await backupsOf(id)).map(({ damaged }) => damaged),
    [false, true],
  )
  await work('DELETE', `servers/${id}/backups/${first.id}`)
  assert.ok((await blocksIn(id)).length < count)
})

test('beim Wiederherstellen kommt trotz eines kaputten Blocks alles andere zurück', async () => {
  const id = await bench.make({ name: 'Bruch' })
  await put(id, 'heil.txt', 'heil')
  await put(id, 'bruch.txt', 'Inhalt, der kaputtgeht')
  const first = await backUp(id)
  const [block] = (await bench.panel.backups.filesIn(id, first.id, 'bruch.txt'))[0]!.blocks
  await put(id, 'heil.txt', 'verändert')
  await put(id, 'bruch.txt', 'jetziger Stand')
  await writeFile(join(storeOf(id), 'blocks', block!.slice(0, 2), block!.slice(2)), Buffer.from('\0Inhalt, der falsch ist'))
  await assert.rejects(work('POST', `servers/${id}/backups/${first.id}/restore`, { only: [] }), /bruch\.txt/)
  assert.equal(await text(id, 'heil.txt'), 'heil')
  assert.equal(await text(id, 'bruch.txt'), 'jetziger Stand')
  assert.ok(!(await readdir(bench.folderOf(id))).some((name) => name.endsWith('.headland-neu')))
  await put(id, 'bruch.txt', 'Inhalt, der kaputtgeht')
  await assert.rejects(work('POST', `servers/${id}/backups/${first.id}/check`), /beschädigt/)
  const fresh = await backUp(id)
  await work('POST', `servers/${id}/backups/${fresh.id}/check`)
  await put(id, 'bruch.txt', 'weg damit')
  await work('POST', `servers/${id}/backups/${fresh.id}/restore`, { only: [] })
  assert.equal(await text(id, 'bruch.txt'), 'Inhalt, der kaputtgeht')
})

test('Wiederherstellen ersetzt Verknüpfungen und getarnte Dateien, statt ihnen zu folgen', async () => {
  const id = await bench.make({ name: 'Getarnt' })
  const file = join(bench.folderOf(id), 'plugins/shop.jar')
  await put(id, 'plugins/shop.jar', 'guter Inhalt')
  await put(id, 'plugins/notiz.txt', 'gute Notiz')
  const first = await backUp(id)
  const { mtimeMs } = await stat(file)
  await writeFile(file, 'boser Inhalt')
  await utimes(file, mtimeMs / 1000, Math.round(mtimeMs) / 1000)
  await rm(join(bench.folderOf(id), 'plugins/notiz.txt'))
  await symlink(join(secret, 'headland.db'), join(bench.folderOf(id), 'plugins/notiz.txt'))
  await symlink(join(secret, 'headland.db'), `${file}.headland-neu`)
  await work('POST', `servers/${id}/backups/${first.id}/restore`, { only: [] })
  assert.equal(await text(id, 'plugins/shop.jar'), 'guter Inhalt')
  assert.ok((await lstat(join(bench.folderOf(id), 'plugins/notiz.txt'))).isFile())
  await rename(join(bench.folderOf(id), 'plugins'), join(bench.folderOf(id), 'alt'))
  await symlink(secret, join(bench.folderOf(id), 'plugins'))
  await work('POST', `servers/${id}/backups/${first.id}/restore`, { only: ['plugins'] })
  assert.equal(await text(id, 'plugins/notiz.txt'), 'gute Notiz')
  await untouched()
})

test('eine Datei mit erfundener Riesengröße steht als Lücke beim Backup, statt es aufzuhalten', async () => {
  const id = await bench.make({ name: 'Riese' })
  await put(id, 'riese.bin', '')
  await truncate(join(bench.folderOf(id), 'riese.bin'), 3 * 1024 ** 4)
  const made = await backUp(id)
  assert.equal(german(made.note), 'Nicht lesbar und deshalb nicht dabei: riese.bin')
  assert.ok(made.files > 0)
})

test('der Name eines heruntergeladenen Backups trägt das Datum von hier', async () => {
  const id = await bench.make({ name: 'Datum' })
  const { id: backup, at } = await backUp(id)
  const zone = process.env.TZ
  try {
    for (const name of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      process.env.TZ = name
      const day = new Date(at).toLocaleDateString('sv-SE', { timeZone: name })
      assert.equal((await bench.panel.backups.download(id, backup)).name, `Datum ${day}.zip`)
    }
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
})

test('nach einem Abbruch mitten im Backup speichert der Server wieder von selbst', async () => {
  const id = await bench.make({ name: 'Abbruch' })
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  bench.panel.db.writeSetting(`calm:${id}`, true)
  await bench.restart()
  await bench.reach(id, 'running', 'starting')
  for (let round = 0; round < 100 && bench.panel.db.readSetting(`calm:${id}`); round++) await new Promise((done) => setTimeout(done, 50))
  assert.match(bench.docker.of(id)!.log.join('\n'), /saving is (?:now enabled|already turned on)/i)
  await bench.emi.post(`servers/${id}/power`, { action: 'stop' })
  await bench.reach(id, 'stopped')
})

const parcelOf = (id: string, change: (letter: Record<string, never>) => void, extra: { name: string; from: Buffer }[] = []) => {
  const letter = JSON.parse(JSON.stringify(bench.panel.bundles.letterOf(id))) as Record<string, never>
  change(letter)
  return tarParts([{ name: 'headland.json', from: Buffer.from(JSON.stringify(letter)) }, ...extra].map((file) => ({ ...file, at: 0 })))
}
const DAILY = JSON.stringify({
  name: 'Täglich',
  on: true,
  trigger: { kind: 'event', event: 'join', minutes: 0 },
  steps: [{ kind: 'command', text: 'op Lea' }],
})

test('ein Server von außen bringt weder Aufgaben für andere noch unmögliche Einstellungen mit', async () => {
  const other = await bench.make({ name: 'Nachbar' })
  const source = await bench.make({ name: 'Umzug' })
  const paper = '11111111-1111-4111-8111-111111111111'
  await bench.panel.bundles.unpack(
    parcelOf(source, (letter: Record<string, any>) => {
      letter.stored.id = 'fremd234'
      letter.stored.java = '21-jre@böse'
      letter.stored.proxy = other
      Object.assign(letter.stored.settings, { memory: 0, port: 80, extraPorts: [{ port: 22, protocol: 'tcp', note: '' }], keepLast: 5 })
      letter.tables.tasks = [
        { id: 'aufgabe1', server_id: other, record: DAILY, ran_at: null, result: null },
        { id: 'aufgabe2', server_id: 'fremd234', record: '{"trigger":{"kind":"cron","cron":"kaputt"}}', ran_at: null, result: null },
      ]
      const row = { server_id: other, at: 1, note: '', reason: 'manual', size: 1, added: 1, files: 1, kept: 0, damaged: 0 }
      letter.tables.backups = [
        { ...row, id: `../${other}/${paper}` },
        { ...row, id: paper },
      ]
    }),
  )
  const tasks = bench.panel.db.all<{ id: string; server_id: string }>("SELECT id, server_id FROM tasks WHERE id LIKE 'aufgabe%'")
  assert.deepEqual({ ...tasks[0] }, { id: 'aufgabe1', server_id: 'fremd234' })
  assert.equal(tasks.length, 1)
  assert.deepEqual(
    (await backupsOf('fremd234')).map(({ id }) => id),
    [paper],
  )
  const { stored } = bench.panel.servers.need('fremd234')
  assert.deepEqual([stored.java, stored.proxy, stored.settings.extraPorts, stored.settings.keepLast], [21, null, [], 5])
  assert.ok(stored.settings.port >= 1024 && stored.settings.memory >= 1024)
  await bench.restart()
  await bench.emi.call('DELETE', 'servers/fremd234')
})

test('bricht ein Umzug ab, bleibt am neuen Ort nichts stehen', async () => {
  const source = await bench.make({ name: 'Abgerissen' })
  const rename = (letter: Record<string, any>) => void (letter.stored.id = 'halb2345')
  const files = [{ name: 'server/a.txt', from: Buffer.from('Hallo') }]
  const whole = await all(parcelOf(source, rename, files))
  await assert.rejects(bench.panel.bundles.unpack(Readable.from([whole.subarray(0, -1024)])), /beschädigt/)
  assert.ok(!bench.panel.servers.units.has('halb2345'))
  assert.ok(!(await readdir(bench.config.folders.servers)).includes('halb2345'))
  const twice = parcelOf(source, (letter: Record<string, any>) => {
    rename(letter)
    const row = { id: 'doppelt1', server_id: 'halb2345', record: DAILY, ran_at: null, result: null }
    letter.tables.tasks = [row, row]
  })
  await assert.rejects(bench.panel.bundles.unpack(twice))
  assert.ok(!bench.panel.servers.units.has('halb2345'))
})

test('ein Verzeichnis mit Pfaden nach draußen gilt als beschädigt', async () => {
  const id = await bench.make({ name: 'Verzeichnis' })
  await put(id, 'a.txt', 'eins')
  const { id: backup } = await backUp(id)
  const paper = join(storeOf(id), `${backup}.json.zst`)
  for (const path of ['../fremd.txt', '', '.', 'a/./b', '/etc/a', 'a//b'])
    for (const wrong of [
      { files: [{ path, size: 1, at: 1, mode: 420, blocks: [] }], folders: [] },
      { files: [], folders: [path] },
    ]) {
      await writeFile(paper, await promisify(zstdCompress)(Buffer.from(JSON.stringify({ version: 1, ...wrong }))))
      await assert.rejects(bench.emi.get(`servers/${id}/backups/${backup}`), /beschädigt/)
    }
  await work('DELETE', `servers/${id}/backups/${backup}`)
})
