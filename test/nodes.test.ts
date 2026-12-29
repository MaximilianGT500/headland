import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { WebSocket } from 'ws'
import { BOT_TOKEN } from '../server/demo/discord.ts'
import { zipOf } from '../server/demo/services.ts'
import type { Contests } from '../shared/contests.ts'
import type { DiscordInfo } from '../shared/discord.ts'
import { type Meeting, NO_PAGE, type PublicView } from '../shared/meeting.ts'
import type {
  AuditEntry,
  Backup,
  ConfigFile,
  ConsoleLine,
  GameEvent,
  Host,
  Job,
  Network,
  NodeInfo,
  Overview,
  Server,
  ServerDetail,
  Task,
  World,
} from '../shared/types.ts'
import { newPhone, refusalOf } from './testserver/post.ts'
import { german, openBench, PASSWORD, until, type Bench } from './werkzeug.ts'

let main: Bench
let node: Bench
let wire: Awaited<ReturnType<Bench['listen']>>
let door: Awaited<ReturnType<Bench['listen']>>
let id = ''
let far = ''

const nodes = () => main.emi.get<NodeInfo[]>('nodes')
const servers = () => main.emi.get<Server[]>('servers')
const reach = (server: string, ...states: string[]) => main.reach(server, ...(states as ServerDetail['state'][]))
const farServer = async (wish: object = {}) => {
  const { id: made } = await main.emi.post<{ id: string }>('servers', {
    node: id,
    name: 'Fern',
    software: 'paper',
    version: '26.4.1',
    memory: 1024,
    port: (await main.emi.get<Host & { port: number }>(`host?node=${id}`)).port,
    eula: true,
    start: false,
    whitelist: false,
    ...wish,
  })
  await reach(made, 'stopped')
  return made
}
const done = (job: { job: Job }) =>
  until(
    () => {
      const found = [...main.panel.jobs.list(), ...main.panel.nodes.jobs()].find((entry) => entry.id === job.job.id)
      return found && found.state !== 'running' && found
    },
    german(job.job.title),
    10_000,
  )

before(async () => {
  main = await openBench()
  const made = await main.emi.post<{ id: string; secret: string }>('nodes', {
    name: 'Keller',
    address: '127.0.0.1',
    port: 1,
    players: 'keller.example.com',
  })
  id = made.id
  node = await openBench({ NODE_KEY: made.secret, PORT_RANGE: '26565-26664' })
  wire = await node.listen()
  await main.emi.call('PUT', `nodes/${id}`, { name: 'Keller', address: '127.0.0.1', port: wire.port, players: 'keller.example.com' })
  await until(async () => (await nodes())[0]?.up, 'die Verbindung')
  door = await main.listen()
  far = await farServer()
})
after(async () => {
  await door.close()
  await wire.close()
  await node.close()
  await main.close()
})

test('ein Node meldet sich mit Version und Ausstattung', async () => {
  const [found] = await nodes()
  assert.equal(found!.name, 'Keller')
  assert.equal(found!.problem, null)
  assert.equal(found!.version, main.config.version)
  assert.ok(found!.host!.memory > 0)
  assert.equal(found!.servers, 1)
})

test('Server auf dem Node stehen neben den eigenen', async () => {
  const own = await main.make({ name: 'Nah' })
  const list = await servers()
  assert.deepEqual(
    list.map(({ name, node: at }) => [name, at?.name ?? null]),
    [
      ['Nah', null],
      ['Fern', 'Keller'],
    ],
  )
  assert.equal(list[1]!.address, 'keller.example.com')
  assert.ok(existsSync(node.folderOf(far)))
  assert.ok(!existsSync(main.folderOf(far)))
  assert.equal(list[1]!.port, 26565)
  await main.emi.call('DELETE', `servers/${own}`)
})

test('Starten, Befehle und Dateien laufen über den Hauptrechner', async () => {
  await main.emi.post(`servers/${far}/power`, { action: 'start' })
  await reach(far, 'running')
  await main.emi.post(`servers/${far}/command`, { text: 'testjoin Emi' })
  await until(async () => (await servers()).some(({ online }) => online.includes('Emi')), 'Emi')
  const overview = await main.emi.get<Overview>('overview')
  assert.equal(overview.hosts.length, 2)
  assert.equal(overview.events[0]!.serverName, 'Fern')
  assert.equal(overview.days.at(-1)!.players, 1)
  await main.emi.call('PUT', `servers/${far}/files/text`, { path: 'notiz.txt', text: 'Hallo', changedAt: null })
  assert.equal(await readFile(join(node.folderOf(far), 'notiz.txt'), 'utf8'), 'Hallo')
  const raw = await main.emi.raw('GET', `servers/${far}/files/download?path=notiz.txt`)
  assert.match(raw.headers.get('content-disposition')!, /notiz\.txt/)
  assert.equal(await raw.text(), 'Hallo')
  await main.emi.upload('PUT', `servers/${far}/files/upload?path=plugins/a.txt`, 'eins')
  assert.equal(await readFile(join(node.folderOf(far), 'plugins/a.txt'), 'utf8'), 'eins')
  assert.deepEqual(await main.emi.post('say', { text: 'Hallo zusammen', servers: [] }), { count: 1 })
})

test('Fehler vom Node kommen verständlich an', async () => {
  await assert.rejects(main.emi.post(`servers/${far}/power`, { action: 'start' }), (error: Error & { status: number }) => {
    assert.equal(error.status, 409)
    assert.match(error.message, /läuft schon/)
    return true
  })
  await assert.rejects(main.emi.post(`servers/${far}/files/folder`, { path: '', name: '' }), { status: 400 })
})

test('einzelne Rechte, Sperren und Wartung gelten auch auf dem Node', async () => {
  const server = await farServer({ name: 'Geteilt', port: 30500 })
  await main.emi.post('users', {
    name: 'Gehilfin',
    password: PASSWORD,
    admin: false,
    servers: [{ id: server, level: 'view', areas: ['files'] }],
  })
  const lea = main.visitor()
  await lea.post('session', { name: 'Gehilfin', password: PASSWORD })
  await lea.get(`servers/${server}/files`)
  await assert.rejects(lea.get(`servers/${server}/backups`), { status: 403 })
  await assert.rejects(lea.call('PUT', `servers/${server}/lock`, { on: true }), { status: 403 })
  await main.emi.call('PUT', `servers/${server}/lock`, { on: true })
  assert.equal((await main.emi.get<ServerDetail>(`servers/${server}`)).held, 'locked')
  await assert.rejects(lea.get(`servers/${server}/files`), { status: 403 })
  await assert.rejects(main.emi.post(`servers/${server}/power`, { action: 'start' }), { status: 409 })
  await main.emi.call('PUT', `servers/${server}/lock`, { on: false })
  await lea.get(`servers/${server}/files`)
  const [known] = await nodes()
  const { name, address, port, players } = known!
  await main.emi.call('PUT', `nodes/${id}`, { name, address, port, players, place: 'Keller', open: false, paused: true, cap: 0 })
  assert.equal((await nodes())[0]!.up, true)
  assert.equal((await lea.get<Server[]>('servers')).find((entry) => entry.id === server)!.held, 'paused')
  await assert.rejects(lea.get(`servers/${server}/files`), { status: 403 })
  await main.emi.call('PUT', `nodes/${id}`, { name, address, port, players })
  await lea.get(`servers/${server}/files`)
  await main.emi.call('DELETE', `servers/${server}`)
})

test('mit Kontingent entsteht der Server auf dem Node, wenn nur dort Platz ist', async () => {
  const setting = { name: '', place: '', open: false, paused: false, cap: 0 }
  await main.emi.call('PUT', 'main', setting)
  await main.emi.post('users', { name: 'Mia-Baut', password: PASSWORD, admin: false, quota: { servers: 1, memory: 2048 }, servers: [] })
  const mia = main.visitor()
  await mia.post('session', { name: 'Mia-Baut', password: PASSWORD })
  const wish = {
    name: 'Neubau',
    software: 'paper',
    version: '26.4.1',
    memory: 1024,
    port: 2000,
    eula: true,
    start: false,
    whitelist: false,
  }
  const { id: made } = await mia.post<{ id: string }>('servers', wish)
  await reach(made, 'stopped')
  const server = await mia.get<ServerDetail>(`servers/${made}`)
  assert.deepEqual([server.node?.id, server.owner, server.level], [id, true, 'manage'])
  await assert.rejects(mia.call('PUT', `servers/${made}`, { ...server.settings, memory: 4096 }), { status: 409 })
  await mia.call('PUT', `servers/${made}`, { ...server.settings, memory: 2048 })
  await mia.call('DELETE', `servers/${made}`)
  assert.deepEqual(await mia.get('servers'), [])
  await main.emi.call('PUT', 'main', { ...setting, open: true })
})

test('das Protokoll sammelt, was auf dem Node passiert ist', async () => {
  const entries = await main.emi.get<AuditEntry[]>(`servers/${far}/audit`)
  assert.ok(
    entries.some(({ action, user, serverName }) => german(action) === 'Datei gespeichert' && user === 'Emi' && serverName === 'Fern'),
  )
  assert.equal(node.panel.db.all('SELECT * FROM audit').length, 0)
})

test('Rechte gelten auch für Server auf Nodes', async () => {
  await main.emi.post('users', { name: 'Mia', password: PASSWORD, admin: false, servers: [{ id: far, level: 'view' }] })
  await main.emi.post('users', { name: 'Lea', password: PASSWORD, admin: false, servers: [] })
  const mia = main.visitor()
  await mia.post('session', { name: 'Mia', password: PASSWORD })
  const lea = main.visitor()
  await lea.post('session', { name: 'Lea', password: PASSWORD })
  assert.equal((await mia.get<ServerDetail>(`servers/${far}`)).level, 'view')
  assert.equal((await mia.get<Server[]>('servers')).length, 1)
  assert.equal((await lea.get<Server[]>('servers')).length, 0)
  await assert.rejects(mia.post(`servers/${far}/power`, { action: 'stop' }), { status: 403 })
  await assert.rejects(lea.get(`servers/${far}`), { status: 404 })
  await assert.rejects(mia.get('nodes'), { status: 403 })
})

test('die Konsole eines Nodes läuft live durch', async () => {
  const socket = new WebSocket(`ws://${door.address}/api/live`, { headers: { cookie: main.emi.cookie() } })
  const lines: string[] = []
  let first = false
  socket.on('message', (data) => {
    const frame = JSON.parse(String(data)) as { ch: string; d?: ConsoleLine[]; first?: ConsoleLine[] }
    if (frame.ch !== `console:${far}`) return
    first ||= frame.first !== undefined
    for (const { text } of frame.first ?? frame.d ?? []) lines.push(text)
  })
  await new Promise((open) => socket.on('open', open))
  socket.send(JSON.stringify({ sub: `console:${far}` }))
  await until(() => first, 'der Verlauf')
  await main.emi.post(`servers/${far}/command`, { text: 'testline Gruß aus dem Keller' })
  await until(() => lines.some((line) => line.includes('Gruß aus dem Keller')), 'die Zeile')
  socket.close()
})

test('Benachrichtigungen verschickt der Node selbst', async () => {
  await main.emi.post('settings/hooks', {
    name: 'Haus',
    kind: 'json',
    target: 'https://melder.example.com/haus',
    events: ['join'],
    servers: [],
  })
  await until(() => node.panel.notify.list().length === 1, 'die Benachrichtigung')
  await main.emi.post(`servers/${far}/command`, { text: 'testjoin Lea' })
  await until(() => [...node.services.received, ...main.services.received].some(({ body }) => body.player === 'Lea'), 'die Nachricht')
})

test('die öffentliche Seite und die Meldungen aufs Handy gibt es auch für Server auf einem Node', async () => {
  const { settings } = await main.emi.get<ServerDetail>(`servers/${far}`)
  await main.emi.call('PUT', `servers/${far}`, {
    ...settings,
    listed: 'names',
    page: { ...NO_PAGE, on: true, slug: 'fern', requests: true },
  })
  const guest = main.visitor()
  const view = await until(() => guest.get<PublicView>('public/fern').catch(() => null), 'die Seite')
  assert.deepEqual([view.name, view.address, view.players?.map(({ name }) => name)], ['Fern', 'keller.example.com:26565', ['Emi', 'Lea']])
  const phone = newPhone('https://updates.push.services.mozilla.com/wpush/v2/abcdefghijklmnopqrstuvwx')
  const { key } = await main.emi.get<{ key: string }>('account/push')
  const got: { title: string; text: string }[] = []
  main.services.post = node.services.post = (url, body, headers) => {
    const refused = refusalOf(url, headers, key)
    if (refused === null) got.push(JSON.parse(phone.open(body)) as (typeof got)[number])
    return new Response('', { status: refused ?? 201 })
  }
  await main.emi.post('account/push', { endpoint: phone.endpoint, keys: phone.keys, agent: '', events: ['request'], servers: [] })
  await guest.post('public/fern/requests', { name: 'Mia', text: 'Hallo' })
  await until(() => got.length === 1, 'die Meldung')
  assert.deepEqual([got[0]!.title, got[0]!.text], ['Fern: Mia möchte mitspielen', 'Hallo'])
  const { requests } = await main.emi.get<Meeting>(`servers/${far}/meeting`)
  await main.emi.post(`servers/${far}/meeting/requests/${requests[0]!.id}`, { yes: false })
  await main.emi.post(`servers/${far}/meeting/dates`, {
    title: 'Bauabend',
    text: '',
    at: Date.now() + 86_400_000,
    minutes: 60,
    weekly: false,
    remind: true,
    wake: false,
  })
})

test('Wettbewerb, Einstellungen und Modpack gehen auch auf einem Node', async () => {
  const area = `servers/${far}`
  await main.emi.post(`${area}/contests`, { title: 'Wettlauf', minutes: 5, game: { kind: 'jump', what: '', prizes: [], everyone: '' } })
  assert.equal((await main.emi.get<Contests>(`${area}/contests`)).running?.title, 'Wettlauf')
  assert.equal((await main.visitor().get<PublicView>('public/fern')).contest?.kind, 'jump')
  await main.emi.post(`${area}/contests/stop`, { on: true })
  assert.equal((await main.emi.get<Contests>(`${area}/contests`)).past.length, 1)

  const mods = await farServer({ name: 'Mods', software: 'fabric' })
  const folder = node.folderOf(mods)
  await mkdir(join(folder, 'mods'), { recursive: true })
  await mkdir(join(folder, 'config'), { recursive: true })
  await writeFile(
    join(folder, 'mods/kran.jar'),
    await zipOf([{ name: 'fabric.mod.json', from: Buffer.from('{"schemaVersion":1,"id":"kran","version":"1"}') }]),
  )
  await writeFile(join(folder, 'config/kran.toml'), 'an = true\n')
  const configs = await main.emi.get<ConfigFile[]>(`servers/${mods}/content/configs?path=mods/kran.jar`)
  assert.deepEqual(
    configs.map(({ path }) => path),
    ['config/kran.toml'],
  )
  const { settings } = await main.emi.get<ServerDetail>(`servers/${mods}`)
  await main.emi.call('PUT', `servers/${mods}`, { ...settings, page: { ...NO_PAGE, on: true, slug: 'mods', pack: true } })
  const pack = await until(async () => {
    const answer = await main.visitor().raw('GET', 'public/mods/modpack.mrpack')
    return answer.status === 200 && answer
  }, 'das Modpack')
  assert.equal((await pack.arrayBuffer()).byteLength, Number(pack.headers.get('content-length')))
  await main.emi.call('DELETE', `servers/${mods}`)
})

test('Discord erreicht auch Server auf einem Node', async () => {
  const { discord } = globalThis.fetch === main.services.fetch ? main.services : node.services
  Object.assign(main.panel.discord!.pace, { haste: 40 })
  const guild = discord.guild('Freunde', { roles: ['Helfer'] })
  const channel = discord.channel(guild, 'minecraft')
  const emily = discord.person(guild, 'Emily', ['Helfer'])
  await main.emi.call('PUT', 'discord', { token: BOT_TOKEN })
  await until(async () => (await main.emi.get<DiscordInfo>('discord')).guilds.length > 0, 'die Verbindung')
  await main.emi.call('PUT', `discord/links/${far}`, {
    guild: guild.id,
    channel,
    chat: true,
    events: ['request'],
    board: '',
    crew: [discord.role(guild, 'Helfer')],
    chiefs: [],
  })
  node.panel.servers.send(far, 'testchat Emi Hallo aus dem Keller')
  const said = await until(() => discord.in(channel).find(({ body }) => body.content === 'Hallo aus dem Keller'), 'die Zeile auf Discord')
  assert.equal(said.body.username, 'Emi')
  discord.say(guild, channel, emily, 'Hallo zurück')
  await until(
    async () =>
      (await main.emi.get<GameEvent[]>(`servers/${far}/events`)).some(
        ({ player, text }) => player === '[Discord] Emily' && german(text) === 'Hallo zurück',
      ),
    'die Zeile im Spiel',
  )
  await main.visitor().post('public/fern/requests', { name: 'Lotte', text: '' })
  const card = await until(() => discord.in(channel).find(({ body }) => JSON.stringify(body).includes('Lotte')), 'die Anfrage')
  await discord.click(guild, emily, card, 'Annehmen')
  const { requests } = await main.emi.get<Meeting>(`servers/${far}/meeting`)
  assert.deepEqual([requests[0]!.name, requests[0]!.state, requests[0]!.by], ['Lotte', 'yes', 'Emily (Discord)'])
  await main.emi.call('DELETE', `servers/${far}/meeting/requests/${requests[0]!.id}`)
  await main.emi.call('DELETE', 'discord')
})

test('ohne Verbindung bleibt der Server sichtbar und kommt von selbst zurück', async () => {
  await wire.close()
  const gone = await until(async () => (await servers()).find(({ id: known, state }) => known === far && state === 'away'), 'der Abschied')
  assert.equal(gone.name, 'Fern')
  await assert.rejects(main.emi.get(`servers/${far}`), { status: 503 })
  assert.equal((await nodes())[0]!.up, false)
  wire = await node.listen(wire.port)
  await until(async () => (await nodes())[0]!.up, 'die Rückkehr', 10_000)
  assert.equal((await main.emi.get<ServerDetail>(`servers/${far}`)).state, 'running')
})

test('ein falscher Schlüssel wird erkannt', async () => {
  const { id: other } = await main.emi.post<{ id: string }>('nodes', { name: 'Fremd', address: '127.0.0.1', port: wire.port, players: '' })
  const problem = await until(async () => (await nodes()).find(({ id: known }) => known === other)?.problem, 'der Fehler')
  assert.equal(german(problem), 'Der Schlüssel passt nicht')
  await main.emi.call('DELETE', `nodes/${other}`)
})

test('ein Proxy leitet auch auf Server eines Nodes weiter', async () => {
  await main.emi.post(`servers/${far}/power`, { action: 'stop' })
  await reach(far, 'stopped')
  const proxy = await main.make({ name: 'Eingang', software: 'velocity', version: '3.5.1' })
  const near = await main.make({ name: 'Lobby' })
  const { free } = await main.emi.get<Network>(`servers/${proxy}/network`)
  assert.deepEqual(
    free.map(({ name, node: at }) => [name, at]),
    [
      ['Lobby', null],
      ['Fern', 'Keller'],
    ],
  )
  await main.emi.call('PUT', `servers/${proxy}/network`, { servers: [near, far], first: near })
  const config = await readFile(join(main.folderOf(proxy), 'velocity.toml'), 'utf8')
  assert.match(config, new RegExp(`^lobby = "headland-${near}:25565"$`, 'm'))
  assert.match(config, /^fern = "127\.0\.0\.1:26565"$/m)
  const { secret } = await main.emi.get<{ secret: string }>(`servers/${proxy}/network/secret`)
  assert.ok((await readFile(join(node.folderOf(far), 'config', 'paper-global.yml'), 'utf8')).includes(secret))
  assert.match(await readFile(join(node.folderOf(far), 'server.properties'), 'utf8'), /^online-mode=false$/m)
  const { servers: members } = await main.emi.get<Network>(`servers/${proxy}/network`)
  assert.deepEqual(
    members.map(({ alias, first, node: at }) => [alias, first, at]),
    [
      ['lobby', true, null],
      ['fern', false, 'Keller'],
    ],
  )
  await assert.rejects(
    main.emi
      .post<{ job: Job }>(`servers/${far}/move`, { node: null })
      .then(done)
      .then(({ error }) => Promise.reject(new Error(german(error!)))),
    /gibt den Server gerade nicht heraus/,
  )
  await main.emi.post(`servers/${far}/power`, { action: 'start' })
  await reach(far, 'running')
  assert.ok(JSON.stringify(node.docker.of(far)!.spec.HostConfig).includes('26565'))
  await main.emi.post(`servers/${far}/power`, { action: 'stop' })
  await reach(far, 'stopped')
  await main.emi.call('PUT', `servers/${proxy}/network`, { servers: [near], first: near })
  assert.match(await readFile(join(node.folderOf(far), 'server.properties'), 'utf8'), /^online-mode=true$/m)
  await main.emi.call('PUT', `servers/${proxy}/network`, { servers: [], first: null })
  await main.emi.call('DELETE', `servers/${proxy}`)
  await main.emi.call('DELETE', `servers/${near}`)
  await main.emi.post(`servers/${far}/power`, { action: 'start' })
  await reach(far, 'running')
})

test('ein Server zieht samt Welt, Backups und Aufgaben um und wieder zurück', async () => {
  await mkdir(join(node.folderOf(far), 'world', 'region'), { recursive: true })
  await writeFile(join(node.folderOf(far), 'world', 'level.dat'), Buffer.alloc(70_000, 7))
  await writeFile(join(node.folderOf(far), 'world', `${'sehr-lang-'.repeat(14)}.dat`), 'lang')
  await done(await main.emi.post<{ job: Job }>(`servers/${far}/backups`, { note: 'Vor dem Umzug' }))
  await main.emi.post(`servers/${far}/tasks`, {
    name: 'Nachts sichern',
    on: true,
    trigger: { kind: 'cron', cron: '0 4 * * *' },
    steps: [{ kind: 'backup' }],
  })
  const back = await done(await main.emi.post<{ job: Job }>(`servers/${far}/move`, { node: null }))
  assert.equal(back.error, null)
  await reach(far, 'running')
  assert.equal((await servers()).find(({ id: known }) => known === far)!.node, null)
  assert.ok(!existsSync(node.folderOf(far)))
  assert.deepEqual(await readFile(join(main.folderOf(far), 'world', 'level.dat')), Buffer.alloc(70_000, 7))
  assert.equal(await readFile(join(main.folderOf(far), 'world', `${'sehr-lang-'.repeat(14)}.dat`), 'utf8'), 'lang')
  const { backups } = await main.emi.get<{ backups: Backup[] }>(`servers/${far}/backups`)
  assert.equal(german(backups[0]!.note), 'Vor dem Umzug')
  await done(await main.emi.post<{ job: Job }>(`servers/${far}/backups/${backups[0]!.id}/check`))
  assert.equal((await main.emi.get<Task[]>(`servers/${far}/tasks`))[0]!.name, 'Nachts sichern')
  const { dates, requests } = await main.emi.get<Meeting>(`servers/${far}/meeting`)
  assert.deepEqual([dates[0]!.title, requests[0]!.name, requests[0]!.state], ['Bauabend', 'Mia', 'no'])
  assert.ok((await main.emi.get<GameEvent[]>(`servers/${far}/events`)).length > 3)
  await done(await main.emi.post<{ job: Job }>(`servers/${far}/move`, { node: id }))
  await reach(far, 'running')
  assert.equal((await servers()).find(({ id: known }) => known === far)!.node!.name, 'Keller')
  assert.ok(existsSync(join(node.folderOf(far), 'world', 'level.dat')))
  assert.equal((await main.emi.get<World[]>(`servers/${far}/worlds`)).length, 1)
  await assert.rejects(main.emi.post(`servers/${far}/move`, { node: id }), /liegt schon dort/)
})

test('beim Löschen verschwindet er auf beiden Seiten', async () => {
  await main.emi.post(`servers/${far}/power`, { action: 'stop' })
  await reach(far, 'stopped')
  await main.emi.call('DELETE', `servers/${far}`)
  assert.equal((await servers()).length, 0)
  assert.equal(node.panel.servers.units.size, 0)
  assert.equal(main.panel.db.all('SELECT * FROM remote').length, 0)
  assert.equal(main.panel.db.all('SELECT * FROM access').length, 0)
})
