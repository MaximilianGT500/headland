import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import type { Storage, Weight } from '../shared/storage.ts'
import { openBench, type Bench } from './werkzeug.ts'

const DAY = 24 * 3_600_000
let bench: Bench
let id = ''
const put = async (path: string, size: number, days = 0) => {
  const target = join(bench.folderOf(id), path)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, Buffer.alloc(size))
  const at = new Date(Date.now() - days * DAY)
  await utimes(target, at, at)
}
before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Survival' })
})
after(() => bench.close())

test('der Speicherplatz ist nach Welten, Plugins, Daten und Protokollen sortiert', async () => {
  await put('world/level.dat', 100)
  await put('world/region/r.0.0.mca', 50_000)
  await put('world_nether/DIM-1/region/r.0.0.mca', 1000)
  await put('world_nether/level.dat', 100)
  await put('plugins/Karte.jar', 9000)
  await put('plugins/Karte/tiles.db', 20_000)
  await put('logs/latest.log', 500)
  await put('logs/2026-11-01-1.log.gz', 700, 50)
  await put('logs/2026-12-20-1.log.gz', 300, 5)
  await put('crash-reports/crash-1.txt', 400, 40)
  await put('java_pid1.hprof', 30_000, 40)
  const state = await bench.emi.get<Storage>(`servers/${id}/storage?days=30`)
  const sizeOf = (heap: string) => state.heaps.find((entry) => entry.heap === heap)?.bytes
  assert.deepEqual(['worlds', 'content', 'data', 'logs', 'reports'].map(sizeOf), [51_200, 9000, 20_000, 1500, 30_400])
  assert.equal(state.heaps[0]!.heap, 'worlds')
  assert.deepEqual(
    state.heaps[0]!.parts.map(({ name }) => name),
    ['world', 'world_nether'],
  )
  assert.deepEqual(
    [state.waste.logs, state.waste.reports],
    [
      { bytes: 700, files: 1 },
      { bytes: 30_400, files: 2 },
    ],
  )
})

test('Aufräumen löscht nur, was alt genug ist, und nie das laufende Protokoll', async () => {
  const gone = await bench.emi.post<Weight>(`servers/${id}/storage/clean`, { kinds: ['logs', 'reports'], days: 30 })
  assert.deepEqual(gone, { bytes: 31_100, files: 3 })
  const there = (path: string) => existsSync(join(bench.folderOf(id), path))
  assert.deepEqual(['logs/latest.log', 'logs/2026-12-20-1.log.gz', 'logs/2026-11-01-1.log.gz', 'java_pid1.hprof'].map(there), [
    true,
    true,
    false,
    false,
  ])
  await bench.emi.post(`servers/${id}/storage/clean`, { kinds: ['logs'], days: 0 })
  assert.deepEqual(['logs/latest.log', 'logs/2026-12-20-1.log.gz'].map(there), [true, false])
  await assert.rejects(bench.emi.post(`servers/${id}/storage/clean`, { kinds: ['welten'], days: 0 }), /./)
  assert.ok(there('world/region/r.0.0.mca'))
})
