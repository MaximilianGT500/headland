import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { gzipSync } from 'node:zlib'
import type {
  Backup,
  BackupsState,
  FileContent,
  FileEntry,
  GameRules,
  Hook,
  Job,
  MapInfo,
  Network,
  PanelSettings,
  ServerDetail,
  Task,
  TaskInput,
  TrimResult,
  World,
} from '../shared/types.ts'
import { zipOf } from '../server/demo/services.ts'
import { nbtOf, regionOf, tag } from '../server/demo/region.ts'
import { german, openBench, until, type Bench } from './werkzeug.ts'

let bench: Bench
before(async () => (bench = await openBench()))
after(() => bench.close())

const work = async <T>(method: string, path: string, body?: unknown) =>
  (await bench.finished(await bench.emi.call<{ job: Job }>(method, path, body))).result as T
const put = async (id: string, path: string, content: string | Buffer) => {
  const file = join(bench.folderOf(id), path)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content)
}
const text = (id: string, path: string) => readFile(join(bench.folderOf(id), path), 'utf8')
const listed = async (id: string, path = '') =>
  (await bench.emi.get<FileEntry[]>(`servers/${id}/files?path=${encodeURIComponent(path)}`)).map(({ name }) => name)

test('Dateien lesen, ändern, verschieben, kopieren und löschen', async () => {
  const id = await bench.make({ name: 'Dateien' })
  await put(id, 'config/spiel.yml', 'pvp: true\n')
  const before = await bench.emi.get<FileContent>(`servers/${id}/files/text?path=config/spiel.yml`)
  assert.equal(before.text, 'pvp: true\n')
  await bench.emi.call('PUT', `servers/${id}/files/text`, { path: 'config/spiel.yml', text: 'pvp: false\n', changedAt: before.changedAt })
  assert.equal(await text(id, 'config/spiel.yml'), 'pvp: false\n')
  await utimes(join(bench.folderOf(id), 'config/spiel.yml'), new Date(), new Date(Date.now() + 5000))
  await assert.rejects(
    bench.emi.call('PUT', `servers/${id}/files/text`, { path: 'config/spiel.yml', text: 'x', changedAt: before.changedAt }),
    /inzwischen/,
  )
  await assert.rejects(
    bench.emi.call('PUT', `servers/${id}/files/text`, { path: 'config/spiel.yml', text: 'x', changedAt: null }),
    /gibt es schon/,
  )
  await bench.emi.post(`servers/${id}/files/folder`, { path: '', name: 'ablage' })
  await bench.emi.post(`servers/${id}/files/copy`, { paths: ['config/spiel.yml'] })
  assert.deepEqual(await listed(id, 'config'), ['spiel Kopie.yml', 'spiel.yml'])
  await bench.emi.post(`servers/${id}/files/move`, { paths: ['config/spiel Kopie.yml'], target: 'ablage', name: null })
  await bench.emi.post(`servers/${id}/files/move`, { paths: ['ablage/spiel Kopie.yml'], target: 'ablage', name: 'alt.yml' })
  assert.deepEqual(await listed(id, 'ablage'), ['alt.yml'])
  await bench.emi.post(`servers/${id}/files/remove`, { paths: ['ablage'] })
  assert.ok(!(await listed(id)).includes('ablage'))
  await assert.rejects(bench.emi.post(`servers/${id}/files/remove`, { paths: [''] }))
  await assert.rejects(bench.emi.post(`servers/${id}/files/remove`, { paths: ['.'] }), /Hauptordner/)
  await assert.rejects(bench.emi.get(`servers/${id}/files/text?path=../../../etc/passwd`), /außerhalb/)
})

test('hochladen, entpacken und als Archiv herunterladen', async () => {
  const id = await bench.make({ name: 'Archiv' })
  const archive = await zipOf([
    { name: 'karte/a.txt', from: Buffer.from('a') },
    { name: 'karte/b.txt', from: Buffer.from('b') },
  ])
  await bench.emi.upload('PUT', `servers/${id}/files/upload?path=neu/karte.zip`, archive)
  await work('POST', `servers/${id}/files/unpack`, { paths: ['neu/karte.zip'] })
  assert.deepEqual(await listed(id, 'neu/karte'), ['a.txt', 'b.txt'])
  const response = await bench.emi.raw('GET', `servers/${id}/files/download?path=neu/karte`)
  assert.equal(Buffer.from(await response.arrayBuffer()).readUInt32LE(0), 0x04034b50)
  const single = await bench.emi.raw('GET', `servers/${id}/files/download?path=neu/karte/a.txt`)
  assert.equal(await single.text(), 'a')
  assert.equal(single.headers.get('content-length'), '1')
})

const level = (seed: number) =>
  gzipSync(
    nbtOf({
      Data: tag.map({
        Version: tag.map({ Name: tag.text('26.4.1') }),
        DataVersion: tag.int(5141),
        DayTime: tag.long(72_500),
        LastPlayed: tag.long(1_798_000_000_000),
        RandomSeed: tag.long(seed),
        SpawnX: tag.int(8),
        SpawnZ: tag.int(-8),
      }),
    }),
  )
const worlds = (id: string) => bench.emi.get<World[]>(`servers/${id}/worlds`)

test('Welten anlegen, wechseln, umbenennen und löschen', async () => {
  const id = await bench.make({ name: 'Welten' })
  await put(id, 'world/level.dat', level(42))
  await put(id, 'garten/level.dat', level(7))
  await put(id, 'garten_nether/level.dat', level(7))
  await put(id, 'garten_nether/DIM-1/region/r.0.0.mca', regionOf([{ x: 0, z: 0, block: 'minecraft:netherrack', minutes: 3 }]))
  assert.deepEqual(
    (await worlds(id)).map(({ name, active, seed, days }) => [name, active, seed, days]),
    [
      ['world', true, '42', 3],
      ['garten', false, '7', 3],
    ],
  )
  await bench.emi.post(`servers/${id}/worlds/garten/use`)
  assert.match(await text(id, 'server.properties'), /^level-name=garten$/m)
  await bench.emi.call('PUT', `servers/${id}/worlds/garten`, { name: 'park' })
  assert.match(await text(id, 'server.properties'), /^level-name=park$/m)
  assert.ok(existsSync(join(bench.folderOf(id), 'park_nether/DIM-1/region/r.0.0.mca')))
  await work('DELETE', `servers/${id}/worlds/world`)
  assert.deepEqual(
    (await worlds(id)).map(({ name }) => name),
    ['park'],
  )
  await assert.rejects(
    bench.emi.post(`servers/${id}/worlds`, { name: '../x', seed: '', type: 'normal', hardcore: false, structures: true }),
    /Buchstaben/,
  )
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await assert.rejects(bench.emi.call('DELETE', `servers/${id}/worlds/park`), /gerade gespielt/)
  await bench.emi.post(`servers/${id}/power`, { action: 'stop' })
  await bench.reach(id, 'stopped')
})

test('eine exportierte Welt kommt mit Nether und Ende wieder an', async () => {
  const id = await bench.make({ name: 'Reise' })
  await put(id, 'world/level.dat', level(1))
  await put(id, 'world/session.lock', 'x')
  for (const [folder, inner] of [
    ['world_nether', 'DIM-1'],
    ['world_the_end', 'DIM1'],
  ] as const) {
    await put(id, `${folder}/level.dat`, level(1))
    await put(id, `${folder}/${inner}/region/r.0.0.mca`, regionOf([{ x: 0, z: 0, block: 'minecraft:end_stone', minutes: 3 }]))
  }
  const data = Buffer.from(await (await bench.emi.raw('GET', `servers/${id}/worlds/world/export`)).arrayBuffer())
  const { id: upload } = await bench.emi.upload<{ id: string }>('POST', 'uploads?name=welt.zip', data)
  await work('POST', `servers/${id}/worlds/import`, { name: 'kopie', upload })
  const copy = (await worlds(id)).find(({ name }) => name === 'kopie')!
  assert.deepEqual(
    copy.dimensions.map(({ title, regions }) => [title, regions]),
    [
      ['Nether', 1],
      ['Ende', 1],
    ],
  )
  assert.ok(!existsSync(join(bench.folderOf(id), 'kopie/session.lock')))
  const { id: empty } = await bench.emi.upload<{ id: string }>(
    'POST',
    'uploads?name=leer.zip',
    await zipOf([{ name: 'a', from: Buffer.from('a') }]),
  )
  await assert.rejects(work('POST', `servers/${id}/worlds/import`, { name: 'leer', upload: empty }), /keine Welt/)
})

test('Karte, Untersuchung und Verkleinern einer Welt', async () => {
  const id = await bench.make({ name: 'Karte' })
  await put(id, 'world/level.dat', level(1))
  await put(
    id,
    'world/region/r.0.0.mca',
    regionOf([
      { x: 0, z: 0, block: 'minecraft:grass_block', minutes: 60 },
      { x: 5, z: 5, block: 'minecraft:stone', minutes: 0 },
    ]),
  )
  const map = await bench.emi.get<MapInfo>(`servers/${id}/map`)
  assert.deepEqual(map.spawn, [8, -8])
  assert.deepEqual(
    map.dimensions.map(({ title, regions }) => [title, regions.length]),
    [['Oberwelt', 1]],
  )
  const tile = await bench.emi.raw('GET', `servers/${id}/map/world/minecraft:overworld/0.0`)
  assert.equal(tile.headers.get('content-type'), 'image/png')
  assert.equal((await bench.emi.raw('GET', `servers/${id}/map/world/minecraft:overworld/9.9`)).status, 204)
  const looked = await work<TrimResult>('POST', `servers/${id}/worlds/world/trim`, { minutes: 5, really: false })
  assert.deepEqual([looked.chunks, looked.dropped], [2, 1])
  const done = await work<TrimResult>('POST', `servers/${id}/worlds/world/trim`, { minutes: 5, really: true })
  assert.equal((await stat(join(bench.folderOf(id), 'world/region/r.0.0.mca'))).size, done.after)
  assert.equal((await backups(id))[0]!.reason, 'trim')
})

test('die Karte zeigt, wo jemand gerade steht, und speichert auf Wunsch sofort', async () => {
  const id = await bench.make({ name: 'Live' })
  await put(id, 'world/level.dat', level(1))
  await put(id, 'world/dimensions/minecraft/overworld/region/r.0.0.mca', regionOf([{ x: 0, z: 0, block: 'minecraft:sand', minutes: 1 }]))
  await put(id, 'world/dimensions/garten/tief/unten/region/r.0.0.mca', regionOf([{ x: 0, z: 0, block: 'minecraft:sand', minutes: 1 }]))
  const map = () => bench.emi.get<MapInfo>(`servers/${id}/map`)
  assert.deepEqual(
    (await map()).dimensions.map(({ id: dimension }) => dimension),
    ['minecraft:overworld', 'garten:tief/unten'],
  )
  assert.equal((await bench.emi.raw('GET', `servers/${id}/map/world/${encodeURIComponent('garten:tief/unten')}/0.0`)).status, 200)
  await assert.rejects(bench.emi.post(`servers/${id}/map/save`), /läuft gerade nicht/)
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await bench.emi.post(`servers/${id}/command`, { text: 'testjoin Emi' })
  const { players } = await until(async () => {
    const found = await map()
    return found.players.length > 0 && found
  }, 'Emi auf der Karte')
  assert.deepEqual(
    players.map(({ name, x, y, z, dimension }) => [name, x, y, z, dimension]),
    [['Emi', 31.5, 68, -12.5, 'minecraft:overworld']],
  )
  await bench.emi.post(`servers/${id}/map/save`)
  assert.match(bench.docker.of(id)!.log.at(-1)!, /Saved the game$/)
  assert.ok(
    !bench.panel.servers
      .need(id)
      .console.text()
      .some((line) => /entity data|Saved the game/.test(line)),
  )
  await bench.emi.post(`servers/${id}/power`, { action: 'stop' })
  await bench.reach(id, 'stopped')
})

test('Seed und Spielregeln kommen auch aus den Ordnern, in die Paper sie seit 26.1 legt', async () => {
  const id = await bench.make({ name: 'Paper' })
  const place = 'world/dimensions/minecraft/overworld/data/minecraft'
  await put(id, 'world/level.dat', gzipSync(nbtOf({ Data: tag.map({ DataVersion: tag.int(5141), Time: tag.long(24_000) }) })))
  await put(id, `${place}/world_gen_settings.dat`, gzipSync(nbtOf({ data: tag.map({ seed: tag.long(4711) }) })))
  await put(id, `${place}/game_rules.dat`, gzipSync(nbtOf({ data: tag.map({ 'minecraft:keep_inventory': tag.byte(1) }) })))
  assert.equal((await worlds(id))[0]!.seed, '4711')
  const { rules } = await bench.emi.get<GameRules>(`servers/${id}/rules`)
  assert.equal(rules.find(({ name }) => name === 'minecraft:keep_inventory')!.value, 'true')
})

const backups = async (id: string) => (await bench.emi.get<BackupsState>(`servers/${id}/backups`)).backups
const backup = (id: string, note = '') => work('POST', `servers/${id}/backups`, { note })

test('ein zweites Backup speichert nur, was sich geändert hat', async () => {
  const id = await bench.make({ name: 'Sparsam' })
  await put(id, 'world/groß.dat', randomBytes(3 * 1024 * 1024))
  await put(id, 'plugins/a.txt', 'eins')
  await backup(id, 'Vor dem Umbau')
  await put(id, 'plugins/a.txt', 'zwei!')
  await backup(id)
  const [second, first] = (await backups(id)) as [Backup, Backup]
  assert.equal(german(first.note), 'Vor dem Umbau')
  assert.ok(first.added > 3 * 1024 * 1024)
  assert.ok(second.added < 4096)
  await rm(join(bench.folderOf(id), 'world'), { recursive: true })
  await put(id, 'plugins/neu.txt', 'später')
  await work('POST', `servers/${id}/backups/${first.id}/restore`, { only: ['plugins'] })
  assert.equal(await text(id, 'plugins/a.txt'), 'eins')
  assert.ok(!existsSync(join(bench.folderOf(id), 'plugins/neu.txt')))
  assert.ok(!existsSync(join(bench.folderOf(id), 'world')))
  await work('POST', `servers/${id}/backups/${second.id}/restore`, { only: [] })
  assert.equal((await stat(join(bench.folderOf(id), 'world/groß.dat'))).size, 3 * 1024 * 1024)
  assert.equal(await text(id, 'plugins/a.txt'), 'zwei!')
})

test('das Aufräumen löscht nie das Backup, das gerade zurückkommt', async () => {
  const id = await bench.make({ name: 'Knapp' })
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await bench.emi.call('PUT', `servers/${id}`, { ...settings, keepLast: 1, keepDaily: 0, keepWeekly: 0 })
  await put(id, 'notiz.txt', 'alter Stand')
  await backup(id)
  const [old] = (await backups(id)) as [Backup]
  await put(id, 'notiz.txt', 'neuer Stand')
  await work('POST', `servers/${id}/backups/${old.id}/restore`, { only: [] })
  assert.equal(await text(id, 'notiz.txt'), 'alter Stand')
})

test('Beschädigungen im Speicher der Backups fallen bei der Prüfung auf', async () => {
  const id = await bench.make({ name: 'Prüfung' })
  await put(id, 'a.txt', 'Inhalt, der sich prüfen lässt')
  await backup(id)
  const [first] = (await backups(id)) as [Backup]
  await work('POST', `servers/${id}/backups/${first.id}/check`)
  assert.ok((await backups(id))[0]!.checkedAt)
  const store = join(bench.config.folders.backups, id, 'blocks')
  for (const shelf of await readdir(store))
    for (const name of await readdir(join(store, shelf))) {
      await chmod(join(store, shelf, name), 0o644)
      await writeFile(join(store, shelf, name), 'kaputt')
    }
  await assert.rejects(work('POST', `servers/${id}/backups/${first.id}/check`), /beschädigt/)
  assert.equal((await backups(id))[0]!.damaged, true)
})

test('ein Backup des laufenden Servers hält das Speichern kurz an', async () => {
  const id = await bench.make({ name: 'Unterwegs' })
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await backup(id)
  const log = bench.docker.of(id)!.log.join('\n')
  assert.match(log, /saving is now disabled[\s\S]*Saved the game[\s\S]*saving is now enabled/)
  await bench.emi.post(`servers/${id}/power`, { action: 'stop' })
  await bench.reach(id, 'stopped')
})

const task = (id: string, input: Partial<TaskInput>) =>
  bench.emi.post<Task>(`servers/${id}/tasks`, {
    name: 'Aufgabe',
    on: true,
    trigger: { kind: 'event', event: 'join', minutes: 0 },
    steps: [],
    ...input,
  })

test('Aufgaben laufen zu ihrem Anlass und in der richtigen Reihenfolge', async () => {
  const id = await bench.make({ name: 'Aufgaben' })
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await task(id, {
    name: 'Begrüßung',
    steps: [{ kind: 'say', text: 'Hallo {player}' }, { kind: 'command', text: 'give {player} bread' }, { kind: 'backup' }],
  })
  await bench.emi.post(`servers/${id}/command`, { text: 'testjoin Emi' })
  const [done] = await until(async () => {
    const list = await bench.emi.get<Task[]>(`servers/${id}/tasks`)
    return list[0]!.ranAt ? list : null
  }, 'die Begrüßung')
  assert.equal(done!.result, null)
  assert.match(bench.docker.of(id)!.log.join('\n'), /\[Server\] Hallo Emi/)
  assert.equal((await backups(id))[0]!.reason, 'task')
  await assert.rejects(task(id, { steps: [] }), /mindestens einen Schritt/)
  await assert.rejects(task(id, { trigger: { kind: 'cron', cron: '99 * * * *' }, steps: [{ kind: 'backup' }] }), /„99“ geht nicht/)
  const nightly = await task(id, { name: 'Nachts', trigger: { kind: 'cron', cron: '0 4 * * *' }, steps: [{ kind: 'restart', warn: 0 }] })
  assert.ok(nightly.nextAt! > Date.now() && nightly.nextAt! < Date.now() + 25 * 60 * 60 * 1000)
  const container = bench.docker.of(id)!.id
  await bench.emi.post(`servers/${id}/tasks/${nightly.id}/run`)
  await until(() => bench.docker.of(id)?.state === 'running' && bench.docker.of(id)!.id !== container, 'der Neustart')
  await bench.reach(id, 'running')
  await bench.emi.post(`servers/${id}/power`, { action: 'stop' })
  await bench.reach(id, 'stopped')
})

test('Benachrichtigungen kommen bei Discord und signiert bei eigenen Adressen an', async () => {
  const id = await bench.make({ name: 'Meldungen' })
  const hook = { events: ['start', 'join', 'chat'], servers: [id] }
  await assert.rejects(
    bench.emi.post('settings/hooks', { ...hook, name: 'Falsch', kind: 'discord', target: 'https://fremd.example/x' }),
    /beginnt mit https:\/\/discord/,
  )
  await bench.emi.post('settings/hooks', {
    ...hook,
    name: 'Discord',
    kind: 'discord',
    target: 'https://discord.com/api/webhooks/1/geheimes-ende',
  })
  const { secret } = await bench.emi.post<{ secret: string }>('settings/hooks', {
    ...hook,
    name: 'Eigene',
    kind: 'json',
    target: 'https://melder.example.com/headland',
  })
  const { hooks } = await bench.emi.get<PanelSettings>('settings')
  assert.ok(hooks.every(({ target }: Hook) => !target.includes('geheimes')))

  bench.services.received.length = 0
  bench.services.slowDiscord = 1
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await bench.emi.post(`servers/${id}/command`, { text: 'testjoin Emi' })
  await bench.emi.post(`servers/${id}/command`, { text: 'testline <Emi> Kommt alle her @everyone' })
  const reached = (host: string) => bench.services.received.filter(({ url }) => url.includes(host))
  await until(() => reached('melder').length === 3 && reached('discord').length > 0, 'alle Meldungen')
  await bench.panel.notify.settled()

  const embeds = reached('discord').flatMap(({ body }) => body.embeds as { title: string; description?: string }[])
  assert.deepEqual(
    embeds.map(({ title }) => title),
    ['Meldungen läuft', 'Emi ist da', 'Emi'],
  )
  assert.ok(!embeds[2]!.description!.includes('@everyone'))
  assert.ok(reached('discord').every(({ body }) => JSON.stringify(body.allowed_mentions) === '{"parse":[]}'))
  const { body, headers } = reached('melder')[1]!
  assert.deepEqual([body.event, body.player], ['join', 'Emi'])
  assert.equal(headers['x-headland-signature'], `sha256=${createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex')}`)
  await bench.emi.post(`servers/${id}/power`, { action: 'stop' })
  await bench.reach(id, 'stopped')
})

test('ein Netzwerk verbindet Velocity und Paper mit einem gemeinsamen Schlüssel', async () => {
  const proxy = await bench.make({ name: 'Netz', software: 'velocity', version: '3.5.1' })
  const [lobby, bau] = [await bench.make({ name: 'Lobby' }), await bench.make({ name: 'Bauwelt' })]
  await bench.emi.call('PUT', `servers/${proxy}/network`, { servers: [lobby, bau], first: lobby })
  const toml = await text(proxy, 'velocity.toml')
  assert.match(toml, /player-info-forwarding-mode = "modern"/)
  assert.match(toml, new RegExp(`lobby = "headland-${lobby}:25565"`))
  assert.match(toml, /try = \["lobby"\]/)
  const { secret } = await bench.emi.get<{ secret: string }>(`servers/${proxy}/network/secret`)
  assert.ok((await text(proxy, 'forwarding.secret')).trim() === secret && secret.length >= 12)
  const paper = await text(bau, 'config/paper-global.yml')
  assert.match(paper, /^ {4}enabled: true$/m)
  assert.ok(paper.includes(`secret: '${secret}'`))
  assert.match(await text(bau, 'server.properties'), /^online-mode=false$/m)
  const network = await bench.emi.get<Network>(`servers/${proxy}/network`)
  assert.deepEqual(
    network.servers.map(({ alias, first }) => [alias, first]),
    [
      ['lobby', true],
      ['bauwelt', false],
    ],
  )
  await bench.emi.post(`servers/${bau}/power`, { action: 'start' })
  await bench.reach(bau, 'running')
  assert.deepEqual(bench.docker.of(bau)!.spec.HostConfig.PortBindings, {})
  await bench.emi.post(`servers/${bau}/power`, { action: 'stop' })
  await bench.reach(bau, 'stopped')
  await bench.emi.call('PUT', `servers/${proxy}/network`, { servers: [lobby], first: lobby })
  assert.match(await text(bau, 'server.properties'), /^online-mode=true$/m)
})
