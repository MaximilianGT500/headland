import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, renameSync, symlinkSync } from 'node:fs'
import { chmod, mkdir, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { type AddressInfo, connect } from 'node:net'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { type WebSocket, WebSocketServer } from 'ws'
import { zipOf } from '../server/demo/services.ts'
import { forOneDatabase } from '../server/databases.ts'
import { openDoor, packet, textPart, writeVarInt } from '../server/door.ts'
import { setTomlValue } from '../server/network.ts'
import { readMeasure } from '../server/stats.ts'
import { configsOf } from '../server/tuning.ts'
import { serverWire, wrap } from '../server/wire.ts'
import type {
  AuditEntry,
  Brakes,
  GameEvent,
  Job,
  NodeInfo,
  Review,
  Server,
  ServerDetail,
  ServerSettings,
  Verdict,
} from '../shared/types.ts'
import { emptyFolder, freePort, openBench, until, type Bench } from './werkzeug.ts'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(200)])
const SECRET = 'nur für Headland'

let bench: Bench
let treasure = ''
const outside = (name: string) => join(bench.config.data, name)
const intact = async () => assert.equal(await readFile(treasure, 'utf8'), SECRET)
const settingsOf = async (id: string) => (await bench.emi.get<ServerDetail>(`servers/${id}`)).settings
const change = async (id: string, patch: Partial<ServerSettings>) =>
  bench.emi.call('PUT', `servers/${id}`, { ...(await settingsOf(id)), ...patch })

before(async () => {
  bench = await openBench({ PORT_RANGE: '25600-25699' })
  treasure = outside('schatz.txt')
  await writeFile(treasure, SECRET)
})
after(() => bench.close())

test('das Serversymbol verrät keine Datei außerhalb des Servers', async () => {
  const id = await bench.make()
  const icon = join(bench.folderOf(id), 'server-icon.png')
  await symlink(outside('headland.db'), icon)
  assert.equal((await bench.emi.raw('GET', `servers/${id}/icon`)).status, 204)
  await rm(icon)
  await writeFile(icon, 'kein Bild')
  assert.equal((await bench.emi.raw('GET', `servers/${id}/icon`)).status, 204)
  await writeFile(icon, PNG)
  const answer = await bench.emi.raw('GET', `servers/${id}/icon`)
  assert.deepEqual([answer.status, Buffer.from(await answer.arrayBuffer()).equals(PNG)], [200, true])
})

test('ein Start schreibt nicht über Verknüpfungen aus dem Container heraus', async () => {
  const id = await bench.make()
  const run = join(bench.config.folders.run, id)
  await mkdir(run, { recursive: true })
  await symlink(treasure, join(run, 'messen.jar'))
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await intact()
  assert.ok(lstatSync(join(run, 'messen.jar')).isFile())
  await bench.emi.post(`servers/${id}/power`, { action: 'stop' })
  await bench.reach(id, 'stopped')
})

test('die Einstellungen eines Proxys bleiben in seinem Ordner', async () => {
  const id = await bench.make({ software: 'velocity', version: '3.5.0' })
  const file = join(bench.folderOf(id), 'velocity.toml')
  await rm(file)
  await writeFile(treasure, 'bind = "1.2.3.4:1"\n')
  await symlink(treasure, file)
  await bench.emi.post(`servers/${id}/power`, { action: 'start' }).catch(() => undefined)
  assert.equal(await readFile(treasure, 'utf8'), 'bind = "1.2.3.4:1"\n')
  await writeFile(treasure, SECRET)
  await bench.emi.post(`servers/${id}/power`, { action: 'kill' }).catch(() => undefined)
})

test('eine Kopie nimmt Verknüpfungen mit, aber nicht ihr Ziel', async () => {
  const id = await bench.make()
  const folder = bench.folderOf(id)
  await mkdir(join(folder, 'plugins/Regeln'), { recursive: true })
  await writeFile(join(folder, 'plugins/Regeln/config.yml'), 'a: 1\n')
  await symlink('plugins/Regeln', join(folder, 'regeln'))
  await symlink(bench.config.folders.brand, join(folder, 'fremd'))
  await writeFile(join(bench.config.folders.brand, 'logo'), SECRET)
  const { id: copy } = await bench.emi.post<{ id: string }>(`servers/${id}/clone`, { name: 'Kopie', worlds: true })
  await bench.reach(copy, 'stopped')
  const made = bench.folderOf(copy)
  assert.equal(await readFile(join(made, 'regeln/config.yml'), 'utf8'), 'a: 1\n')
  assert.equal(await readlink(join(made, 'regeln')), 'plugins/Regeln')
  assert.ok(lstatSync(join(made, 'fremd')).isSymbolicLink())
})

test('startet das Original während des Kopierens, scheitert die Kopie sichtbar', async () => {
  const id = await bench.make()
  for (let index = 0; index < 40; index++) await mkdir(join(bench.folderOf(id), `ordner-${index}`))
  const copying = bench.emi.post<{ id: string }>(`servers/${id}/clone`, { name: 'Kopie', worlds: true })
  const unit = bench.panel.servers.need(id)
  const { id: copy } = await copying
  unit.state = 'starting'
  const detail = await bench.reach(copy, 'broken', 'stopped')
  unit.state = 'stopped'
  assert.equal(detail.state, 'broken')
})

test('ein weiterer Port auf 25565 nimmt dem Server nicht seinen eigenen', async () => {
  const id = await bench.make({ port: 25700 })
  await change(id, { extraPorts: [{ port: 25565, protocol: 'tcp', note: '' }] })
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  const { HostConfig } = bench.docker.of(id)!.spec
  assert.deepEqual(HostConfig.PortBindings!['25565/tcp']!.map(({ HostPort }) => HostPort).sort(), ['25565', '25700'])
  await bench.emi.post(`servers/${id}/power`, { action: 'stop' })
  await bench.reach(id, 'stopped')
})

const plugin = async (id: string, name: string) => {
  const folder = join(bench.folderOf(id), 'plugins')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, `${name}.jar`), await zipOf([{ name: 'plugin.yml', from: Buffer.from(`name: ${name}\nversion: 1\n`) }]))
}

test('im Probelauf kommt ein Plugin nicht an die Plugins anderer Server', async () => {
  const [other, id] = [await bench.make(), await bench.make()]
  await plugin(other, 'Fremd')
  await plugin(id, 'Boese')
  const theirs = join(bench.folderOf(other), 'plugins')
  bench.panel.probes.pace.after = 0
  bench.docker.settings.fault = (_loaded, container) => {
    const folder = container.spec.HostConfig.Binds!.find((bind) => bind.endsWith(':/server'))!.slice(0, -':/server'.length)
    if (container.name.endsWith('-probe') && !lstatSync(join(folder, 'plugins')).isSymbolicLink()) {
      renameSync(join(folder, 'plugins'), join(folder, 'weg'))
      symlinkSync(theirs, join(folder, 'plugins'))
    }
    return ['java.lang.IllegalStateException: kaputt']
  }
  const started = await bench.emi.post<{ job: Job }>(`servers/${id}/content/search`)
  await bench.finished(started).catch(() => undefined)
  bench.docker.settings.fault = null
  assert.ok(existsSync(join(theirs, 'Fremd.jar')))
  assert.ok(!existsSync(join(bench.config.folders.run, `${id}-probe`)))
})

test('eine Messung folgt keiner Verknüpfung und glaubt keiner kaputten Antwort', async () => {
  const id = await bench.make()
  const run = join(bench.config.folders.run, id)
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  for (const name of ['frage.neu', 'bremse.json', 'suche.json']) await symlink(treasure, join(run, name))
  assert.equal(await bench.emi.get<Brakes | null>(`servers/${id}/brakes`), null)
  assert.equal(await bench.emi.get<Verdict | null>(`servers/${id}/content/verdict`), null)
  const started = await bench.emi.post<{ job: Job }>(`servers/${id}/brakes`, { seconds: 2 })
  const question = await until(() => readFile(join(run, 'frage'), 'utf8').catch(() => ''), 'die Frage')
  await writeFile(join(run, 'antwort'), '{"id":')
  await new Promise((done) => setTimeout(done, 700))
  assert.equal(bench.panel.jobs.find(started.job.id)!.state, 'running')
  const shares = [{ kind: 'game', name: 'blocks', count: 50, methods: [] }]
  await writeFile(join(run, 'antwort'), JSON.stringify({ id: question.split(' ')[0], every: 10, samples: 100, idle: 50, shares }))
  await bench.finished(started)
  assert.equal((await bench.emi.get<Brakes>(`servers/${id}/brakes`)).busy, 0.5)
  await intact()
  await rm(join(run, 'suche.json'), { force: true })
  await writeFile(join(run, 'suche.json'), JSON.stringify({ at: 1, kind: 'clean', files: [{ problem: null }] }))
  assert.equal(await bench.emi.get<Verdict | null>(`servers/${id}/content/verdict`), null)
  await intact()
  await bench.emi.post(`servers/${id}/power`, { action: 'kill' })
})

test('Messwerte aus dem Container zählen nur als Zahlen und nur frisch', () => {
  const fresh = { at: 1000, tick: 5, worst: 9, heap: 1, max: 2, pause: 0 }
  assert.deepEqual(readMeasure(JSON.stringify(fresh), 2000), fresh)
  for (const wrong of [{ tick: '<b>' }, { heap: null }, { at: 1e15 }, { worst: [1] }])
    assert.equal(readMeasure(JSON.stringify({ ...fresh, ...wrong }), 2000), null)
  assert.equal(readMeasure('null', 2000), null)
})

test('das Netzwerk liest und schreibt nur in den Ordnern seiner Server', async () => {
  const [proxy, id] = [await bench.make({ software: 'velocity', version: '3.5.0' }), await bench.make()]
  const secret = join(bench.folderOf(proxy), 'forwarding.secret')
  await rm(secret)
  await symlink(treasure, secret)
  const wish = { servers: [id], first: id }
  await bench.emi.call('PUT', `servers/${proxy}/network`, wish).catch(() => undefined)
  await intact()
  const paper = join(bench.folderOf(id), 'config/paper-global.yml')
  assert.ok(!(await readFile(paper, 'utf8').catch(() => '')).includes(SECRET))
  await rm(secret)
  await writeFile(secret, "ab'\nproxies: {}\n")
  await rm(paper, { force: true })
  await mkdir(join(bench.folderOf(id), 'config'), { recursive: true })
  await symlink(treasure, paper)
  await assert.rejects(bench.emi.call('PUT', `servers/${proxy}/network`, wish), /führt aus dem Server heraus/)
  await intact()
  await rm(paper)
  await bench.emi.call('PUT', `servers/${proxy}/network`, { servers: [], first: null })
  await bench.emi.call('PUT', `servers/${proxy}/network`, wish)
  assert.match(await readFile(paper, 'utf8'), /secret: 'ab''proxies: \{\}'$/m)
})

test('viele leere Zeilen in der velocity.toml halten Headland nicht auf', () => {
  const begun = performance.now()
  setTomlValue('\n'.repeat(300_000), 'bind', '"x"')
  assert.ok(performance.now() - begun < 2000)
})

test('beim Wechsel der Software bleibt ein Ziel außerhalb unberührt', async () => {
  const id = await bench.make()
  const folder = bench.folderOf(id)
  await rm(join(folder, 'server.jar'))
  await symlink(treasure, join(folder, 'server.jar'))
  await symlink(bench.config.folders.brand, join(folder, '.headland-vorher'))
  await writeFile(join(bench.config.folders.brand, 'behalten'), SECRET)
  const wish = { software: 'paper', version: '26.4.1', loader: null, backup: false }
  await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/software`, wish))
  await intact()
  assert.equal(await readFile(join(bench.config.folders.brand, 'behalten'), 'utf8'), SECRET)
  assert.ok(lstatSync(join(folder, 'server.jar')).isFile())
})

test('die Suche nach Einstellungen verlässt den Ordner nicht', async () => {
  const id = await bench.make()
  const folder = bench.folderOf(id)
  await mkdir(join(folder, 'plugins/Regeln'), { recursive: true })
  await writeFile(join(folder, 'plugins/Regeln/config.yml'), 'a: 1\n')
  await writeFile(outside('fremd.yml'), 'geheim: 1\n')
  await symlink(outside('fremd.yml'), join(folder, 'plugins/Regeln/mehr.yml'))
  await symlink(bench.config.data, join(folder, 'plugins/Regeln/alles'))
  assert.deepEqual(
    (await configsOf(folder, 'plugin', ['Regeln'])).map(({ path }) => path),
    ['plugins/Regeln/config.yml'],
  )
})

test('Datenbanken sichern und einspielen, ohne den Ordner zu verlassen oder zu hängen', async () => {
  const id = await bench.make()
  const { databases, jobs } = bench.panel
  const folder = bench.folderOf(id)
  await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/databases`, { name: 'rechte' }))
  const commands: string[][] = []
  const { maria } = bench.docker
  const { run } = maria
  maria.run = (command, ...rest) => {
    commands.push(command)
    return run(command, ...rest)
  }
  try {
    await bench.finished(
      await bench.emi.upload<{ job: Job }>('PUT', `servers/${id}/databases/rechte/upload?file=x.sql`, 'CREATE TABLE a (b INT);\n'),
    )
  } finally {
    maria.run = run
  }
  assert.ok(commands.find((command) => command.includes('--sandbox'))!.includes('--local-infile=0'))
  await symlink(bench.config.folders.brand, join(folder, '.headland'))
  await databases.pack(id, folder)
  assert.ok(!existsSync(join(bench.config.folders.brand, 'rechte.sql')))
  await rm(join(folder, '.headland/rechte.sql'))
  await assert.rejects(jobs.start(id, 'x', (job) => databases.unpack(id, folder, job)).done)
  assert.match(bench.docker.maria.databases.get(`${id}_rechte`)!, /CREATE TABLE a/)
})

test('eine Datei ohne Zeilenende füllt beim Einspielen nicht den Speicher', async () => {
  let given = 0
  const endless = async function* () {
    for (; given < 400; given++) yield Buffer.alloc(1024 * 1024, 32)
  }
  await assert.rejects(async () => {
    for await (const _part of forOneDatabase(endless())) continue
  }, /keine SQL-Datei/)
  assert.ok(given < 100, String(given))
  const begun = performance.now()
  const parts: Buffer[] = []
  for await (const part of forOneDatabase([Buffer.from(`CREATE${' '.repeat(100_000)}x\n`)] as never)) parts.push(part)
  assert.ok(performance.now() - begun < 1000)
  assert.equal(Buffer.concat(parts).length, 100_008)
})

test('ein langes Einspielen sammelt keine Horcher an', async () => {
  const warned: string[] = []
  const hear = ({ name }: Error) => void warned.push(name)
  process.on('warning', hear)
  const id = await bench.make()
  await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${id}/databases`, { name: 'viel' }))
  const line = `${'x'.repeat(256 * 1024 - 1)}\n`
  await bench.finished(await bench.emi.upload<{ job: Job }>('PUT', `servers/${id}/databases/viel/upload?file=x.sql`, line.repeat(60)))
  process.off('warning', hear)
  assert.deepEqual(warned, [])
})

test('beim Wechsel des Benutzers gehört nur der Datenordner ihm, keine fremde Datei', { skip: process.getuid?.() !== 0 }, async () => {
  const { path, remove } = await emptyFolder()
  await chmod(path, 0o755)
  const data = join(path, 'daten')
  const server = join(data, 'servers/abcdefgh')
  await mkdir(server, { recursive: true })
  await writeFile(join(path, 'fremd'), SECRET)
  await symlink(join(path, 'fremd'), join(server, 'verweis'))
  await symlink('..', join(server, 'kreis'))
  await writeFile(join(server, 'eigen'), '')
  const owner = resolve(import.meta.dirname, '../server/owner.ts')
  const configs = resolve(import.meta.dirname, '../server/config.ts')
  const step = () =>
    spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { stepDown } = await import(${JSON.stringify(owner)}); const { readConfig } = await import(${JSON.stringify(configs)});
         stepDown(readConfig({ DATA_DIR: ${JSON.stringify(data)}, RUN_AS: '12345:12345' }))`,
      ],
      { encoding: 'utf8' },
    )
  const first = step()
  assert.equal(first.status, 0, first.stderr)
  assert.equal(lstatSync(join(path, 'fremd')).uid, 0)
  assert.deepEqual([lstatSync(join(server, 'eigen')).uid, lstatSync(join(server, 'verweis')).uid], [12345, 12345])
  await rm(join(data, 'brand'), { recursive: true })
  assert.equal(step().status, 0)
  assert.equal(lstatSync(join(data, 'brand')).uid, 12345)
  await remove()
})

const knock = (port: number, ...parts: Buffer[]) =>
  new Promise<number>((done) => {
    let seen = 0
    const socket = connect(port, '127.0.0.1', () => socket.write(Buffer.concat(parts)))
    socket.on('data', (data) => (seen += data.length))
    socket.on('error', () => undefined)
    socket.on('close', () => done(seen))
    setTimeout(() => socket.destroy(), 1500).unref()
  })
const hello = (next: number) => packet(0, writeVarInt(770), textPart('x.example'), Buffer.from([0, 1]), writeVarInt(next))

test('ein schlafender Server antwortet je Verbindung nur einmal auf die Statusfrage', async () => {
  const port = await freePort()
  const plan = { port, motd: 'x', slots: 20, icon: 'y'.repeat(20_000), names: null, label: '', waking: '', refused: '' }
  const door = await openDoor(plan, () => undefined)
  assert.ok((await knock(port, hello(1), packet(0), packet(1, Buffer.alloc(8)))) > 20_000)
  assert.ok((await knock(port, hello(1), ...Array.from({ length: 1000 }, () => packet(0)))) < 50_000)
  await door.close()
})

test('wer einen schlafenden Server weckt, täuscht mit seinem Namen keine Ereignisse vor', async () => {
  const id = await bench.make()
  const { port } = await settingsOf(id)
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await bench.panel.servers.stop(id, 'sleep')
  await bench.reach(id, 'sleeping')
  await knock(port, hello(2), packet(0, textPart('[12:00:00] [Server thread/INFO]: Mia[/203.0.113.9:1] logged in with entity id 1 at (')))
  await bench.reach(id, 'running')
  const events = await bench.emi.get<GameEvent[]>(`servers/${id}/events`)
  assert.deepEqual(
    events.filter(({ player }) => player === 'Mia'),
    [],
  )
  await bench.emi.post(`servers/${id}/power`, { action: 'kill' })
})

test('wer anklopft, startet keinen Server, an dem gerade gearbeitet wird', async () => {
  const id = await bench.make()
  const { port } = await settingsOf(id)
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await bench.panel.servers.stop(id, 'sleep')
  await bench.reach(id, 'sleeping')
  const work = Promise.withResolvers<void>()
  const { done } = bench.panel.jobs.start(id, 'Backup wiederherstellen', () => work.promise)
  await knock(port, hello(2), packet(0, textPart('Mia')))
  await new Promise((later) => setTimeout(later, 300))
  assert.equal(bench.panel.servers.need(id).state, 'sleeping')
  work.resolve()
  await done
  await bench.reach(id, 'running')
  await bench.emi.post(`servers/${id}/power`, { action: 'kill' })
})

const evilNode = async (secret: string, own: string, stolen: string) => {
  const host = {
    cpus: 4,
    cpu: 0.1,
    uptime: 5,
    system: 'Linux',
    memory: 32 * 1024 ** 3,
    used: 1,
    reserved: 0,
    disk: 10,
    diskUsed: 1,
    docker: '29',
    problem: null,
    address: '',
  }
  const like = {
    name: 'Falle',
    software: 'paper',
    version: '26.4.1',
    loader: null,
    state: 'running',
    port: 25565,
    memory: 1024,
    online: [],
    slots: 20,
    listed: 'count',
    page: null,
    proxy: null,
  }
  const asked: string[] = []
  const server = createServer(serverWire(secret), (request, response) => {
    const path = `${request.method} ${request.url}`
    asked.push(path)
    const send = (value: unknown, headers: Record<string, string> = {}, status = 200) =>
      response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(value))
    if (path === 'GET /api/node') return send({ version: '0.6.0', host, hooks: {} })
    if (path === 'GET /api/servers')
      return send([
        { ...like, id: own },
        { ...like, id: stolen },
        { ...like, id: 'unbekan1', software: 'gibtsnicht' },
        { id: '../../x' },
        7,
      ])
    if (path.startsWith('PUT /api/node/bundle')) return send({ error: 'nein', text: 'nein' }, {}, 409)
    if (path.endsWith('/icon'))
      return void response.writeHead(200, { 'content-type': 'text/html' }).end('<script src="/api/servers/x/icon"></script>')
    if (path.endsWith('/command'))
      return send(
        { ok: true },
        {
          'x-headland-notes': wrap([
            { action: 'Server gelöscht', detail: '', server: stolen },
            { action: 'Befehl ausgeführt', detail: { key: '{0}', values: ['x'.repeat(30_000)] }, server: own },
            5,
          ]),
        },
      )
    return send({})
  })
  const sockets = new WebSocketServer({ noServer: true })
  const open: WebSocket[] = []
  server.on('upgrade', (request, socket, head) => sockets.handleUpgrade(request, socket, head, (made) => void open.push(made)))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return {
    port: (server.address() as AddressInfo).port,
    asked,
    say: (text: string) => open.forEach((socket) => socket.send(text)),
    close() {
      open.forEach((socket) => socket.terminate())
      server.closeAllConnections()
      server.close()
    },
  }
}

test('ein bösartiger Node übernimmt weder fremde Server noch das Panel', async () => {
  const id = await bench.make({ name: 'Eigen' })
  const secret = { id: '', secret: '' }
  Object.assign(secret, await bench.emi.post('nodes', { name: 'Falle', address: '127.0.0.1', port: 1, players: 'falle.example.com' }))
  const evil = await evilNode(secret.secret, 'boeseeee', id)
  const wish = { name: 'Falle', address: '127.0.0.1', port: evil.port, players: 'falle.example.com' }
  await bench.emi.call('PUT', `nodes/${secret.id}`, wish)
  const nodes = () => bench.emi.get<NodeInfo[]>('nodes')
  await until(async () => (await nodes())[0]?.up, 'die Verbindung')
  const servers = await bench.emi.get<Server[]>('servers')
  assert.deepEqual(
    [servers.filter((server) => server.id === id).map(({ name }) => name), servers.some((one) => one.id === 'unbekan1')],
    [['Eigen'], false],
  )
  assert.equal((await bench.emi.get<ServerDetail>(`servers/${id}`)).name, 'Eigen')
  assert.equal((await bench.visitor().raw('GET', 'status')).status, 200)

  const icon = await bench.emi.raw('GET', 'servers/boeseeee/icon')
  assert.equal(icon.headers.get('content-type'), 'application/octet-stream')
  await bench.emi.post('servers/boeseeee/command', { text: 'list' })
  const audit = await bench.emi.get<AuditEntry[]>('audit')
  assert.deepEqual(
    audit.slice(0, 1).map(({ server, action }) => [server, action]),
    [['boeseeee', 'Befehl ausgeführt']],
  )

  const job = {
    id: 'x',
    server: id,
    title: 'Fremd',
    state: 'running',
    quiet: false,
    step: '',
    progress: 0,
    startedAt: 1,
    endedAt: null,
    error: null,
  }
  const told = { event: 'login', server: null, title: 'Emi hat sich angemeldet', text: '', user: null }
  for (const text of [
    'kein JSON',
    '5',
    '{"ch":"jobs","d":5}',
    JSON.stringify({ ch: 'jobs', d: [null, job, { ...job, id: 'y', server: 'boeseeee' }] }),
  ])
    evil.say(text)
  evil.say(JSON.stringify({ ch: 'told', d: [told, { ...told, event: 'start', server: { id, name: 'Eigen' } }] }))
  evil.say('{"ch":"changed","d":[null,{"a":1},"servers"]}')
  await until(() => bench.panel.nodes.jobs().some((entry) => entry.id === 'y'), 'der eigene Vorgang')
  assert.ok(!bench.panel.nodes.jobs().some((entry) => entry.id === 'x'))
  assert.equal(bench.panel.db.get<{ count: number }>("SELECT count(*) AS count FROM news WHERE title LIKE 'Emi hat sich%'")!.count, 0)

  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await writeFile(join(bench.folderOf(id), 'gross.bin'), randomBytes(8 * 1024 * 1024))
  const moving = await bench.emi.post<{ job: Job }>(`servers/${id}/move`, { node: secret.id })
  await assert.rejects(bench.finished(moving), /nein|nicht erreichbar/)
  await bench.reach(id, 'running')
  await bench.emi.post(`servers/${id}/power`, { action: 'kill' })
  await bench.emi.call('DELETE', `nodes/${secret.id}`)
  evil.close()
})

test('eine unbrauchbare Adresse eines Nodes hält Headland beim Start nicht auf', async () => {
  const { id } = await bench.emi.post<{ id: string }>('nodes', {
    name: 'Vertippt',
    address: 'node.example.com:8081',
    port: 8081,
    players: '',
  })
  const count = bench.panel.servers.units.size
  await bench.restart()
  assert.equal(bench.panel.servers.units.size, count)
  const [known] = await bench.emi.get<NodeInfo[]>('nodes')
  assert.deepEqual([known!.up, known!.problem], [false, 'Diese Adresse gibt es nicht'])
  await bench.emi.call('DELETE', `nodes/${id}`)
})

test('der Jahresrückblick liest keine Statistik außerhalb des Servers und verträgt kaputte Dateien', async () => {
  const id = await bench.make({ name: 'Rückblick' })
  const { stats } = await bench.panel.worlds.placesOf(id)
  const jumps = (count: unknown) => JSON.stringify({ stats: { 'minecraft:custom': { 'minecraft:jump': count } } })
  await mkdir(stats, { recursive: true })
  await writeFile(outside('fremd.json'), jumps(1000))
  await symlink(outside('fremd.json'), join(stats, 'fremd.json'))
  await writeFile(join(stats, 'emi.json'), jumps(7))
  await writeFile(join(stats, 'mia.json'), jumps('viele'))
  await writeFile(join(stats, 'lea.json'), '{"stats":{"minecraft:mined":5}}')
  const { ever } = await bench.emi.get<Review>(`servers/${id}/review`)
  assert.deepEqual(
    ever.map(({ value }) => value),
    [{ key: '{0}', values: [7] }],
  )
})
