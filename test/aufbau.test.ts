import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { after, before, test } from 'node:test'
import { createGunzip } from 'node:zlib'
import { readConfig } from '../server/config.ts'
import { createParcel, SETUP, ticketOf } from '../server/parcel.ts'
import { tarEntries } from '../server/tar.ts'
import type { AdminOverview, Host, MainState, NodeInfo, Overview, Server, ServerDetail } from '../shared/types.ts'
import { emptyFolder, openBench, until, type Bench } from './werkzeug.ts'

const ROOT = resolve(import.meta.dirname, '..')
const wish = {
  name: 'Fern',
  software: 'paper',
  version: '26.4.1',
  memory: 1024,
  port: 25565,
  eula: true,
  start: false,
  whitelist: false,
}

let panel: Bench
let node: Bench | undefined
let wire: Awaited<ReturnType<Bench['listen']>> | undefined
before(async () => {
  panel = await openBench({ PANEL_ONLY: '1', DOCKER_HOST: 'unix:///dev/null' })
})
after(async () => {
  await wire?.close()
  await node?.close()
  await panel.close()
})

test('ein Panel ohne eigene Server braucht kein Docker und sagt, was fehlt', async () => {
  const main = await panel.emi.get<MainState>('main')
  assert.deepEqual([main.alone, main.fixed], [true, true])
  const host = await panel.emi.get<Host>('host')
  assert.deepEqual([host.docker, host.problem], [null, null])
  assert.deepEqual((await panel.emi.get<Overview>('overview')).hosts, [])
  const { checks } = await panel.emi.get<AdminOverview>('admin')
  assert.ok(checks.some(({ id, to }) => id === 'node' && to === '/verwaltung/nodes'))
  assert.ok(!checks.some(({ id }) => id === 'docker'))
  await assert.rejects(panel.emi.post('servers', wish), /läuft nur das Panel/)
  await assert.rejects(panel.emi.post('servers', { ...wish, node: 'auto' }), /Noch ist kein Rechner/)
  await assert.rejects(panel.emi.upload('POST', 'uploads?name=a.zip', 'x'), /läuft nur das Panel/)
})

test('mit einem Node legt es dort Server an und behält sie dort', async () => {
  const { id, secret } = await panel.emi.post<{ id: string; secret: string }>('nodes', {
    name: 'Keller',
    address: '127.0.0.1',
    port: 1,
    players: '',
  })
  node = await openBench({ NODE_KEY: secret, PORT_RANGE: '26565-26664' })
  wire = await node.listen()
  await panel.emi.call('PUT', `nodes/${id}`, { name: 'Keller', address: '127.0.0.1', port: wire!.port, players: '' })
  await until(async () => (await panel.emi.get<NodeInfo[]>('nodes'))[0]?.up, 'die Verbindung')
  assert.equal((await panel.emi.get<{ node: string }>('place?memory=1024')).node, id)
  const made = await panel.emi.post<{ id: string }>('servers', { ...wish, node: 'auto' })
  const server = await until(async () => {
    const found = await panel.emi.get<ServerDetail>(`servers/${made.id}`)
    return found.state === 'stopped' && found
  }, 'der Server')
  assert.equal(server.node?.id, id)
  await assert.rejects(panel.emi.post(`servers/${made.id}/move`, { node: null }), /läuft nur das Panel/)
  assert.equal((await panel.emi.get<Overview>('overview')).hosts.length, 1)
  assert.ok((node!.panel.db.readSetting<number>('contact') ?? 0) > 0)

  const parcel = (ticket: string) => panel.app.request('/paket.tar.gz', { headers: { 'x-headland-node': ticket } })
  assert.equal((await parcel('')).status, 403)
  assert.equal((await parcel(ticketOf('falsch'))).status, 403)
  assert.equal((await parcel(ticketOf(secret))).status, 409)
})

test('ob hier Server laufen, lässt sich umstellen, solange keine da sind', async () => {
  const bench = await openBench()
  try {
    const { version: _version, fixed, ...main } = await bench.emi.get<MainState>('main')
    assert.equal(fixed, false)
    await bench.emi.call('PUT', 'main', { ...main, alone: true })
    await assert.rejects(bench.emi.post('servers', wish), /läuft nur das Panel/)
    await bench.emi.call('PUT', 'main', { ...main, alone: false })
    await bench.make({ name: 'Nah' })
    await assert.rejects(bench.emi.call('PUT', 'main', { ...main, alone: true }), /Hier liegen noch Server/)
    assert.equal((await bench.emi.get<Server[]>('servers')).length, 1)
  } finally {
    await bench.close()
  }
})

test('das Panel gibt Skript und Paket für Nodes heraus', async () => {
  for (const name of ['install.sh', 'install.ps1'])
    assert.equal(await (await panel.app.request(`/${name}`)).text(), readFileSync(join(ROOT, name), 'utf8').replace('\uFEFF', ''))
  const { path, remove } = await emptyFolder()
  try {
    const app = ['package.json', 'agent/messen.jar', 'dist/index.html', 'node_modules/hono/index.js', 'server/index.ts', 'shared/types.ts']
    for (const name of [...app, ...SETUP.map((entry) => `setup/${entry}`)]) {
      await mkdir(dirname(join(path, name)), { recursive: true })
      await writeFile(join(path, name), name)
    }
    const { stream, size } = await createParcel({ config: readConfig({ DATA_DIR: join(path, 'daten') }), root: path }).open()
    assert.ok(size > 0)
    const found: string[] = []
    for await (const entry of tarEntries(stream.pipe(createGunzip()) as Readable)) if (!entry.folder) found.push(entry.name)
    assert.deepEqual(
      found.sort(),
      [...app.map((name) => `app/${name}`), ...SETUP.filter((name) => !name.endsWith('.fertig')), 'Dockerfile'].sort(),
    )
  } finally {
    await remove()
  }
})

test('das fertige Image für Nodes läuft wie das gebaute', () => {
  const last = (name: string) =>
    readFileSync(join(ROOT, name), 'utf8')
      .split(/^FROM /m)
      .at(-1)!
  const lines = (name: string) =>
    last(name)
      .split('\n')
      .filter((line) => /^(?:node:|ENV|EXPOSE|STOPSIGNAL|HEALTHCHECK|CMD|WORKDIR| {2}(?:HOST|PORT|DATA_DIR))/.test(line))
  assert.deepEqual(lines('docker/Dockerfile.fertig'), lines('Dockerfile'))
  const version = (name: string) => /^ARG NODE_VERSION=(\d+)/m.exec(readFileSync(join(ROOT, name), 'utf8'))?.[1]
  assert.equal(version('docker/Dockerfile.fertig'), version('Dockerfile'))
})
