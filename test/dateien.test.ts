import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { colorOf } from '../server/colors.ts'
import { outsideOf, paintRegion, slotsOf, trimRegion } from '../server/anvil.ts'
import { unpackLz4 } from '../server/lz4.ts'
import { inside } from '../server/files.ts'
import { aliasOf, setTomlSection, setTomlValue, setYaml } from '../server/network.ts'
import { readNbt } from '../server/nbt.ts'
import { changeProperties, parseProperties } from '../server/properties.ts'
import { unpack } from '../server/archive.ts'
import { openZip, safeName } from '../server/zip.ts'
import { zipOf } from '../server/demo/services.ts'
import { nbtOf, regionOf, tag } from '../server/demo/region.ts'
import { emptyFolder } from './werkzeug.ts'

const has = (program: string) => spawnSync(program, ['--version']).status === 0
let folder: Awaited<ReturnType<typeof emptyFolder>>
before(async () => (folder = await emptyFolder()))
after(() => folder.remove())

test('server.properties behält Kommentare, Reihenfolge und Umlaute', () => {
  const text = '#Minecraft server properties\nmotd=Hallo \\u00a7aWelt\nlevel-type=minecraft\\:normal\npvp=true\n'
  assert.deepEqual(parseProperties(text), { motd: 'Hallo §aWelt', 'level-type': 'minecraft:normal', pvp: 'true' })
  const changed = changeProperties(text, { motd: 'Schöne Grüße\nZeile 2', 'max-players': '30' })
  assert.match(changed, /^#Minecraft server properties\nmotd=Sch\\u00f6ne Gr\\u00fc\\u00dfe\\nZeile 2\n/)
  assert.deepEqual(parseProperties(changed), {
    motd: 'Schöne Grüße\nZeile 2',
    'level-type': 'minecraft:normal',
    pvp: 'true',
    'max-players': '30',
  })
})

test('kein Pfad führt aus dem Ordner des Servers heraus', async () => {
  const root = join(folder.path, 'server')
  await mkdir(join(root, 'plugins'), { recursive: true })
  await writeFile(join(folder.path, 'geheim.txt'), 'geheim')
  await symlink(folder.path, join(root, 'hinaus'))
  assert.equal(await inside(root, 'plugins/neu.yml'), join(root, 'plugins/neu.yml'))
  assert.equal(await inside(root, '/plugins'), join(root, 'plugins'))
  await assert.rejects(inside(root, '../geheim.txt'), /außerhalb/)
  await assert.rejects(inside(root, 'plugins/../../geheim.txt'), /außerhalb/)
  await assert.rejects(inside(root, 'hinaus/geheim.txt'), /führt aus dem Server heraus/)
  await assert.rejects(inside(root, 'a\0b'), /geht nicht/)
})

test('Archive packen und entpacken sich selbst und mit fremden Programmen', async () => {
  const big = Buffer.from('Zeile mit Inhalt\n'.repeat(50_000))
  const file = join(folder.path, 'eigenes.zip')
  await writeFile(
    file,
    await zipOf([
      { name: 'ordner/groß.txt', from: big },
      { name: 'leer.txt', from: Buffer.alloc(0) },
    ]),
  )
  await unpack(file, join(folder.path, 'eigenes'))
  assert.ok((await readFile(join(folder.path, 'eigenes/ordner/groß.txt'))).equals(big))
  if (has('python3'))
    assert.equal(
      execFileSync('python3', ['-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip(),len(z.infolist()))', file], {
        encoding: 'utf8',
      }).trim(),
      'None 2',
    )
  execFileSync('tar', ['-czf', join(folder.path, 'fremd.tar.gz'), '-C', join(folder.path, 'eigenes'), '.'])
  assert.equal(await unpack(join(folder.path, 'fremd.tar.gz'), join(folder.path, 'fremd')), 2)
  assert.ok((await readFile(join(folder.path, 'fremd/ordner/groß.txt'))).equals(big))
})

test('ein Archiv schreibt nichts außerhalb des Ziels', async () => {
  assert.equal(safeName('../oben.txt'), null)
  assert.equal(safeName('/etc/passwd'), 'etc/passwd')
  assert.equal(safeName('C:\\Windows\\a.txt'), null)
  assert.equal(safeName('ordner\\datei.txt'), 'ordner/datei.txt')
  assert.equal(safeName('ordner/./datei.txt'), 'ordner/datei.txt')
})

test('beschädigte Archive werden abgelehnt', async () => {
  const file = join(folder.path, 'kaputt.zip')
  await writeFile(file, Buffer.from('PK das ist nichts'))
  await assert.rejects(openZip(file))
})

test('Einträge in YAML und TOML landen an der richtigen Stelle', () => {
  const yaml = 'proxies:\n  bungee-cord:\n    online-mode: true\n  velocity:\n    enabled: false\n    secret: alt\nspam: 1\n'
  assert.equal(setYaml(yaml, ['proxies', 'velocity', 'enabled'], 'true'), yaml.replace('enabled: false', 'enabled: true'))
  assert.equal(setYaml('', ['a', 'b'], '1'), 'a:\n  b: 1')
  const toml = 'bind = "0.0.0.0:1"\n\n[servers]\nalt = "1"\n\n[advanced]\nzahl = 1\n'
  assert.equal(setTomlValue(toml, 'bind', '"x"').split('\n')[0], 'bind = "x"')
  assert.equal(setTomlSection(toml, 'servers', ['neu = "2"']), 'bind = "0.0.0.0:1"\n\n[servers]\nneu = "2"\n\n[advanced]\nzahl = 1\n')
  assert.equal(aliasOf('Mias schöner Garten'), 'mias-schoener-garten')
})

test('NBT wird gepackt und ungepackt gelesen', () => {
  const data = nbtOf({
    Data: tag.map({ LevelName: tag.text('Süd'), Time: tag.long(24_000), spawn: tag.map({ pos: tag.ints([8, 64, -8]) }) }),
  })
  for (const raw of [data, gzipSync(data)]) {
    const { Data } = readNbt(raw) as { Data: { LevelName: string; Time: bigint; spawn: { pos: Int32Array } } }
    assert.equal(Data.LevelName, 'Süd')
    assert.equal(Data.Time, 24_000n)
    assert.deepEqual([...Data.spawn.pos], [8, 64, -8])
  }
})

const chunks = [
  { x: 0, z: 0, block: 'minecraft:grass_block', minutes: 90 },
  { x: 1, z: 0, block: 'minecraft:water', minutes: 0 },
  { x: 31, z: 31, block: 'minecraft:sand', minutes: 1 },
]

test('die Karte malt jeden Chunk an seinen Platz', () => {
  const { pixels, chunks: drawn } = paintRegion(regionOf(chunks), false)
  const at = (x: number, z: number) => [...pixels.subarray((z * 512 + x) * 4, (z * 512 + x) * 4 + 4)]
  assert.equal(drawn, 3)
  const [red, green, blue] = at(8, 8) as [number, number, number]
  assert.ok(green > red && green > blue)
  assert.ok(at(20, 8)[2]! > at(20, 8)[0]!)
  assert.equal(at(500, 500)[3], 255)
  assert.equal(at(100, 100)[3], 0)
})

test('auch die Blöcke aus 26.3 und 26.4 haben ihre Farbe', () => {
  const unknown = colorOf('minecraft:gibt_es_nicht')
  for (const name of [
    'poplar_log',
    'red_poplar_leaves',
    'white_wool_slab',
    'red_concrete_stairs',
    'sulfur',
    'cinnabar',
    'chiseled_soulshale',
    'icicle',
  ])
    assert.notEqual(colorOf(`minecraft:${name}`), unknown, name)
  assert.notEqual(colorOf('minecraft:red_poplar_leaves'), colorOf('minecraft:yellow_poplar_leaves'))
})

test('die Karte liest Blöcke in der alten und in der neuen Schreibweise', () => {
  const pictures = (['names', 'ids', 'mixed'] as const).map((form) => paintRegion(regionOf(chunks, undefined, form), false))
  for (const { pixels, chunks: drawn } of pictures) {
    assert.equal(drawn, 3)
    assert.deepEqual(pixels, pictures[0]!.pixels)
  }
})

test('ein Chunk, der für die Region zu groß ist, liegt daneben und erscheint trotzdem', async () => {
  const folderOfRegion = join(folder.path, 'gross/region')
  await mkdir(folderOfRegion, { recursive: true })
  const region = regionOf([{ x: 33, z: -30, block: 'minecraft:sand', minutes: 1 }])
  const [slot] = slotsOf(region)
  await writeFile(
    join(folderOfRegion, 'c.33.-30.mcc'),
    region.subarray(slot!.start + 5, slot!.start + 4 + region.readUInt32BE(slot!.start)),
  )
  region[slot!.start + 4] = 0x82
  assert.equal(paintRegion(region, false).chunks, 0)
  assert.equal(paintRegion(region, false, outsideOf(join(folderOfRegion, 'r.1.-1.mca'))).chunks, 1)
})

test('mit LZ4 gepackte Chunks erscheinen ebenso', () => {
  const block = (data: Buffer) => {
    const parts: Buffer[] = []
    if (data.length < 15) parts.push(Buffer.from([data.length << 4]))
    else {
      const rest = data.length - 15
      parts.push(Buffer.from([0xf0]), Buffer.alloc(Math.floor(rest / 255), 255), Buffer.from([rest % 255]))
    }
    parts.push(data)
    const body = Buffer.concat(parts)
    const head = Buffer.concat([Buffer.from('LZ4Block'), Buffer.from([0x26]), Buffer.alloc(12)])
    head.writeUInt32LE(body.length, 9)
    head.writeUInt32LE(data.length, 13)
    const end = Buffer.concat([Buffer.from('LZ4Block'), Buffer.from([0x16]), Buffer.alloc(12)])
    return Buffer.concat([head, body, end])
  }
  assert.equal(paintRegion(regionOf(chunks, { kind: 4, work: block }), false).chunks, 3)
  assert.throws(() => unpackLz4(Buffer.alloc(40)), /beschädigt/)
})

test('beim Verkleinern bleiben nur Chunks, in denen jemand war', async () => {
  const region = join(folder.path, 'welt/region/r.0.0.mca')
  await mkdir(join(folder.path, 'welt/region'), { recursive: true })
  await writeFile(region, regionOf(chunks))
  const size = (await readFile(region)).length
  assert.deepEqual(trimRegion(region, 2 * 1200, false), { chunks: 3, dropped: 2, before: size, after: size - 2 * 4096 })
  assert.equal((await readFile(region)).length, size)
  trimRegion(region, 2 * 1200, true)
  const left = paintRegion(await readFile(region), false)
  assert.equal(left.chunks, 1)
  assert.equal(left.pixels[3 + (8 * 512 + 8) * 4], 255)
})
