import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { ContentState, Hits, InstallPreview, Job, PackPreview, PackUpdate, Release, ServerDetail, World } from '../shared/types.ts'
import { missingOf } from '../server/jars.ts'
import { diffOf } from '../server/packs.ts'
import { neoForgeGame } from '../server/software.ts'
import { openZip } from '../server/zip.ts'
import { zipOf } from '../server/demo/services.ts'
import { german, openBench, type Bench } from './werkzeug.ts'

let bench: Bench
before(async () => (bench = await openBench()))
after(() => bench.close())

const content = (id: string) => bench.emi.get<ContentState>(`servers/${id}/content`)
const install = async (id: string, project: string, release: string | null = null, source = 'modrinth') =>
  bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/content`, { source, project, release }))
const named = ({ files }: ContentState) => files.map(({ name, version, enabled }) => `${name} ${version}${enabled ? '' : ' aus'}`)
const upload = async (data: Buffer) => (await bench.emi.upload<{ id: string }>('POST', 'uploads', data)).id

test('NeoForge-Versionen gehören zur richtigen Minecraft-Version', () => {
  assert.equal(neoForgeGame('21.1.215'), '1.21.1')
  assert.equal(neoForgeGame('21.0.10-beta'), '1.21')
  assert.equal(neoForgeGame('26.4.1.7'), '26.4.1')
  assert.equal(neoForgeGame('26.4.0.2'), '26.4')
})

test('fehlende Abhängigkeiten werden genannt, Vorhandenes nicht', () => {
  const mod = (id: string, needs: string[], brings: string[] = []) => ({ id, name: id, needs, brings })
  assert.deepEqual(missingOf([mod('muehlen', ['zahnrad', 'fabric-api']), mod('zahnrad', [], ['fabric-api'])]), [])
  assert.deepEqual(missingOf([mod('muehlen', ['zahnrad']), mod('wald', [])]), [{ id: 'zahnrad', by: 'muehlen' }])
})

test('der Vergleich zweier Modpacks erkennt neue, entfernte und geänderte Mods', () => {
  assert.deepEqual(
    diffOf(
      ['mods/flinker-1.2.4.jar', 'mods/rucksack-1.0.jar', 'config/a.json'],
      ['mods/flinker-1.3.0.jar', 'mods/wald-2.0.jar', 'config/b.json'],
    ),
    { added: ['wald-2.0.jar'], removed: ['rucksack-1.0.jar'], changed: ['flinker-1.3.0.jar'] },
  )
})

test('die Suche zeigt nur, was zum Server passt', async () => {
  const found = await bench.emi.get<Hits>('market?kind=mod&q=wald&software=fabric&version=26.4.1')
  assert.deepEqual(
    found.hits.map(({ title }) => title),
    ['Weite Wälder'],
  )
  assert.equal((await bench.emi.get<Hits>('market?kind=plugin&q=wald&software=paper&version=26.4.1')).total, 0)
})

test('ein Mod bringt seine Abhängigkeiten mit', async () => {
  const id = await bench.make({ name: 'Mühlen', software: 'fabric' })
  const plan = await bench.emi.post<InstallPreview>(`servers/${id}/content/preview`, {
    source: 'modrinth',
    project: 'Mueh0003',
    release: null,
  })
  assert.deepEqual(
    plan.files.map(({ title }) => title),
    ['Mühlen und Räder', 'Zahnrad API'],
  )
  await install(id, 'Mueh0003')
  const state = await content(id)
  assert.deepEqual(named(state), ['Mühlen und Räder 1.3.0', 'Zahnrad API 1.3.0'])
  assert.deepEqual(state.missing, [])
  await bench.emi.post(`servers/${id}/content/remove`, { paths: [state.files[1]!.path] })
  assert.deepEqual(
    (await content(id)).missing.map(({ by }) => by),
    ['Mühlen und Räder'],
  )
})

test('ein Update ersetzt die alte Datei und behält, was ausgeschaltet ist', async () => {
  const id = await bench.make({ name: 'Aktuell', software: 'fabric' })
  await install(id, 'Flnk0001', 'FlnkV1xx')
  await install(id, 'Wald0004', 'WaldV1xx')
  const wald = (await content(id)).files.find(({ name }) => name === 'Weite Wälder')!
  await bench.emi.post(`servers/${id}/content/toggle`, { paths: [wald.path], on: false })
  assert.deepEqual(named(await content(id)), ['Flinker 1.2.4', 'Weite Wälder 1.2.4 aus'])
  await assert.rejects(bench.emi.post(`servers/${id}/content/update`, { paths: [] }), /Such zuerst nach Updates/)
  assert.deepEqual(await bench.emi.post(`servers/${id}/content/check`), { count: 2 })
  await bench.finished(await bench.emi.post(`servers/${id}/content/update`, { paths: [] }))
  assert.deepEqual(named(await content(id)), ['Flinker 1.3.0', 'Weite Wälder 1.3.0 aus'])
  assert.equal((await readdir(join(bench.folderOf(id), 'mods'))).length, 2)
  assert.equal((await bench.emi.get<{ backups: { reason: string }[] }>(`servers/${id}/backups`)).backups[0]!.reason, 'update')
})

test('eine Beschädigung beim Herunterladen fällt auf', async () => {
  const id = await bench.make({ name: 'Streng', software: 'fabric' })
  const real = globalThis.fetch
  globalThis.fetch = async (url, init) =>
    String(url).startsWith('https://cdn.modrinth.com/data/Late0008/versions') ? new Response('Müll') : real(url, init)
  try {
    await assert.rejects(install(id, 'Late0008'), /Prüfsumme stimmt nicht/)
  } finally {
    globalThis.fetch = real
  }
  assert.deepEqual((await content(id)).files, [])
})

test('Plugins kommen in den richtigen Ordner, Vanilla sagt Nein', async () => {
  const paper = await bench.make({ name: 'Plugins' })
  await install(paper, 'Lade0014')
  assert.deepEqual(named(await content(paper)).length, 2)
  assert.ok((await readdir(join(bench.folderOf(paper), 'plugins'))).every((name) => name.endsWith('.jar')))
  const vanilla = await bench.make({ name: 'Pur', software: 'vanilla' })
  await assert.rejects(content(vanilla), /Vanilla lädt keine Mods oder Plugins/)
})

test('CurseForge braucht einen Schlüssel und respektiert gesperrte Dateien', async () => {
  const id = await bench.make({ name: 'Curse', software: 'fabric' })
  await assert.rejects(bench.emi.get('market?source=curseforge&kind=mod&q='), /Schlüssel/)
  await assert.rejects(bench.emi.call('PUT', 'settings', { address: '', curseforge: 'falsch' }), /Schlüssel/)
  await bench.emi.call('PUT', 'settings', { address: '', curseforge: 'schluessel-von-curseforge' })
  await install(id, '910001', null, 'curseforge')
  assert.equal((await content(id)).files[0]!.name, 'Flinker')
  await assert.rejects(install(id, '910005', null, 'curseforge'), /darf nur auf CurseForge selbst heruntergeladen werden/)
})

test('Geyser und Floodgate öffnen den Bedrock-Port', async () => {
  const id = await bench.make({ name: 'Bedrock' })
  await bench.finished(await bench.emi.post(`servers/${id}/bedrock`))
  assert.deepEqual((await readdir(join(bench.folderOf(id), 'plugins'))).toSorted(), ['Geyser-spigot.jar', 'floodgate-spigot.jar'])
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  assert.deepEqual(settings.extraPorts, [{ port: 19132, protocol: 'udp', note: 'Bedrock' }])
})

const PACK = { source: 'modrinth', project: 'Pack0022' } as const

test('ein Modpack richtet einen ganzen Server ein und lässt weg, was nur der Client braucht', async () => {
  const preview = await bench.emi.post<PackPreview>('packs/preview', { ...PACK, release: 'Pa22V1xx' })
  assert.deepEqual(
    [preview.title, preview.software, preview.version, preview.mods, preview.skipped],
    ['Zahnradstadt', 'fabric', '26.4.1', 3, 1],
  )
  const id = await bench.make({ name: 'Zahnräder', pack: { ...PACK, release: 'Pa22V1xx' } })
  const detail = await bench.emi.get<ServerDetail>(`servers/${id}`)
  assert.equal(detail.software, 'fabric')
  assert.deepEqual([detail.pack, detail.packInfo!.number], ['Zahnradstadt', '2.0.0'])
  assert.equal(detail.packInfo!.mods, 3)
  assert.match(await readFile(join(bench.folderOf(id), 'server.properties'), 'utf8'), /^motd=Zahnradstadt$/m)
  assert.ok(!(await readdir(join(bench.folderOf(id), 'mods'))).some((name) => name.includes('himmel')))
})

test('ein Update des Modpacks achtet auf eigene Änderungen', async () => {
  const id = await bench.make({ name: 'Umbau', pack: { ...PACK, release: 'Pa22V1xx' } })
  const folder = bench.folderOf(id)
  const mods = () => readdir(join(folder, 'mods'))
  const [flinker, wald, rucksack] = (await mods()).toSorted() as [string, string, string]
  assert.match(`${flinker} ${wald} ${rucksack}`, /^flinker\S+ \S+ \S+$/)
  await writeFile(join(folder, 'config/flinker.properties'), 'kreaturen=false\n')
  await rename(join(folder, 'mods', flinker), join(folder, 'mods', `${flinker}.disabled`))

  const update = await bench.emi.get<PackUpdate>(`servers/${id}/pack/update`)
  assert.equal(update.release.number, '2.1.0')
  assert.deepEqual([update.added.length, update.removed.length, update.changed.length], [2, 1, 1])
  await bench.finished(await bench.emi.post(`servers/${id}/pack/update`, { release: update.release.id }))

  const now = await mods()
  assert.equal(now.length, 4)
  assert.ok(
    now.some((name) => /^flinker.*1\.3\.0.*\.jar\.disabled$/.test(name)),
    now.join(', '),
  )
  assert.ok(!now.some((name) => name.includes('1.2.4')), now.join(', '))
  assert.equal(await readFile(join(folder, 'config/flinker.properties'), 'utf8'), 'kreaturen=false\n')
  assert.deepEqual(JSON.parse(await readFile(join(folder, 'config/weite_waelder.json'), 'utf8')), { baeume: 'dicht' })
  assert.equal((await bench.emi.get<ServerDetail>(`servers/${id}`)).packInfo!.number, '2.1.0')
  assert.equal(await bench.emi.get(`servers/${id}/pack/update`), null)
})

test('ein gelöschter Mod bleibt nach dem Update des Modpacks weg, ein neuerer bleibt neuer', async () => {
  const id = await bench.make({ name: 'Eigenwillig', pack: { ...PACK, release: 'Pa22V1xx' } })
  const folder = join(bench.folderOf(id), 'mods')
  const names = await readdir(folder)
  await rm(
    join(
      folder,
      names.find((name) => /w(?:ä|ae)lder/i.test(name))!,
    ),
  )
  const flinker = names.find((name) => name.startsWith('flinker'))!
  await rename(join(folder, flinker), join(folder, flinker.replace('1.2.4', '9.0.0')))
  await bench.finished(await bench.emi.post(`servers/${id}/pack/update`, { release: 'Pa22V0xx' }))
  const now = (await readdir(folder)).toSorted()
  assert.ok(!now.some((name) => /w(?:ä|ae)lder/i.test(name)), now.join(', '))
  assert.deepEqual(
    now.filter((name) => name.startsWith('flinker')),
    [flinker.replace('1.2.4', '9.0.0')],
  )
})

test('aus den Mods eines Servers entsteht ein Modpack, das wieder einen Server ergibt', async () => {
  const id = await bench.make({ name: 'Quelle', software: 'fabric' })
  await install(id, 'Mueh0003')
  await writeFile(join(bench.folderOf(id), 'mods/eigenes-1.0.jar'), await zipOf([{ name: 'leer.txt', from: Buffer.from('x') }]))
  await bench.panel.files.save(id, 'config/eigenes.json', new Blob(['{"a":1}']).stream())
  const response = await bench.emi.raw('GET', `servers/${id}/pack/export?name=Mein+Pack&number=1.0&folder=config`)
  assert.match(response.headers.get('content-disposition')!, /Mein%20Pack%201\.0\.mrpack/)
  const data = Buffer.from(await response.arrayBuffer())
  const file = join(bench.config.data, 'export.mrpack')
  await writeFile(file, data)
  const zip = await openZip(file)
  const index = JSON.parse((await zip.read(zip.find('modrinth.index.json')!)).toString()) as {
    files: { path: string }[]
    dependencies: object
  }
  await zip.close()
  assert.equal(index.files.length, 2)
  assert.deepEqual(index.dependencies, { minecraft: '26.4.1', 'fabric-loader': '0.19.3' })

  const copy = await bench.make({ name: 'Aus Datei', software: 'fabric', upload: await upload(data) })
  assert.equal((await content(copy)).files.length, 3)
  assert.equal(await readFile(join(bench.folderOf(copy), 'config/eigenes.json'), 'utf8'), '{"a":1}')
})

test('ein Modpack lädt nur von bekannten Adressen und nur in den eigenen Ordner', async () => {
  const pack = (path: string, url: string) =>
    zipOf([
      {
        name: 'modrinth.index.json',
        from: Buffer.from(
          JSON.stringify({
            formatVersion: 1,
            game: 'minecraft',
            versionId: '1',
            name: 'Böse',
            files: [{ path, hashes: { sha1: 'a', sha512: 'b' }, downloads: [url], fileSize: 1 }],
            dependencies: { minecraft: '26.4.1', 'fabric-loader': '0.19.3' },
          }),
        ),
      },
    ])
  for (const [path, url] of [
    ['mods/a.jar', 'https://fremd.example/a.jar'],
    ['../../a.jar', 'https://cdn.modrinth.com/a.jar'],
  ] as const) {
    const id = await bench.make({ name: 'Böse', software: 'fabric', upload: await upload(await pack(path, url)) })
    const { state, problem } = await bench.emi.get<ServerDetail>(`servers/${id}`)
    assert.equal(state, 'broken')
    assert.match(german(problem!.text), /unerlaubten Adresse/)
  }
})

test('ein vorhandener Server lässt sich als Archiv übernehmen', async () => {
  const jar = await zipOf([{ name: 'version.json', from: Buffer.from('{"id":"26.4.1","java_version":25}') }])
  const data = await zipOf([
    { name: 'alt/server.jar', from: jar },
    { name: 'alt/server.properties', from: Buffer.from('motd=Von früher\nserver-port=25599\n') },
    { name: 'alt/world/level.dat', from: Buffer.from('x') },
  ])
  const id = await bench.make({ name: 'Umzug', software: 'custom', version: '', import: true, upload: await upload(data) })
  const detail = await bench.emi.get<ServerDetail>(`servers/${id}`)
  assert.deepEqual([detail.state, detail.version], ['stopped', '26.4.1'])
  assert.ok(existsSync(join(bench.folderOf(id), 'world/level.dat')))
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await bench.emi.post(`servers/${id}/power`, { action: 'stop' })
  await bench.reach(id, 'stopped')
})

test('ein Datenpaket landet in der aktiven Welt, eine andere Version ersetzt es', async () => {
  const id = await bench.make({ name: 'Pakete' })
  await bench.emi.post(`servers/${id}/worlds`, { name: 'world', seed: '42', type: 'normal', hardcore: false, structures: true })
  const install = async (release: string | null) =>
    bench.finished(await bench.emi.post(`servers/${id}/datapacks`, { source: 'modrinth', project: 'Data0031', release }))
  const packs = async () => (await bench.emi.get<World[]>(`servers/${id}/worlds`))[0]!.datapacks.map(({ file, text }) => `${file}: ${text}`)
  await install('DataV1xx')
  assert.deepEqual(await packs(), ['mehr-rezepte.zip: Mehr Rezepte 1.0.0'])
  await install(null)
  assert.deepEqual(await packs(), ['mehr-rezepte.zip: Mehr Rezepte 2.0.0'])
})

test('wer die Version wechselt, bekommt den alten Server zurück, wenn der neue nicht kommt', async () => {
  const id = await bench.make({ name: 'Wechsel' })
  const jar = await readFile(join(bench.folderOf(id), 'server.jar'))
  await assert.rejects(
    bench.emi
      .post<{ job: Job }>(`servers/${id}/software`, { software: 'paper', version: '99.9', loader: null, backup: false })
      .then((started) => bench.finished(started)),
    /Paper 99\.9 gibt es nicht/,
  )
  assert.ok(jar.equals(await readFile(join(bench.folderOf(id), 'server.jar'))))
  const { state, version } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  assert.deepEqual([state, version], ['stopped', '26.4.1'])
  await bench.finished(
    await bench.emi.post(`servers/${id}/software`, { software: 'fabric', version: '26.4.1', loader: null, backup: true }),
  )
  assert.equal((await bench.emi.get<ServerDetail>(`servers/${id}`)).software, 'fabric')
})

test('die Versionslisten kennen stabile und frühe Versionen', async () => {
  const releases = await bench.emi.get<Release[]>('market/modrinth/Flnk0001/releases?software=fabric&version=26.4.1')
  assert.deepEqual(
    releases.map(({ number, channel }) => `${number} ${channel}`),
    ['1.4.0-beta.1 beta', '1.3.0 release', '1.2.4 release'],
  )
  assert.ok((await bench.emi.get<World[]>('catalog/vanilla/versions')).length > 5)
})
