import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { NO_PAGE, type PublicPage, type PublicView } from '../shared/meeting.ts'
import type { ContentState, Job, ServerDetail, VoiceState } from '../shared/types.ts'
import { zipOf } from '../server/demo/services.ts'
import { openZip } from '../server/zip.ts'
import { openBench, type Bench } from './werkzeug.ts'

let bench: Bench
before(async () => {
  bench = await openBench()
  await bench.emi.call('PUT', 'settings', { address: 'mc.example.com' })
})
after(() => bench.close())

const open = async (id: string, patch: Partial<PublicPage>) => {
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await bench.emi.call('PUT', `servers/${id}`, { ...settings, page: { ...NO_PAGE, on: true, pack: true, ...patch } })
}
const view = (slug: string) => bench.visitor().get<PublicView>(`public/${slug}`)
const fetchPack = async (slug: string) => {
  const response = await bench.visitor().raw('GET', `public/${slug}/modpack.mrpack`)
  return { status: response.status, headers: response.headers, data: Buffer.from(await response.arrayBuffer()) }
}
async function look(data: Buffer) {
  const file = join(bench.config.data, 'geladen.mrpack')
  await writeFile(file, data)
  const zip = await openZip(file)
  const index = JSON.parse((await zip.read(zip.find('modrinth.index.json')!)).toString()) as {
    name: string
    versionId: string
    files: { path: string; env: { client: string } }[]
  }
  const names = zip.entries.map(({ name }) => name)
  await zip.close()
  return { index, names }
}
const modWith = (id: string, environment: string) =>
  zipOf([{ name: 'fabric.mod.json', from: Buffer.from(JSON.stringify({ schemaVersion: 1, id, version: '1', environment })) }])

test('wer mitspielen will, bekommt unter einem festen Link die Mods des Servers', async () => {
  const id = await bench.make({ name: 'Werft', software: 'fabric' })
  const folder = bench.folderOf(id)
  await bench.finished(
    await bench.emi.post<{ job: Job }>(`servers/${id}/content`, { source: 'modrinth', project: 'Mueh0003', release: null }),
  )
  await writeFile(join(folder, 'mods/kran.jar'), await modWith('kran', '*'))
  await writeFile(join(folder, 'mods/waechter.jar'), await modWith('waechter', 'server'))
  await mkdir(join(folder, 'config'), { recursive: true })
  await writeFile(join(folder, 'config/kran.json'), '{"token":"geheim"}')

  await open(id, { slug: 'werft', pack: false })
  assert.equal((await view('werft')).pack, null)
  assert.equal((await fetchPack('werft')).status, 404)

  await open(id, { slug: 'werft' })
  const before = (await view('werft')).pack!
  assert.deepEqual(
    [before.title, before.mods, before.size, before.number, before.url, before.version],
    ['Werft', 3, null, null, null, '26.4.1'],
  )
  assert.match(before.loader, /^Fabric \d/)

  const first = await fetchPack('werft')
  assert.equal(first.status, 200)
  assert.match(first.headers.get('content-disposition')!, /filename="werft\.mrpack"/)
  assert.equal(Number(first.headers.get('content-length')), first.data.length)
  const { index, names } = await look(first.data)
  assert.deepEqual([index.name, index.files.length], ['Werft', 2])
  assert.ok(names.includes('overrides/mods/kran.jar'))
  assert.ok(!names.some((name) => /waechter|config/.test(name)), names.join(', '))

  const cached = join(bench.config.folders.cache, 'angebote', `${id}.mrpack`)
  const { mtimeMs } = await stat(cached)
  assert.deepEqual((await fetchPack('werft')).data, first.data)
  assert.equal((await stat(cached)).mtimeMs, mtimeMs)
  const after = (await view('werft')).pack!
  assert.deepEqual([after.size, after.number], [first.data.length, index.versionId])

  const { files } = await bench.emi.get<ContentState>(`servers/${id}/content`)
  await bench.emi.post(`servers/${id}/content/toggle`, { paths: [files.find(({ id: mod }) => mod === 'kran')!.path], on: false })
  await open(id, { slug: 'werft', packFolders: ['config'] })
  const second = await look((await fetchPack('werft')).data)
  assert.equal(second.index.versionId, `${index.versionId}-2`)
  assert.ok(second.names.includes('overrides/config/kran.json'))
  assert.ok(!second.names.includes('overrides/mods/kran.jar'))
  await assert.rejects(open(id, { slug: 'werft', packFolders: ['world'] }), { status: 400 })

  await bench.emi.call('DELETE', `servers/${id}`)
  assert.ok(!existsSync(cached))
})

test('ohne Antwort von Modrinth bleibt das letzte Paket stehen', async () => {
  const id = await bench.make({ name: 'Sturm', software: 'fabric' })
  await bench.finished(
    await bench.emi.post<{ job: Job }>(`servers/${id}/content`, { source: 'modrinth', project: 'Zahn0002', release: null }),
  )
  await open(id, { slug: 'sturm' })
  const good = await fetchPack('sturm')
  await writeFile(join(bench.folderOf(id), 'mods/neu.jar'), await modWith('neu', '*'))
  const { fetch } = globalThis
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).includes('version_files')
      ? new Response('', { status: 503 })
      : fetch(input, init)) as typeof fetch
  try {
    assert.deepEqual((await fetchPack('sturm')).data, good.data)
  } finally {
    globalThis.fetch = fetch
  }
  const { names } = await look((await fetchPack('sturm')).data)
  assert.ok(names.includes('overrides/mods/neu.jar'))
})

test('läuft ein Modpack aus dem Katalog, führt die Seite genau dorthin', async () => {
  const id = await bench.make({ name: 'Stadt', pack: { source: 'modrinth', project: 'Pack0022', release: 'Pa22V0xx' } })
  await writeFile(join(bench.folderOf(id), 'mods/kran.jar'), await modWith('kran', '*'))
  await open(id, { slug: 'stadt' })
  const { pack } = await view('stadt')
  const { packInfo } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  assert.deepEqual(
    [pack!.title, pack!.number, pack!.mods, pack!.extras.map(({ name }) => name)],
    [packInfo!.title, packInfo!.number, null, ['kran']],
  )
  assert.match(pack!.url!, /^https:\/\/modrinth\.com\/modpack\/[\w-]+\/version\/Pa22V0xx$/)
  assert.equal((await fetchPack('stadt')).status, 404)
})

test('auf einem Server mit Plugins gibt es nichts herunterzuladen', async () => {
  const id = await bench.make({ name: 'Dorf' })
  await open(id, { slug: 'dorf' })
  assert.equal((await view('dorf')).pack, null)
  assert.equal((await readFile(join(bench.folderOf(id), 'server.properties'), 'utf8')).includes('mrpack'), false)
})

test('der Sprachchat bekommt seinen eigenen Port, auch neben anderen Servern', async () => {
  const [paper, fabric] = [await bench.make({ name: 'Paper' }), await bench.make({ name: 'Fabric', software: 'fabric' })]
  const voice = (id: string) => bench.emi.get<VoiceState>(`servers/${id}/voice`)
  assert.deepEqual(await voice(paper), { version: null, port: 24_454, open: false, file: null })
  for (const id of [paper, fabric]) await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/voice`))
  assert.deepEqual(await voice(paper), { version: '2.6.0', port: 24_454, open: true, file: null })
  assert.deepEqual(await voice(fabric), { version: '2.6.0', port: 24_455, open: true, file: null })
  const own = 'config/voicechat/voicechat-server.properties'
  assert.equal(await readFile(join(bench.folderOf(fabric), own), 'utf8'), 'port=24455\n')
  await bench.emi.post(`servers/${fabric}/power`, { action: 'start' })
  await bench.reach(fabric, 'running')
  assert.deepEqual(await voice(fabric), { version: '2.6.0', port: 24_455, open: true, file: own })
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${fabric}`)
  assert.deepEqual(settings.extraPorts, [{ port: 24_455, protocol: 'udp', note: 'Voice Chat' }])

  const file = join(bench.folderOf(paper), 'plugins/voicechat/voicechat-server.properties')
  await writeFile(file, 'port=-1\nmax_voice_distance=30.0\n')
  assert.deepEqual([(await voice(paper)).port, (await voice(paper)).open], [-1, false])
  await bench.emi.post(`servers/${paper}/power`, { action: 'start' })
  await bench.reach(paper, 'running')
  await assert.rejects(bench.emi.post(`servers/${paper}/voice/port`), /Stopp den Server/)
  await bench.emi.post(`servers/${paper}/power`, { action: 'stop' })
  await bench.reach(paper, 'stopped')
  await bench.emi.post(`servers/${paper}/voice/port`)
  const kept = await readFile(file, 'utf8')
  assert.match(kept, /^port=24454$/m)
  assert.match(kept, /^max_voice_distance=30\.0$/m)
  assert.equal((await voice(paper)).open, true)

  await open(paper, { slug: 'paper' })
  assert.equal((await view('paper')).voice, true)
  const proxy = await bench.make({ name: 'Tor', software: 'velocity' })
  await assert.rejects(bench.emi.post(`servers/${proxy}/voice`), /hinter dem Proxy/)
  const vanilla = await bench.make({ name: 'Pur', software: 'vanilla' })
  await assert.rejects(bench.emi.get(`servers/${vanilla}/voice`), /Vanilla lädt keine/)
})
