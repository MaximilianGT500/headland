import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { openChunk, slotsOf } from '../server/anvil.ts'
import type { FileContent, Job, PlayerProfile, Version } from '../shared/types.ts'
import { diffOf } from '../web/src/lib/diff.ts'
import { nbtOf, regionOf, tag, type FakeChunk } from '../server/demo/region.ts'
import { german, openBench, type Bench } from './werkzeug.ts'

const EMI = '11111111-2222-4333-8444-555555555555'

let bench: Bench
let id = ''
before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Gestern' })
})
after(() => bench.close())

const put = async (path: string, content: string | Buffer) => {
  const file = join(bench.folderOf(id), path)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content)
}
const work = async (path: string, body: unknown = {}) => bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/${path}`, body))
const backup = () => work('backups', { note: '' })

test('der Verlauf einer Datei zeigt jede Fassung einmal', async () => {
  await put('config/spiel.yml', 'pvp: true\n')
  await backup()
  await backup()
  await put('config/spiel.yml', 'pvp: false\n')
  await backup()
  const versions = await bench.emi.get<Version[]>(`servers/${id}/files/history?path=config/spiel.yml`)
  assert.deepEqual(
    versions.map(({ size }) => size),
    [11, 10],
  )
  const old = await bench.emi.get<FileContent>(`servers/${id}/files/past?path=config/spiel.yml&backup=${versions[1]!.backup}`)
  assert.equal(old.text, 'pvp: true\n')
  assert.deepEqual(await bench.emi.get(`servers/${id}/files/history?path=../../geheim`), [])
  await assert.rejects(bench.emi.get(`servers/${id}/files/past?path=fehlt.yml&backup=${versions[0]!.backup}`), { status: 404 })
})

test('ein früherer Spielerstand lässt sich ansehen und zurückholen', async () => {
  const state = (item: string, level: number) =>
    nbtOf({
      XpLevel: tag.int(level),
      Inventory: tag.list([tag.map({ Slot: tag.byte(0), id: tag.text(`minecraft:${item}`), count: tag.int(1) })]),
    })
  await put('world/level.dat', nbtOf({ Data: tag.map({}) }))
  await put(`world/playerdata/${EMI}.dat`, state('diamond_sword', 30))
  await put('ops.json', JSON.stringify([{ uuid: EMI, name: 'Emi', level: 4 }]))
  await backup()
  await put(`world/playerdata/${EMI}.dat`, state('stick', 0))
  const now = await bench.emi.get<PlayerProfile>(`servers/${id}/players/${EMI}`)
  assert.equal(now.inventory[0]!.id, 'stick')
  const versions = await bench.emi.get<Version[]>(`servers/${id}/players/${EMI}/versions`)
  assert.equal(versions.length, 1)
  const old = await bench.emi.get<PlayerProfile>(`servers/${id}/players/${EMI}?backup=${versions[0]!.backup}`)
  assert.equal(old.inventory[0]!.id, 'diamond_sword')
  assert.equal(old.xp, 30)
  await bench.emi.post(`servers/${id}/players/${EMI}/versions`, { backup: versions[0]!.backup })
  assert.equal((await bench.emi.get<PlayerProfile>(`servers/${id}/players/${EMI}`)).xp, 30)
  assert.deepEqual(await readFile(join(bench.folderOf(id), `world/playerdata/${EMI}.dat_old`)), state('stick', 0))
})

test('nur der gewählte Ausschnitt kommt aus dem Backup zurück', async () => {
  const chunks = (block: string): FakeChunk[] => [
    { x: 0, z: 0, block, minutes: 5 },
    { x: 1, z: 0, block, minutes: 5 },
    { x: 2, z: 3, block, minutes: 5 },
  ]
  const region = 'world/region/r.0.0.mca'
  const read = async () => {
    const file = await readFile(join(bench.folderOf(id), region))
    return new Map(slotsOf(file).map((slot) => [slot.index, openChunk(file, slot)!.toString('latin1')]))
  }
  await put(region, regionOf(chunks('minecraft:grass_block')))
  await backup()
  const good = await read()
  await put(region, regionOf(chunks('minecraft:tnt')))
  const bad = await read()
  const [newest] = await bench.emi.get<Version[]>(`servers/${id}/files/history?path=${region}`)
  const wish = { dimension: 'minecraft:overworld', from: [1, 0], to: [2, 1], backup: newest!.backup }
  const job = await work('worlds/world/section', wish)
  assert.deepEqual(job.result, { chunks: 1 })
  const mixed = await read()
  assert.equal(mixed.get(0), bad.get(0))
  assert.equal(mixed.get(1), good.get(1))
  assert.equal(mixed.get(2 + 3 * 32), bad.get(2 + 3 * 32))
  await work('worlds/world/section', { ...wish, from: [0, 0], to: [0, 0], backup: null })
  assert.deepEqual([...(await read()).keys()], [1, 2 + 3 * 32])
  await assert.rejects(work('worlds/world/section', { ...wish, from: [40, 40], to: [41, 41] }), /noch keine Chunks/)
  await assert.rejects(work('worlds/world/section', { ...wish, from: [0, 0], to: [500, 500] }), { status: 400 })
  const [saved] = (await bench.emi.get<{ backups: { note: never }[] }>(`servers/${id}/backups`)).backups
  assert.match(german(saved!.note), /^Vor dem Ausschnitt bei X/)
})

test('der Vergleich findet geänderte, neue und gelöschte Zeilen', () => {
  const lines = diffOf('eins\nzwei\ndrei\nvier', 'eins\nzwo\ndrei\nvier\nfünf')
  assert.deepEqual(
    lines.map(({ kind, text }) => `${kind} ${text}`),
    ['same eins', 'less zwei', 'more zwo', 'same drei', 'same vier', 'more fünf'],
  )
  assert.deepEqual(
    diffOf('a\nb', 'a\nb').map(({ kind }) => kind),
    ['same', 'same'],
  )
})
