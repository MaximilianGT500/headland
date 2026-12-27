import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { after, before, test } from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { forOneDatabase } from '../server/databases.ts'
import type { BackupsState, DatabasesState, Job, NodeInfo } from '../shared/types.ts'
import { german, openBench, until, type Bench } from './werkzeug.ts'

let bench: Bench
let id = ''

const state = (server = id) => bench.emi.get<DatabasesState>(`servers/${server}/databases`)
const named = async (name: string, server = id) => (await state(server)).databases.find((entry) => entry.name === name)!
const make = async (name: string, server = id) =>
  bench.finished(await bench.emi.post<{ job: Job }>(`servers/${server}/databases`, { name }))
const fill = async (name: string, content: Buffer | string) =>
  bench.finished(await bench.emi.upload<{ job: Job }>('PUT', `servers/${id}/databases/${name}/upload?file=x.sql`, content))
const containers = () => [...bench.docker.containers.values()].filter(({ name }) => name === 'headland-datenbank')
const TABLE = "CREATE TABLE spieler (name TEXT);\nINSERT INTO spieler VALUES ('Emi');\n"

before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Survival' })
})
after(() => bench.close())

test('die erste Datenbank startet MariaDB abgeschottet im Netz der Server', async () => {
  assert.deepEqual((await state()).databases, [])
  assert.equal(containers().length, 0)
  await make('rechte')
  assert.ok(bench.docker.pulled.includes('mariadb:12.3'))
  const [container] = containers()
  const { HostConfig: host, ...spec } = container!.spec as unknown as {
    HostConfig: Record<string, unknown>
    User: string
    Env: string[]
    NetworkingConfig: unknown
  }
  assert.deepEqual(
    [host.CapDrop, host.ReadonlyRootfs, host.NetworkMode, host.PortBindings, host.RestartPolicy],
    [['ALL'], true, 'headland', undefined, { Name: 'unless-stopped' }],
  )
  assert.notEqual(spec.User, '0:0')
  assert.deepEqual(spec.NetworkingConfig, { EndpointsConfig: { headland: { Aliases: ['datenbank'] } } })
  assert.ok(!spec.Env.some((entry) => /PASSWORD=/.test(entry)))
  const { host: address, port, databases, problem } = await state()
  assert.deepEqual([address, port, problem], ['datenbank', 3306, null])
  assert.deepEqual(
    databases.map(({ name, full, tables }) => [name, full, tables]),
    [['rechte', `${id}_rechte`, 0]],
  )
  assert.match(databases[0]!.password, /^[A-Za-z0-9]{20,}$/)
})

test('Namen sind einfach und je Server einmalig', async () => {
  await assert.rejects(make('rechte'), /gibt es schon/)
  await assert.rejects(make("x'; DROP"), /Nur Buchstaben/)
  await assert.rejects(make('a'.repeat(21)), /Höchstens 20/)
  const other = await bench.make({ name: 'Kreativ' })
  await make('rechte', other)
  assert.notEqual((await named('rechte', other)).password, (await named('rechte')).password)
  await bench.emi.call('DELETE', `servers/${other}`)
  assert.ok(!bench.docker.maria.databases.has(`${other}_rechte`))
  assert.equal(containers().length, 1)
})

test('einspielen und herunterladen, auch gepackt und aus fremden Exporten', async () => {
  await fill('rechte', TABLE)
  await fill(
    'rechte',
    gzipSync('CREATE DATABASE `alt`;\nUSE `alt`;\nCREATE TABLE zwei (a INT);\nCREATE DEFINER=`root`@`%` PROCEDURE p() SELECT 1;\n'),
  )
  const { size, tables } = await named('rechte')
  assert.equal(tables, 2)
  assert.ok(size! > 0)
  const response = await bench.emi.raw('GET', `servers/${id}/databases/rechte/download`)
  assert.match(response.headers.get('content-disposition')!, /rechte\.sql\.gz/)
  const text = gunzipSync(Buffer.from(await response.arrayBuffer())).toString('utf8')
  assert.ok(text.includes("INSERT INTO spieler VALUES ('Emi')") && text.includes('CREATE PROCEDURE p()'))
  await assert.rejects(fill('rechte', '\\! touch /tmp/x\n'), /sandbox/)
  await assert.rejects(fill('rechte', Buffer.from([0x89, 0x50, 0, 0, 1])), /keine SQL-Datei/)
  assert.deepEqual(await readdir(bench.config.folders.temp), [])
})

test('Zeilen in Daten bleiben beim Aufräumen fremder Exporte unberührt', async () => {
  const parts = [
    'INSERT INTO a VALUES (',
    "'CREATE DEFINER=`x`@`y` bleibt ä🙂');\n/*!50013 DEFI",
    'NER=`root`@`%` SQL SECURITY DEFINER */\nUSE `b`;\nSELECT 1',
  ]
  const source = async function* () {
    for (const part of parts) yield Buffer.from(part)
  }
  let text = ''
  for await (const part of forOneDatabase(source())) text += part.toString('utf8')
  assert.equal(text, "INSERT INTO a VALUES ('CREATE DEFINER=`x`@`y` bleibt ä🙂');\n/*!50013 SQL SECURITY DEFINER */\n\nSELECT 1")
})

test('ein neues Passwort gilt sofort', async () => {
  const { password } = await named('rechte')
  await bench.emi.post(`servers/${id}/databases/rechte/password`)
  const next = (await named('rechte')).password
  assert.notEqual(next, password)
  assert.equal(bench.docker.maria.users.get(`${id}_rechte`), next)
  await fill('rechte', 'SELECT 1;\n')
})

test('Backups enthalten die Datenbanken und holen sie zurück', async () => {
  const { password } = await named('rechte')
  await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/backups`, { note: '' }))
  assert.ok(!existsSync(`${bench.folderOf(id)}/.headland`))
  const [backup] = (await bench.emi.get<BackupsState>(`servers/${id}/backups`)).backups
  await bench.emi.post(`servers/${id}/databases/rechte/password`)
  await bench.emi.call('DELETE', `servers/${id}/databases/rechte`)
  assert.equal(containers().length, 0)
  await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/backups/${backup!.id}/restore`, { only: [] }))
  const back = await named('rechte')
  assert.deepEqual([back.password, back.tables], [password, 2])
  assert.ok(!existsSync(`${bench.folderOf(id)}/.headland`))
})

test('antwortet MariaDB nicht, entsteht das Backup trotzdem und sagt es', async () => {
  const { run } = bench.docker.maria
  bench.docker.maria.run = (command, env, input) =>
    command[0] === 'mariadb-dump' ? { code: 2, out: '', err: 'mariadb-dump: Got error: 2013\n' } : run(command, env, input)
  await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/backups`, { note: 'Vor dem Umbau' }))
  bench.docker.maria.run = run
  const [backup] = (await bench.emi.get<BackupsState>(`servers/${id}/backups`)).backups
  assert.equal(german(backup!.note), 'Vor dem Umbau, ohne Datenbanken')
})

test('beim Umzug auf einen Node ziehen die Datenbanken mit', async () => {
  const made = await bench.emi.post<{ id: string; secret: string }>('nodes', { name: 'Keller', address: '127.0.0.1', port: 1, players: '' })
  const node = await openBench({ NODE_KEY: made.secret, PORT_RANGE: '26865-26964' })
  const wire = await node.listen()
  try {
    await bench.emi.call('PUT', `nodes/${made.id}`, { name: 'Keller', address: '127.0.0.1', port: wire.port, players: '' })
    await until(async () => (await bench.emi.get<NodeInfo[]>('nodes'))[0]?.up, 'die Verbindung')
    const { password } = await named('rechte')
    await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/move`, { node: made.id }))
    assert.equal(containers().length, 0)
    const there = await named('rechte')
    assert.deepEqual([there.password, there.tables], [password, 2])
    assert.ok(node.docker.maria.databases.get(`${id}_rechte`)?.includes('spieler'))
    assert.ok(!existsSync(`${node.folderOf(id)}/.headland`))
  } finally {
    await wire.close()
    await node.close()
  }
})
