import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { promisify } from 'node:util'
import { zstdCompress } from 'node:zlib'
import { seal, unseal } from '../server/depot.ts'
import { signed } from '../server/s3.ts'
import type { BackupsState, DepotServer, Job, NodeInfo, PanelSettings, ServerDetail, Sftp } from '../shared/types.ts'
import { startStorage, type Storage } from './speicher.ts'
import { freePort, german, openBench, PASSWORD, until, type Bench } from './werkzeug.ts'

const PHRASE = 'Pferd Batterie Klammer'
let bench: Bench
let storage: Storage
let id = ''

const set = (wish: object, at = bench) => at.emi.call('PUT', 'settings/depot', wish)
const state = (server = id, at = bench) => at.emi.get<BackupsState>(`servers/${server}/backups`)
const backup = async (note = '', server = id) => bench.finished(await bench.emi.post<{ job: Job }>(`servers/${server}/backups`, { note }))
const sent = (server = id, at = bench) =>
  until(
    async () => {
      const { backups, away } = await state(server, at)
      return !away.busy && backups.every(({ awayAt }) => awayAt !== null) && at.panel.backups.dropped(server).length === 0
    },
    'das Auslagern',
    10_000,
  )
const reasonOf = (work: Promise<unknown>) =>
  work.then(
    () => '',
    (error: Error & { fields?: Record<string, string> }) => Object.values(error.fields ?? {})[0] ?? error.message,
  )

before(async () => {
  storage = await startStorage()
  bench = await openBench()
  id = await bench.make({ name: 'Survival' })
  const root = bench.folderOf(id)
  await mkdir(join(root, 'config'), { recursive: true })
  await writeFile(join(root, 'gross.bin'), randomBytes(2_500_000))
  for (let count = 0; count < 20; count++) await writeFile(join(root, 'config', `${count}.yml`), `wert: ${count}\n`)
})
after(async () => {
  await bench.close()
  await storage.close()
})

test('Unterschriften für S3 gleichen denen von Amazons eigener Bibliothek', () => {
  const base = { region: 'eu-central-1', user: 'AKIDEXAMPLE', secret: 'geheim/+==', at: new Date('2026-12-26T03:04:05Z') }
  const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
  const of = (input: Pick<Parameters<typeof signed>[0], 'method' | 'host' | 'path' | 'query' | 'payload'>) => {
    const { headers, address } = signed({ ...base, ...input })
    return [address, headers.authorization.split('Signature=')[1]]
  }
  assert.deepEqual(of({ method: 'GET', host: 's3.example.com', path: '/eimer/a b/ä+(x).txt', query: [], payload: sha('') }), [
    '/eimer/a%20b/%C3%A4%2B%28x%29.txt',
    '98968ae557c41092ae1cd70991e50a9397b3431ac9c218fc5f56f92394048c93',
  ])
  assert.deepEqual(
    of({
      method: 'PUT',
      host: 's3.example.com:9000',
      path: '/eimer/ordner/abcd1234/blocks/ab/cdef',
      query: [],
      payload: sha(Buffer.from('Inhalt \xff', 'latin1')),
    }),
    ['/eimer/ordner/abcd1234/blocks/ab/cdef', '311a47dc9974825ea15a272c9ab2b4af62598ef16e737fbe0e3fff3ae369394a'],
  )
  assert.deepEqual(
    of({
      method: 'GET',
      host: 's3.example.com',
      path: '/eimer',
      query: [
        ['prefix', 'werk/abc/'],
        ['list-type', '2'],
        ['continuation-token', '1ue/XY=='],
      ],
      payload: sha(''),
    }),
    [
      '/eimer?continuation-token=1ue%2FXY%3D%3D&list-type=2&prefix=werk%2Fabc%2F',
      'a2936da546503892acc56d016b0463e8a0daa195cccefbc13dcea0e408fc1c10',
    ],
  )
})

test('verschlüsselte Dateien lassen sich weder ändern noch vertauschen', () => {
  const key = randomBytes(32)
  const closed = seal(key, 'a/eins', Buffer.from('Inhalt'))
  assert.equal(unseal(key, 'a/eins', closed).toString(), 'Inhalt')
  assert.throws(() => unseal(key, 'a/zwei', closed))
  assert.throws(() => unseal(randomBytes(32), 'a/eins', closed))
  closed[14]! ^= 1
  assert.throws(() => unseal(key, 'a/eins', closed))
})

test('beim Einrichten sagt Headland genau, was nicht stimmt', async () => {
  assert.equal((await bench.emi.get<PanelSettings>('settings')).depot, null)
  assert.equal(await reasonOf(set({ ...storage.wish, bucket: 'anderer' })), 'Diesen Bucket gibt es dort nicht')
  assert.equal(await reasonOf(set({ ...storage.wish, user: 'FALSCH' })), 'Der Speicher kennt diesen Zugangsschlüssel nicht')
  assert.equal(await reasonOf(set({ ...storage.wish, secret: 'falsch' })), 'Der geheime Schlüssel stimmt nicht')
  assert.equal(await reasonOf(set({ ...storage.wish, region: 'us-west-2' })), 'Die Region stimmt nicht')
  assert.match(await reasonOf(set({ ...storage.wish, folder: '../weg' })), /Nur Buchstaben/)
  assert.match(await reasonOf(set({ ...storage.wish, endpoint: 'ftp://x' })), /beginnt mit https/)
  assert.equal((await bench.emi.get<PanelSettings>('settings')).depot, null)
  assert.equal(storage.objects.size, 0)
})

test('nach jedem Backup landet nur Neues verschlüsselt in der Fernsicherung', async () => {
  await backup('erstes')
  assert.equal((await state()).away.on, false)
  await set({ ...storage.wish, phrase: PHRASE })
  const { depot } = await bench.emi.get<PanelSettings>('settings')
  assert.deepEqual([depot!.kind, depot!.bucket, depot!.sealed], ['s3', 'eimer', true])
  assert.ok(!JSON.stringify(depot).includes(storage.wish.secret))
  await sent()
  const names = storage.names(id)
  assert.ok(names.length > 20)
  const blocks = await bench.panel.backups.blocksOf(id, (await state()).backups[0]!.id)
  assert.ok(!names.some((name) => blocks.some((block) => name.includes(block.slice(2)))))
  assert.ok(![...storage.objects.values()].some((data) => data.includes('Survival')))
  storage.calls.length = 0
  await writeFile(join(bench.folderOf(id), 'config', '3.yml'), 'anders\n')
  await backup('zweites')
  await sent()
  assert.equal(storage.calls.filter((call) => call.startsWith('PUT') && call.includes('/blocks/')).length, 1)
  assert.equal(storage.names(id).filter((name) => /[\da-f-]{36}\.json\.zst$/.test(name)).length, 2)
})

test('was hier aufgeräumt wird, verschwindet auch dort, Fremdes bleibt', async () => {
  const { backups } = await state()
  const depot = bench.panel.courier.place()!
  const key = Buffer.from(depot.key!, 'base64')
  const strange = '11111111-1111-4111-8111-111111111111'
  const hash = 'ab'.repeat(32)
  const paper = await promisify(zstdCompress)(
    Buffer.from(JSON.stringify({ version: 1, folders: [], files: [{ path: 'x', size: 1, at: 1, mode: 420, blocks: [hash] }] })),
  )
  const { openDepot } = await import('../server/depot.ts')
  const open = openDepot(depot)
  await open.put(`${id}/${strange}.json.zst`, paper)
  await open.put(`${id}/${open.blockName(hash)}`, Buffer.from('fremd'))
  await open.put(`${id}/blocks/00/lose`, Buffer.from('lose'))
  assert.ok(key.length === 32)
  const count = storage.names(id).length
  await bench.finished(await bench.emi.call<{ job: Job }>('DELETE', `servers/${id}/backups/${backups.at(-1)!.id}`))
  await bench.emi.post(`servers/${id}/backups/away`)
  await sent()
  const names = storage.names(id)
  assert.equal(names.length, count - 3)
  assert.ok(names.some((name) => name.endsWith(`${strange}.json.zst`)) && names.some((name) => name.endsWith(open.blockName(hash))))
  await open.remove(`${id}/${strange}.json.zst`)
  await open.remove(`${id}/${open.blockName(hash)}`)
})

test('beschädigte Blöcke heilt die Prüfung aus der Fernsicherung', async () => {
  const [newest] = (await state()).backups
  const block = (await bench.panel.backups.blocksOf(id, newest!.id))[2]!
  const file = join(bench.config.folders.backups, id, 'blocks', block.slice(0, 2), block.slice(2))
  const good = await readFile(file)
  await writeFile(file, 'kaputt')
  await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/backups/${newest!.id}/check`))
  assert.ok((await readFile(file)).equals(good))
  assert.equal((await state()).backups[0]!.damaged, false)
})

test('antwortet der Speicher nicht, steht das bei den Backups und holt sich später nach', async () => {
  storage.state.down = true
  await backup('ohne Netz')
  const { away } = await until(
    async () => {
      const found = await state()
      return found.away.problem ? found : null
    },
    'das Problem',
    60_000,
  )
  assert.match(german(away.problem!), /antwortet mit 503/)
  storage.state.down = false
  await bench.emi.post(`servers/${id}/backups/away`)
  await sent()
  assert.equal((await state()).away.problem, null)
})

test('auf einem neuen Rechner kommt der ganze Server zurück', async () => {
  const fresh = await openBench()
  try {
    assert.match(await reasonOf(set(storage.wish, fresh)), /verschlüsselt/)
    assert.match(await reasonOf(set({ ...storage.wish, phrase: 'geraten' }, fresh)), /nicht öffnen/)
    await set({ ...storage.wish, phrase: PHRASE }, fresh)
    await set(storage.wish, fresh)
    const [found] = await fresh.emi.get<DepotServer[]>('settings/depot/servers')
    assert.deepEqual([found!.id, found!.name, found!.here], [id, 'Survival', false])
    await fresh.finished(await fresh.emi.post<{ job: Job }>(`settings/depot/servers/${id}`))
    const back = await fresh.emi.get<ServerDetail>(`servers/${id}`)
    assert.deepEqual([back.name, back.state], ['Survival', 'stopped'])
    for (const name of ['gross.bin', 'config/3.yml', 'server.properties'])
      assert.ok((await readFile(join(fresh.folderOf(id), name))).equals(await readFile(join(bench.folderOf(id), name))), name)
    const there = await state(id, fresh)
    assert.equal(there.backups.length, (await state()).backups.length)
    assert.ok(there.backups.every(({ awayAt }) => awayAt !== null))
    await assert.rejects(fresh.emi.post(`settings/depot/servers/${id}`), /gibt es hier schon/)
    await fresh.reach(id, 'stopped')
    await fresh.emi.post(`servers/${id}/power`, { action: 'start' })
    await fresh.reach(id, 'running')
  } finally {
    await fresh.close()
  }
})

test('ein untergeschobenes Verzeichnis schreibt nichts außerhalb des Servers', async () => {
  const papers = await promisify(zstdCompress)(
    Buffer.from(
      JSON.stringify({ version: 1, folders: [], files: [{ path: '../../fremd', size: 1, at: 1, mode: 420, blocks: ['ab'.repeat(32)] }] }),
    ),
  )
  await assert.rejects(bench.panel.backups.blocksIn(papers), /beschädigt/)
})

test('auch über SFTP, und ein ausgetauschter Rechner fällt auf', async () => {
  const port = await freePort()
  const box = await openBench({ SFTP_PORT: String(port) })
  try {
    await box.make({ name: 'Ablage' })
    await box.emi.call<Sftp>('PUT', 'sftp', { on: true })
    const wish = { kind: 'sftp', host: '127.0.0.1', port, folder: 'Ablage/fern', user: 'Emi', secret: PASSWORD, phrase: '', print: '' }
    assert.match(await reasonOf(set({ ...wish, secret: 'falsch' })), /nimmt Name und Passwort nicht an/)
    await set(wish)
    const { depot } = await bench.emi.get<PanelSettings>('settings')
    assert.equal(depot!.print, (await box.emi.get<Sftp>('sftp')).print)
    assert.equal(depot!.sealed, false)
    await sent()
    const [server] = await readdir(join(box.config.folders.servers))
    const there = join(box.config.folders.servers, server!, 'fern', id)
    assert.ok((await readdir(there)).includes('server.json.zst'))
    assert.deepEqual(
      (await bench.emi.get<DepotServer[]>('settings/depot/servers')).map(({ name, here }) => [name, here]),
      [['Survival', true]],
    )
    assert.match(await reasonOf(set({ ...wish, secret: '', print: 'SHA256:anders' })), /anderen Fingerabdruck/)
    await bench.emi.call('DELETE', 'settings/depot')
    assert.equal((await state()).away.on, false)
  } finally {
    await box.close()
  }
})

test('Server auf einem Node lagern ihre Backups selbst aus', async () => {
  const made = await bench.emi.post<{ id: string; secret: string }>('nodes', { name: 'Keller', address: '127.0.0.1', port: 1, players: '' })
  const node = await openBench({ NODE_KEY: made.secret, PORT_RANGE: '26965-27064' })
  const wire = await node.listen()
  try {
    await bench.emi.call('PUT', `nodes/${made.id}`, { name: 'Keller', address: '127.0.0.1', port: wire.port, players: '' })
    await until(async () => (await bench.emi.get<NodeInfo[]>('nodes'))[0]?.up, 'die Verbindung')
    await set({ ...storage.wish, phrase: PHRASE })
    const { id: far } = await bench.emi.post<{ id: string }>('servers', {
      node: made.id,
      name: 'Fern',
      software: 'paper',
      version: '26.4.1',
      memory: 1024,
      port: 26965,
      eula: true,
      start: false,
      whitelist: false,
    })
    await bench.reach(far, 'stopped')
    await bench.emi.post<{ job: Job }>(`servers/${far}/backups`, { note: '' })
    await until(async () => (await state(far)).backups[0]?.awayAt, 'das Auslagern auf dem Node', 10_000)
    assert.ok(storage.names(far).length > 2)
    const listed = async () => (await bench.emi.get<DepotServer[]>('settings/depot/servers')).find((entry) => entry.id === far)
    await until(listed, 'das Verzeichnis im Speicher')
    assert.equal((await listed())?.here, true)
  } finally {
    await wire.close()
    await node.close()
  }
})
