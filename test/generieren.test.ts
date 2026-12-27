import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { GenerateInfo, Generating, ServerDetail } from '../shared/types.ts'
import { german, openBench, until, type Bench } from './werkzeug.ts'

let bench: Bench
before(async () => {
  bench = await openBench()
})
after(() => bench.close())

const power = async (id: string, action: 'start' | 'stop' | 'restart') => {
  await bench.emi.post(`servers/${id}/power`, { action })
  await bench.reach(id, action === 'stop' ? 'stopped' : 'running')
}
const info = (id: string) => bench.emi.get<GenerateInfo>(`servers/${id}/generate`)
const now = async (id: string) => (await bench.emi.get<ServerDetail>(`servers/${id}`)).generating
const state = (id: string, wanted: Generating['state'] | null) =>
  until(async () => {
    const found = await now(id)
    return (found?.state ?? null) === wanted && { found }
  }, `der Zustand ${wanted}`)
const begin = (id: string, radius = 2000, realm = 'overworld') => bench.emi.post(`servers/${id}/generate`, { radius, realm })
const act = (id: string, action: string) => bench.emi.call('PUT', `servers/${id}/generate`, { action })
const logOf = (id: string) => bench.docker.of(id)!.log.join('\n')

test('Ohne Chunky installiert Headland es, startet neu und erzeugt die Welt', async () => {
  const id = await bench.make({ name: 'Weites Land' })
  await power(id, 'start')
  assert.deepEqual(await info(id), { installed: false, needs: 'restart' })
  await begin(id, 800)
  await assert.rejects(begin(id), /entsteht gerade schon/)
  const { found } = await state(id, 'done')
  assert.deepEqual([found!.world, found!.chunks, found!.share], ['minecraft:overworld', 10_000, 1])
  assert.ok((await readdir(join(bench.folderOf(id), 'plugins'))).some((name) => /^chunky/i.test(name)))
  assert.match(logOf(id), /World changed to minecraft:overworld[\s\S]*Radius changed to 800[\s\S]*Task started/)
  assert.deepEqual(await info(id), { installed: true, needs: 'nothing' })
  const lines = bench.panel.servers.need(id).console.text()
  assert.ok(!lines.some((line) => /Task running|Unknown or incomplete/.test(line)))
  assert.ok(lines.some((line) => /Task finished for minecraft:overworld/.test(line)))
  await act(id, 'cancel')
  assert.equal(await now(id), null)
})

test('Ein gestoppter Server startet dafür, ein geladenes Chunky braucht keinen Neustart', async () => {
  const id = await bench.make({ name: 'Ruhe' })
  assert.deepEqual(await info(id), { installed: false, needs: 'start' })
  await begin(id, 400, 'the_nether')
  const { found } = await state(id, 'done')
  assert.equal(found!.world, 'minecraft:the_nether')
  const { startedAt } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await begin(id, 400)
  await state(id, 'running')
  assert.equal((await bench.emi.get<ServerDetail>(`servers/${id}`)).startedAt, startedAt)
  await state(id, 'done')
})

test('Anhalten, fortsetzen, abbrechen und nach einem Neustart weitermachen', async () => {
  const id = await bench.make({ name: 'Pause' })
  await begin(id, 20_000)
  await state(id, 'running')
  await act(id, 'pause')
  await state(id, 'paused')
  await act(id, 'continue')
  await state(id, 'running')
  await power(id, 'restart')
  await state(id, 'running')
  await act(id, 'cancel')
  await state(id, null)
  await assert.rejects(act(id, 'continue'), /nichts mehr fortzusetzen/)
  assert.equal(bench.panel.servers.need(id).stored.generate, undefined)
})

test('Während die Welt entsteht, legt sich ein leerer Server nicht schlafen', async () => {
  const id = await bench.make({ name: 'Wach' })
  await begin(id, 20_000)
  await state(id, 'running')
  const unit = bench.panel.servers.need(id)
  unit.stored.settings.sleep = 1
  unit.emptySince = Date.now() - 10 * 60_000
  await new Promise((done) => setTimeout(done, 5200))
  assert.equal(unit.state, 'running')
  await act(id, 'cancel')
  unit.stored.settings.sleep = 0
})

test('Was Chunky ablehnt, steht im Klartext da', async () => {
  const id = await bench.make({ name: 'Ohne Ende' })
  await writeFile(join(bench.folderOf(id), 'ohne-ende'), '')
  await begin(id, 500, 'the_end')
  const { found } = await state(id, 'failed')
  assert.match(german(found!.note!), /^Chunky meldet: World world_the_end not found/)
  await assert.rejects(begin(id, 20), { status: 400 })
  const vanilla = await bench.make({ name: 'Original', software: 'vanilla' })
  await assert.rejects(begin(vanilla), /Wechsle zu Paper oder Fabric/)
})

test('Ein Chunky, das der Server nicht lädt, führt zu einer klaren Meldung statt zu einer Schleife', async () => {
  const id = await bench.make({ name: 'Störrisch' })
  await begin(id, 400)
  await state(id, 'done')
  const container = bench.docker.of(id)!
  container.loaded = []
  const begun = bench.panel.servers.need(id).startedAt
  await begin(id, 400)
  await until(() => bench.panel.servers.need(id).startedAt !== begun, 'der Neustart', 15_000)
  await state(id, 'done')
})

test('Alte Paper-Versionen legen sich ohne Spieler nicht mitten in der Arbeit hin', async () => {
  const id = await bench.make({ name: 'Älter', version: '1.21.11' })
  await mkdir(join(bench.folderOf(id), 'plugins'), { recursive: true })
  await begin(id, 400)
  await state(id, 'done')
  assert.match(await readFile(join(bench.folderOf(id), 'server.properties'), 'utf8'), /^pause-when-empty-seconds=0$/m)
  assert.ok(existsSync(join(bench.folderOf(id), 'plugins')))
})
