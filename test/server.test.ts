import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { packet, readVarInt, textPart, writeVarInt } from '../server/door.ts'
import { innerPath } from '../server/runtime.ts'
import { m } from '../shared/speech.ts'
import type { GameEvent, Host, PlayerProfile, PlayersState, Server, ServerDetail } from '../shared/types.ts'
import { german, openBench, sleep, until, type Bench } from './werkzeug.ts'

let bench: Bench
before(async () => (bench = await openBench()))
after(() => bench.close())

const power = (id: string, action: string) => bench.emi.post(`servers/${id}/power`, { action })
const say = (id: string, text: string) => bench.emi.post(`servers/${id}/command`, { text })
const detail = (id: string) => bench.emi.get<ServerDetail>(`servers/${id}`)
const settings = async (id: string, change: Partial<ServerDetail['settings']>) =>
  bench.emi.call<{ restart: boolean }>('PUT', `servers/${id}`, { ...(await detail(id)).settings, ...change })
const started = async (id: string) => {
  await power(id, 'start')
  return bench.reach(id, 'running')
}
const stopped = async (id: string) => {
  await power(id, 'stop')
  return bench.reach(id, 'stopped')
}

const LAUNCH = {
  paper: /-jar server\.jar nogui$/,
  purpur: /-jar server\.jar nogui$/,
  vanilla: /-jar server\.jar nogui$/,
  fabric: /-jar server\.jar nogui$/,
  quilt: /-jar quilt-server-launch\.jar nogui$/,
  forge: /@libraries\/net\/minecraftforge\/forge\/26\.4\.1-66\.0\.1\/unix_args\.txt nogui$/,
  neoforge: /@libraries\/net\/neoforged\/neoforge\/26\.4\.1\.7\/unix_args\.txt nogui$/,
} as const

for (const [software, launch] of Object.entries(LAUNCH) as [keyof typeof LAUNCH, RegExp][])
  test(`${software} wird eingerichtet, startet und stoppt`, async () => {
    const id = await bench.make({ name: `Mit ${software}`, software })
    const { installed, version } = await detail(id)
    assert.equal(version, '26.4.1')
    assert.equal(installed.java, 25)
    assert.match(installed.command, launch)
    const running = await started(id)
    assert.equal(running.problem, null)
    await stopped(id)
    assert.equal(bench.docker.of(id)?.state, 'exited')
  })

test('Velocity startet ohne Welt und ohne EULA', async () => {
  const id = await bench.make({ name: 'Netzwerk', software: 'velocity', version: '3.5.1', eula: false })
  assert.ok(!existsSync(join(bench.folderOf(id), 'eula.txt')))
  assert.match(await readFile(join(bench.folderOf(id), 'velocity.toml'), 'utf8'), /^bind = "0\.0\.0\.0:25565"$/m)
  await started(id)
  await stopped(id)
})

test('jeder Server läuft in einem eigenen, abgeriegelten Container', async () => {
  const id = await bench.make({ name: 'Enge', memory: 3072 })
  await started(id)
  const { port } = await detail(id)
  const { name, spec } = bench.docker.of(id)!
  assert.equal(name, `headland-${id}`)
  assert.equal(spec.Image, 'eclipse-temurin:25-jre')
  assert.equal(spec.User, `${bench.config.uid}:${bench.config.gid}`)
  assert.equal(spec.HostConfig.Memory, 3072 * 1024 * 1024)
  assert.deepEqual(spec.HostConfig.CapDrop, ['ALL'])
  assert.equal(spec.HostConfig.ReadonlyRootfs, true)
  assert.deepEqual(spec.HostConfig.PortBindings, { '25565/tcp': [{ HostPort: String(port) }] })
  assert.deepEqual(
    spec.HostConfig.Binds!.map((bind) => bind.split(':')[1]),
    ['/server', '/headland'],
  )
  const heap = Number(/-Xmx(\d+)M/.exec(spec.Cmd!.join(' '))![1])
  assert.ok(heap < 3072 && heap > 2000)
  assert.match(await readFile(join(bench.folderOf(id), 'server.properties'), 'utf8'), /^server-port=25565$/m)
  await stopped(id)
})

test('ohne EULA, mit belegtem Port oder unbekannter Version entsteht kein Server', async () => {
  const [first] = await bench.emi.get<Server[]>('servers')
  await assert.rejects(bench.make({ eula: false }), /EULA/)
  await assert.rejects(bench.make({ port: first!.port }), /Den Port benutzt schon ein anderer Server/)
  const id = await bench.make({ name: 'Zukunft', version: '99.9' })
  const { state, problem } = await detail(id)
  assert.equal(state, 'broken')
  assert.match(german(problem!.text), /99\.9/)
  await assert.rejects(power(id, 'start'), /noch nicht eingerichtet/)
})

test('die Konsole schickt Befehle, Spieler erscheinen und gehen', async () => {
  const id = await bench.make({ name: 'Spieler' })
  await started(id)
  await say(id, 'testjoin Emi')
  await say(id, '/testjoin Mia')
  await until(async () => (await detail(id)).online.length === 2, 'Emi und Mia')
  await say(id, 'testline <Mia> Hallo zusammen')
  await say(id, 'testline Mia was slain by Zombie')
  await say(id, 'testleave Mia')
  await until(async () => (await detail(id)).online.length === 1, 'Mias Abschied')
  const { players } = await bench.emi.get<PlayersState>(`servers/${id}/players`)
  assert.deepEqual(
    players.map(({ name, online }) => [name, online]),
    [
      ['Emi', true],
      ['Mia', false],
    ],
  )
  const events = await until(async () => {
    const list = await bench.emi.get<GameEvent[]>(`servers/${id}/events`)
    return list.length >= 6 && list
  }, 'alle Ereignisse')
  assert.deepEqual(
    events.map(({ kind, player }) => `${kind} ${player ?? ''}`.trim()),
    ['leave Mia', 'death Mia', 'chat Mia', 'join Mia', 'join Emi', 'start'],
  )
  assert.deepEqual((await bench.emi.get<GameEvent[]>(`servers/${id}/events?kind=chat`))[0]!.text, m`${'Hallo zusammen'}`)
  await stopped(id)
  assert.deepEqual((await detail(id)).online, [])
  await assert.rejects(say(id, 'list'), /läuft gerade nicht/)
})

test('nach einem Absturz steht da, warum, und der Server startet von selbst neu', async () => {
  const id = await bench.make({ name: 'Absturz' })
  await settings(id, { crash: 'once' })
  await started(id)
  const old = bench.docker.of(id)!.id
  await say(id, 'testcrash')
  const { problem } = await bench.reach(id, 'crashed')
  assert.equal(problem!.title, 'Der Arbeitsspeicher hat nicht gereicht')
  assert.deepEqual(problem!.fix, { kind: 'memory', memory: 3072, label: m`Auf ${{ bytes: 3 * 1024 ** 3 }} erhöhen` })
  await until(() => bench.docker.of(id)?.state === 'running' && bench.docker.of(id)!.id !== old, 'der neue Container', 8000)
  await bench.reach(id, 'running')
  await say(id, 'testcrash')
  await bench.reach(id, 'crashed')
  await sleep(300)
  assert.equal((await detail(id)).state, 'crashed')
})

test('ein kaputter Mod wird benannt', async () => {
  const id = await bench.make({ name: 'Mods', software: 'fabric' })
  await bench.panel.files.save(id, 'mods/kaputt.jar', new Blob(['kaputt']).stream())
  await power(id, 'start')
  const { problem } = await bench.reach(id, 'crashed')
  assert.deepEqual(problem!.fix, { kind: 'install', query: 'fabric-api', label: m`${'fabric-api'} suchen` })
})

test('ist der Port draußen belegt, schlägt Headland einen freien vor', async () => {
  const [one, two] = [await bench.make({ name: 'Eins' }), await bench.make({ name: 'Zwei' })]
  await started(one)
  const { port } = await detail(one)
  bench.panel.servers.need(two).stored.settings.port = port
  await assert.rejects(power(two, 'start'), new RegExp(`Port ${port} ist schon belegt`))
  const { problem } = await detail(two)
  assert.equal(problem!.fix!.kind, 'port')
  await stopped(one)
})

test('ein Neustart von Headland stört keinen laufenden Server', async () => {
  const id = await bench.make({ name: 'Dauerlauf' })
  await started(id)
  await say(id, 'testjoin Emi')
  await until(async () => (await detail(id)).online.length === 1, 'Emi')
  const { id: container, startedAt } = bench.docker.of(id)!
  await bench.restart()
  const after = await bench.reach(id, 'running')
  assert.deepEqual(after.online, ['Emi'])
  assert.equal(after.startedAt, Date.parse(startedAt))
  assert.equal(bench.docker.of(id)!.id, container)
  await say(id, 'testleave Emi')
  await until(async () => (await detail(id)).online.length === 0, 'Emis Abschied')
  await stopped(id)
})

test('nach einem Neustart von Headland stimmt die Spielerliste, auch wenn das Log den Beitritt nicht mehr zeigt', async () => {
  const id = await bench.make({ name: 'Anwesenheit' })
  await started(id)
  await say(id, 'testjoin Emi')
  await until(async () => (await detail(id)).online.length === 1, 'Emi')
  const container = bench.docker.of(id)!
  container.online.add('Lea')
  container.online.delete('Emi')
  container.log = container.log.filter((line) => !/Emi/.test(line))
  await bench.restart()
  await until(async () => (await detail(id)).online.join() === 'Lea', 'die Liste vom Server')
  const { players } = await bench.emi.get<PlayersState>(`servers/${id}/players`)
  assert.ok(players.every(({ uuid }) => !uuid.startsWith('offline:')))
  assert.ok(
    !bench.panel.servers
      .need(id)
      .console.text()
      .some((line) => /players online/.test(line)),
  )
  await stopped(id)
})

test('die IP-Adresse kommt auch an, wenn Paper sie erst nach dem Beitritt schreibt', async () => {
  const id = await bench.make({ name: 'Adresse' })
  await started(id)
  await say(id, 'testjoin Emi')
  const { uuid } = await until(async () => (await bench.emi.get<PlayersState>(`servers/${id}/players`)).players[0], 'Emi')
  await until(async () => (await bench.emi.get<PlayerProfile>(`servers/${id}/players/${uuid}`)).ip === '203.0.113.7', 'die Adresse')
  await stopped(id)
})

test('abgebrochene Einrichtungen lassen keine Container liegen', async () => {
  const id = await bench.make({ name: 'Rest' })
  await bench.panel.docker.create(`headland-${id}-einrichten-1`, {
    Image: 'eclipse-temurin:25-jre',
    Cmd: [],
    Labels: { 'gg.headland.server.setup': id },
    HostConfig: {},
  })
  assert.ok(bench.docker.of(`${id}-einrichten-1`))
  await bench.restart()
  assert.equal(bench.docker.of(`${id}-einrichten-1`), undefined)
})

test('ein Neustart stoppt erst und startet dann', async () => {
  const id = await bench.make({ name: 'Runde' })
  await started(id)
  const first = bench.docker.of(id)!.id
  await power(id, 'restart')
  await until(() => bench.docker.of(id)?.state === 'running' && bench.docker.of(id)!.id !== first, 'der zweite Container')
  await bench.reach(id, 'running')
  await power(id, 'kill')
  await bench.reach(id, 'stopped')
})

test('geänderte Einstellungen sagen, ob ein Neustart nötig ist', async () => {
  const id = await bench.make({ name: 'Einstellung' })
  assert.deepEqual(await settings(id, { memory: 4096 }), { restart: false })
  await started(id)
  assert.deepEqual(await settings(id, { group: 'Freunde' }), { restart: false })
  assert.deepEqual(await settings(id, { memory: 3072 }), { restart: true })
  await assert.rejects(settings(id, { flags: '-Xmx9G' }), /Arbeitsspeicher und Startdatei setzt Headland selbst/)
  await assert.rejects(settings(id, { extraPorts: [{ port: 80, protocol: 'tcp', note: '' }] }), /Port ab 1024/)
  await stopped(id)
})

const knock = (port: number, next: 1 | 2, ...more: Buffer[]) =>
  new Promise<string>((done, fail) => {
    const socket = connect(port, '127.0.0.1')
    let data: Buffer = Buffer.alloc(0)
    socket.on('error', fail)
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk as Buffer])
      const size = readVarInt(data, 0)
      if (!size || data.length < size[0] + size[1]) return
      const [, start] = readVarInt(data, size[1])!
      const [length, from] = readVarInt(data, start)!
      done(data.toString('utf8', from, from + length))
      socket.end()
    })
    const outside = Buffer.alloc(2)
    outside.writeUInt16BE(port)
    socket.write(Buffer.concat([packet(0, writeVarInt(776), textPart('mc.example.com'), outside, writeVarInt(next)), ...more]))
  })

test('ein schlafender Server zeigt sich in der Liste und wacht beim Beitritt auf', async () => {
  const id = await bench.make({ name: 'Schläfer', whitelist: true })
  await writeFile(join(bench.folderOf(id), 'whitelist.json'), JSON.stringify([{ uuid: '1', name: 'Emi' }]))
  const { port } = await detail(id)
  await started(id)
  await bench.panel.servers.stop(id, 'sleep')
  await bench.reach(id, 'sleeping')
  const status = JSON.parse(await knock(port, 1, packet(0))) as { players: object; description: { text: string } }
  assert.deepEqual(status.players, { max: 20, online: 0 })
  assert.match(status.description.text, /Schläfer schläft/)
  assert.match(await knock(port, 2, packet(0, textPart('Lea'), Buffer.alloc(16))), /nicht auf der Whitelist/)
  assert.equal((await detail(id)).state, 'sleeping')
  assert.match(await knock(port, 2, packet(0, textPart('emi'), Buffer.alloc(16))), /wacht gerade auf/)
  await bench.reach(id, 'running')
  await stopped(id)
})

test('eine Kopie übernimmt alles bis auf Port und Welt', async () => {
  const id = await bench.make({ name: 'Vorlage' })
  await settings(id, { memory: 5120, buttons: [{ label: 'Heilen', command: 'heal {player}' }] })
  await writeFile(join(bench.folderOf(id), 'notiz.txt'), 'hallo')
  const { id: copy } = await bench.emi.post<{ id: string }>(`servers/${id}/clone`, { name: 'Kopie', worlds: false })
  const made = await bench.reach(copy, 'stopped')
  assert.equal(made.settings.memory, 5120)
  assert.equal(made.settings.buttons[0]!.label, 'Heilen')
  assert.notEqual(made.port, (await detail(id)).port)
  assert.equal(await readFile(join(bench.folderOf(copy), 'notiz.txt'), 'utf8'), 'hallo')
  await started(copy)
  await stopped(copy)
})

test('gelöscht heißt weg: Ordner, Container und Eintrag', async () => {
  const id = await bench.make({ name: 'Weg' })
  await started(id)
  await bench.emi.call('DELETE', `servers/${id}`)
  assert.equal(bench.docker.of(id), undefined)
  assert.ok(!existsSync(bench.folderOf(id)))
  await assert.rejects(detail(id), /gibt es nicht mehr/)
})

test('fehlt Java, wird es beim Einrichten oder Start geladen', async () => {
  const empty = await openBench({}, [])
  try {
    const id = await empty.make()
    await empty.emi.post(`servers/${id}/power`, { action: 'start' })
    await empty.reach(id, 'running')
    assert.deepEqual(empty.docker.pulled, ['eclipse-temurin:25-jre'])
  } finally {
    await empty.close()
  }
})

test('ohne Docker sagt die Übersicht, was los ist', async () => {
  const lonely = await openBench()
  try {
    await lonely.docker.close()
    const host = await lonely.emi.get<Host>('host')
    assert.equal(host.docker, null)
    assert.match(german(host.problem!), /Docker/)
  } finally {
    await lonely.close()
  }
})

test('Ordner von Docker Desktop unter Windows werden zu Pfaden, die Docker versteht', () => {
  assert.equal(innerPath('C:\\Users\\Emi\\headland\\data'), '/run/desktop/mnt/host/c/Users/Emi/headland/data')
  assert.equal(innerPath('/run/desktop/mnt/host/c/headland/data'), '/run/desktop/mnt/host/c/headland/data')
  assert.equal(innerPath('/opt/headland/data'), '/opt/headland/data')
})
