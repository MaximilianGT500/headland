import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { readBrakes } from '../server/brakes.ts'
import type { Brakes, Job } from '../shared/types.ts'
import { openBench, until, type Bench } from './werkzeug.ts'

let bench: Bench
let id = ''

const asked = () =>
  until(async () => {
    const place = join(bench.config.folders.run, id, 'frage')
    const text = await readFile(place, 'utf8').catch(() => null)
    if (text) await rm(place)
    return text?.split(' ')
  }, 'die Frage')

before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Survival' })
})
after(() => bench.close())

test('Anteile landen beim richtigen Plugin, auch wenn der Dateiname abweicht', () => {
  const files = [
    { file: 'Blockwächter-5.2.1.jar', id: 'blockwaechter', name: 'Blockwächter' },
    { file: 'lithium-0.12.jar', id: 'lithium', name: 'Lithium' },
  ]
  const parts = readBrakes(
    {
      samples: 1000,
      shares: [
        { kind: 'game', name: 'entities', count: 300, methods: [['net.minecraft.world.entity.Mob.tick', 300]] },
        { kind: 'jar', name: 'Blockwächter-5.2.1.jar', count: 120, methods: [['de.example.Waechter.pruefe', 90]] },
        { kind: 'jar', name: 'lithium-0.12-3f2a.jar', count: 20, methods: [['me.Lithium.a', 20]] },
        { kind: 'mixin', name: 'lithium', count: 30, methods: [['net.minecraft.world.level.Level.handler$abc000$lithium$x', 30]] },
        { kind: 'jar', name: 'fremd.jar', count: 10, methods: [] },
        { kind: 'game', name: 'unbekannt', count: 5, methods: [] },
        { kind: 'jar', name: 'kaum.jar', count: 1, methods: [] },
      ],
    },
    files,
  )
  assert.deepEqual(
    parts.map(({ area, name, share }) => [area, name, share]),
    [
      ['entities', 'entities', 0.3],
      [null, 'Blockwächter', 0.12],
      [null, 'Lithium', 0.05],
      [null, 'fremd', 0.01],
      ['other', 'other', 0.005],
    ],
  )
  assert.deepEqual(
    parts[2]!.methods.map(({ name }) => name),
    ['net.minecraft.world.level.Level.handler$abc000$lithium$x', 'me.Lithium.a'],
  )
})

test('eine Messung fragt den Server und merkt sich das Ergebnis', async () => {
  assert.equal(await bench.emi.get<Brakes | null>(`servers/${id}/brakes`), null)
  await assert.rejects(bench.emi.post(`servers/${id}/brakes`, { seconds: 2 }), /Starte den Server/)
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await bench.emi.post(`servers/${id}/command`, { text: 'testjoin Emi' })
  const started = await bench.emi.post<{ job: Job }>(`servers/${id}/brakes`, { seconds: 2 })
  const run = join(bench.config.folders.run, id)
  const [question, seconds] = await asked()
  assert.equal(seconds, '2')
  const answer = (of: string) =>
    JSON.stringify({
      id: of,
      every: 10,
      samples: 200,
      idle: 150,
      shares: [{ kind: 'game', name: 'blocks', count: 50, methods: [['a.b', 50]] }],
    })
  await writeFile(join(run, 'antwort'), answer('11111111-1111-4111-8111-111111111111'))
  await writeFile(join(run, 'antwort'), answer(question!))
  await bench.finished(started)
  const result = await bench.emi.get<Brakes>(`servers/${id}/brakes`)
  assert.deepEqual([result.busy, result.players, result.parts.map(({ name, share }) => [name, share])], [0.25, 1, [['blocks', 0.25]]])
  assert.ok(!existsSync(join(run, 'antwort')))
})

test('geht der Server aus oder kennt Headland den Takt nicht, sagt die Messung das', async () => {
  const run = join(bench.config.folders.run, id)
  const blind = await bench.emi.post<{ job: Job }>(`servers/${id}/brakes`, { seconds: 2 })
  const [question] = await asked()
  await writeFile(join(run, 'antwort'), JSON.stringify({ id: question, every: 10, samples: 0, idle: 0, shares: [] }))
  await assert.rejects(bench.finished(blind), /findet Headland den Takt/)
  const cut = await bench.emi.post<{ job: Job }>(`servers/${id}/brakes`, { seconds: 2 })
  await bench.emi.post(`servers/${id}/power`, { action: 'kill' })
  await assert.rejects(bench.finished(cut), /währenddessen ausgegangen/)
})
