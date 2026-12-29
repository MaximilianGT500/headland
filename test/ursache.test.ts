import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { zipOf } from '../server/demo/services.ts'
import { closeOver, narrow } from '../server/detective.ts'
import { signOf } from '../server/probe.ts'
import type { ContentState, Job, ServerDetail, Task, Verdict } from '../shared/types.ts'
import { german, openBench, until, type Bench } from './werkzeug.ts'

let bench: Bench
before(async () => {
  bench = await openBench()
  bench.panel.probes.pace.after = 0
})
after(() => bench.close())

const TRACE = (what: string) => [
  `[12:00:00] [main/ERROR]: Failed to start the minecraft server`,
  `java.lang.RuntimeException: Could not execute entrypoint stage 'main' due to errors, provided by '${what}'!`,
  `	at net.fabricmc.loader.impl.FabricLoaderImpl.invokeEntrypoints(FabricLoaderImpl.java:388)`,
  `Caused by: java.lang.NoSuchMethodError: 'void ${what}.Start@4f3a21.run()'`,
]
const mods = async (id: string, list: Record<string, string[]>) => {
  await mkdir(join(bench.folderOf(id), 'mods'), { recursive: true })
  for (const [name, needs] of Object.entries(list)) {
    const depends = Object.fromEntries(['minecraft', ...needs].map((need) => [need, '*']))
    const about = JSON.stringify({ schemaVersion: 1, id: name, name: name.toUpperCase(), version: '1.0', depends })
    await writeFile(join(bench.folderOf(id), 'mods', `${name}.jar`), await zipOf([{ name: 'fabric.mod.json', from: Buffer.from(about) }]))
  }
}
const verdict = (id: string) => bench.emi.get<Verdict | null>(`servers/${id}/content/verdict`)
const search = async (id: string) => {
  await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/content/search`))
  return (await verdict(id))!
}
const leftovers = async (id: string) => [
  ...[...bench.docker.containers.values()].filter(({ name }) => name.endsWith('-probe')),
  ...(existsSync(join(bench.config.folders.temp, `probe-${id}`)) ? ['Ordner'] : []),
]

test('das Eingrenzen findet einen, zwei und weit entfernte Schuldige', async () => {
  const items = Array.from({ length: 100 }, (_, index) => index)
  let runs = 0
  const hunt = (guilty: number[]) =>
    narrow(items, async (some) => {
      runs++
      return guilty.every((item) => some.includes(item))
    })
  assert.deepEqual(await hunt([73]), [73])
  assert.ok(runs <= 14, String(runs))
  runs = 0
  assert.deepEqual(await hunt([3, 96]), [3, 96])
  assert.ok(runs <= 90, String(runs))
  assert.deepEqual(await narrow([5], async () => true), [5])
})

test('zu einem Mod gehören seine Abhängigkeiten, auch über Umwege', () => {
  const part = (file: string, needs: string[] = [], brings: string[] = []) => ({
    path: file,
    file,
    name: file,
    number: null,
    id: file,
    needs,
    brings,
  })
  const all = [part('a', ['b']), part('b', ['Api']), part('c', [], ['api']), part('d')]
  assert.deepEqual([...closeOver([all[0]!], all)].sort(), ['a', 'b', 'c'])
  assert.deepEqual([...closeOver([all[3]!], all)], ['d'])
})

test('derselbe Fehler sieht in jedem Lauf gleich aus', () => {
  const first = signOf(TRACE('kaputt'), 'x')
  assert.equal(first, signOf(['[12:00:07] [main/INFO]: 31 mods', ...TRACE('kaputt').map((line) => line.replace('4f3a21', '77aa01'))], 'x'))
  assert.notEqual(first, signOf(TRACE('anders'), 'x'))
  assert.equal(signOf(['nichts zu sehen'], 'Titel'), 'Titel')
})

test('die Suche findet den Mod, der den Start verhindert, ohne den Server anzufassen', async () => {
  const id = await bench.make({ name: 'Bastelwelt', software: 'fabric' })
  const names = Array.from({ length: 14 }, (_, index) => `mod${index}`)
  await mods(id, { ...Object.fromEntries(names.map((name) => [name, ['werkzeug']])), werkzeug: [], kran: ['werkzeug'], hafen: ['kran'] })
  await mkdir(join(bench.folderOf(id), 'world', 'region'), { recursive: true })
  await writeFile(join(bench.folderOf(id), 'world', 'level.dat'), 'welt')
  await writeFile(join(bench.folderOf(id), 'mods', 'aus.jar.disabled'), 'aus')
  const seen: string[][] = []
  bench.docker.settings.fault = (loaded, container) => {
    const folder = container.spec.HostConfig.Binds![0]!.split(':')[0]!
    if (container.name.endsWith('-probe'))
      seen.push([container.spec.HostConfig.NetworkMode as string, String(existsSync(join(folder, 'world')))])
    return loaded.includes('kran.jar') ? TRACE('kran') : null
  }
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'crashed')
  const before = (await readdir(join(bench.folderOf(id), 'mods'))).sort()
  const found = await search(id)
  assert.deepEqual(
    [found.kind, found.files.map(({ path, name }) => [path, name]), found.solved],
    ['culprits', [['mods/kran.jar', 'KRAN']], true],
  )
  assert.equal(found.rest, 15)
  assert.ok(found.runs <= 14, String(found.runs))
  assert.deepEqual((await readdir(join(bench.folderOf(id), 'mods'))).sort(), before)
  assert.equal(await readFile(join(bench.folderOf(id), 'world', 'level.dat'), 'utf8'), 'welt')
  assert.ok(
    seen.every(([network, world]) => network === 'headland-probe' && world === 'false'),
    JSON.stringify(seen),
  )
  assert.deepEqual(await leftovers(id), [])
  assert.equal((await bench.emi.get<ServerDetail>(`servers/${id}`)).state, 'crashed')

  bench.docker.settings.fault = (loaded) => (loaded.includes('mod3.jar') && loaded.includes('mod11.jar') ? TRACE('streit') : null)
  const pair = await search(id)
  assert.deepEqual(pair.files.map(({ name, group }) => [name, group]).sort(), [
    ['MOD11', 0],
    ['MOD3', 0],
  ])

  bench.docker.settings.fault = (loaded) =>
    loaded.includes('werkzeug.jar') ? TRACE('werkzeug') : loaded.includes('hafen.jar') ? TRACE('hafen') : null
  const deep = await search(id)
  assert.deepEqual([deep.files.map(({ name }) => name), deep.rest], [['WERKZEUG'], 0])
})

test('liegt es nicht an den Mods, sagt die Suche das', async () => {
  const id = await bench.make({ name: 'Unschuldig', software: 'fabric' })
  await assert.rejects(search(id), /nichts eingeschaltet/)
  await mods(id, { eins: [], zwei: [] })
  bench.docker.settings.fault = null
  assert.deepEqual([(await search(id)).kind, (await verdict(id))!.runs], ['clean', 1])
  bench.docker.settings.fault = () => TRACE('java')
  assert.equal((await search(id)).kind, 'bare')
  bench.docker.settings.fault = null
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await assert.rejects(search(id), /Der Server läuft/)
  await bench.emi.call('DELETE', `servers/${id}/content/verdict`)
  assert.equal(await verdict(id), null)
})

test('Updates laufen zuerst in einer Kopie, und nur was startet, wird installiert', async () => {
  const id = await bench.make({ name: 'Vorsichtig', software: 'fabric' })
  for (const [project, release] of [
    ['Flnk0001', 'FlnkV1xx'],
    ['Wald0004', 'WaldV1xx'],
    ['Zahn0002', 'ZahnV1xx'],
  ])
    await bench.finished(await bench.emi.post(`servers/${id}/content`, { source: 'modrinth', project, release }))
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  const versions = async () =>
    Object.fromEntries(
      (await bench.emi.get<ContentState>(`servers/${id}/content`)).files.map(({ file, version }) => [file.split('-')[0], version]),
    )
  const [flinker, wald, zahnrad] = Object.keys(await versions()) as [string, string, string]
  await bench.emi.post(`servers/${id}/content/check`)
  bench.docker.settings.fault = (loaded) => (loaded.some((name) => name.startsWith(`neu-${wald}`)) ? TRACE('wald') : null)
  await bench.finished(await bench.emi.post(`servers/${id}/content/update`, { paths: [], careful: true }))
  assert.deepEqual(await versions(), { [flinker]: '1.3.0', [wald]: '1.2.4', [zahnrad]: '1.3.0' })
  const found = (await verdict(id))!
  assert.deepEqual([found.kind, found.files.length, found.rest, found.files[0]!.number], ['updates', 1, 2, '1.3.0'])
  assert.match(german(found.files[0]!.problem.title), /unerwartet beendet/)
  assert.equal((await bench.emi.get<ServerDetail>(`servers/${id}`)).state, 'running')
  assert.deepEqual(await leftovers(id), [])

  await bench.emi.post(`servers/${id}/content/check`)
  await assert.rejects(
    bench.finished(await bench.emi.post(`servers/${id}/content/update`, { paths: [], careful: true })),
    /Kein Update hat den Probelauf bestanden/,
  )
  assert.equal((await versions())[wald], '1.2.4')
})

test('ein Plugin, das nach dem Update nicht mehr lädt, fällt im Probelauf auf', async () => {
  const id = await bench.make({ name: 'Still' })
  await bench.finished(await bench.emi.post(`servers/${id}/content`, { source: 'modrinth', project: 'Rech0012', release: 'RechV1xx' }))
  bench.docker.settings.fault = (loaded) => {
    const fresh = loaded.find((name) => name.startsWith('neu-'))
    return fresh ? [`Could not load plugin '${fresh}' in folder 'plugins'`, 'org.bukkit.plugin.InvalidPluginException: x'] : null
  }
  const task = await bench.emi.post<Task>(`servers/${id}/tasks`, {
    name: 'Nachts',
    on: true,
    trigger: { kind: 'cron', cron: '0 4 * * *' },
    steps: [{ kind: 'update', careful: true }],
  })
  await bench.emi.post(`servers/${id}/tasks/${task.id}/run`)
  await until(async () => (await bench.emi.get<Task[]>(`servers/${id}/tasks`))[0]!.ranAt, 'die Aufgabe')
  const { files } = (await verdict(id))!
  assert.match(german(files[0]!.problem.title), /Rechtebuch lädt nicht mehr/)
  assert.equal((await bench.emi.get<ContentState>(`servers/${id}/content`)).files[0]!.version, '5.1.0')
  bench.docker.settings.fault = null
})
