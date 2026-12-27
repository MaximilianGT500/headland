import assert from 'node:assert/strict'
import { hash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { packet, readVarInt, textPart, writeVarInt } from '../server/door.ts'
import { withoutAddresses } from '../server/logs.ts'
import type { Invite, LogHits, Ranking, ResourcePack, ServerDetail, Session, Task, User } from '../shared/types.ts'
import { zipOf } from '../server/demo/services.ts'
import { german, openBench, PASSWORD, until, type Bench } from './werkzeug.ts'

const EMI = '11111111-2222-4333-8444-555555555555'
const MIA = '21111111-2222-4333-8444-555555555555'

let bench: Bench
let id = ''
before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Alltag', port: 28_565 })
})
after(() => bench.close())

const put = async (path: string, content: string | Buffer) => {
  const file = join(bench.folderOf(id), path)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content)
}
const detail = () => bench.emi.get<ServerDetail>(`servers/${id}`)

const ask = (port: number, next: 1 | 2) =>
  new Promise<string>((done, fail) => {
    const socket = connect(port, '127.0.0.1')
    const chunks: Buffer[] = []
    socket.on('error', fail)
    socket.on('data', (chunk: Buffer) => chunks.push(chunk))
    socket.on('close', () => {
      const data = Buffer.concat(chunks)
      const size = readVarInt(data, 0)!
      const kind = readVarInt(data, size[1])!
      const length = readVarInt(data, kind[1])!
      done(data.toString('utf8', length[1], length[1] + length[0]))
    })
    const port16 = Buffer.alloc(2)
    port16.writeUInt16BE(port)
    socket.write(packet(0, Buffer.concat([writeVarInt(775), textPart('localhost'), port16, writeVarInt(next)])))
    socket.write(next === 1 ? packet(0, Buffer.alloc(0)) : packet(0, Buffer.concat([textPart('Emi'), Buffer.alloc(16)])))
    if (next === 1) setTimeout(() => socket.end(), 200)
  })

test('die Suche findet Zeilen auch in gepackten Logs', async () => {
  await put('logs/latest.log', '[12:00:00] [Server thread/INFO]: Emi joined the game\n[12:00:05] [Server thread/INFO]: Mia hat Diamanten\n')
  await put('logs/2026-12-01-1.log.gz', gzipSync('[10:00:00] [Server thread/INFO]: Lea hat DIAMANTEN gefunden\nsonst nichts\n'))
  await put('logs/kaputt.log.gz', 'kein gzip')
  const found = await bench.emi.get<LogHits>(`servers/${id}/logs?q=diamanten`)
  assert.deepEqual(found.hits.map(({ file, line }) => `${file}:${line}`).sort(), ['2026-12-01-1.log.gz:1', 'latest.log:2'])
  assert.equal(found.files, 3)
  assert.equal((await bench.emi.get<LogHits>(`servers/${id}/logs?q=x`)).hits.length, 0)
})

test('ein geteiltes Log enthält keine Adressen', async () => {
  assert.equal(
    withoutAddresses('Emi[/203.0.113.7:5123] kam, 127.0.0.1 bleibt, 1.21.4 auch'),
    'Emi[/**.**.**.**:5123] kam, 127.0.0.1 bleibt, 1.21.4 auch',
  )
  assert.equal(withoutAddresses('Mia[/[2001:db8::7]:5123] um 12:00:05'), 'Mia[/[**.**.**.**]:5123] um 12:00:05')
  await put('logs/latest.log', 'Emi[/203.0.113.7:5123] logged in\n')
  assert.deepEqual(await bench.emi.post(`servers/${id}/logs/share`), { url: 'https://mclo.gs/aB3xYz9' })
  assert.ok(!JSON.stringify(bench.services.received.at(-1)!.body).includes('203.0.113'))
})

test('Bestenlisten zählen die Statistik aller Spieler', async () => {
  await put(
    'usercache.json',
    JSON.stringify([
      { uuid: EMI, name: 'Emi' },
      { uuid: MIA, name: 'Mia' },
    ]),
  )
  const counted = (hours: number, stones: number) =>
    JSON.stringify({
      stats: { 'minecraft:custom': { 'minecraft:play_time': hours * 72000 }, 'minecraft:mined': { 'minecraft:stone': stones } },
    })
  await put('world/level.dat', '')
  await put(`world/stats/${EMI}.json`, counted(3, 10))
  await put(`world/stats/${MIA}.json`, counted(1.5, 400))
  await put('world/stats/fremd.json', counted(99, 99))
  const ranks = await bench.emi.get<Ranking[]>(`servers/${id}/ranks`)
  assert.deepEqual(
    ranks.map(({ title, rows }) => [german(title), ...rows.map(({ name, value }) => `${name} ${german(value)}`)]),
    [
      ['Spielzeit', 'Emi 3 Stunden', 'Mia 1,5 Stunden'],
      ['Abgebaute Blöcke', 'Mia 400', 'Emi 10'],
    ],
  )
})

test('während der Wartung antwortet Headland für den Server', async () => {
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await bench.emi.post(`servers/${id}/maintenance`, { on: true, text: 'Um acht geht es weiter' })
  await bench.reach(id, 'closed')
  const { port } = await detail()
  assert.match(await ask(port, 1), /Um acht geht es weiter/)
  assert.match(await ask(port, 2), /Um acht geht es weiter/)
  assert.equal((await detail()).state, 'closed')
  await bench.restart()
  await bench.reach(id, 'closed')
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await bench.emi.post(`servers/${id}/maintenance`, { on: true })
  await bench.reach(id, 'closed')
  await bench.emi.post(`servers/${id}/maintenance`, { on: false })
  await bench.reach(id, 'stopped')
})

test('eine Sperre gilt auf Wunsch auf allen Servern', async () => {
  const other = await bench.make({ name: 'Nebenan' })
  const result = await bench.emi.post<{ count: number; failed: string[] }>('players', { action: 'ban', name: 'Lea', reason: 'Griefing' })
  assert.deepEqual(result, { count: 2, failed: [] })
  for (const server of [id, other])
    assert.match(await readFile(join(bench.folderOf(server), 'banned-players.json'), 'utf8'), /"name": "Lea"[\s\S]*Griefing/)
  await assert.rejects(bench.emi.post('players', { action: 'ban', name: 'kein Name!' }), { status: 400 })
})

test('eine Einladung führt einmal zu einem Konto mit den richtigen Rechten', async () => {
  const { code } = await bench.emi.post<{ code: string }>('users/invites', { admin: false, servers: [{ id, level: 'moderate' }], days: 7 })
  assert.equal((await bench.emi.get<Invite[]>('users/invites')).length, 1)
  const guest = bench.visitor()
  assert.deepEqual(await guest.get(`invites/${code}`), { valid: true })
  await guest.post('invites/accept', { code, name: 'Lea', password: PASSWORD })
  assert.equal((await guest.get<Session>('session')).me!.name, 'Lea')
  assert.equal((await guest.get<ServerDetail>(`servers/${id}`)).level, 'moderate')
  const [lea] = (await bench.emi.get<User[]>('users')).filter(({ name }) => name === 'Lea')
  assert.deepEqual(lea!.servers, [{ id, level: 'moderate', areas: [], owner: false }])
  assert.deepEqual(await bench.visitor().get(`invites/${code}`), { valid: false })
  await assert.rejects(bench.visitor().post('invites/accept', { code, name: 'Mia', password: PASSWORD }), { status: 410 })
})

test('ein Ressourcenpaket liegt gleich zum Herunterladen bereit', async () => {
  const pack = await zipOf([{ name: 'pack.mcmeta', from: Buffer.from('{"pack":{"pack_format":80,"description":"Test"}}') }])
  const wrong = await zipOf([{ name: 'a.txt', from: Buffer.from('x') }])
  await assert.rejects(bench.emi.upload('PUT', `servers/${id}/resourcepack/upload?base=https://panel.example.com`, wrong), /pack\.mcmeta/)
  const made = await bench.emi.upload<ResourcePack>('PUT', `servers/${id}/resourcepack/upload?base=https://panel.example.com/server`, pack)
  const sha1 = hash('sha1', pack, 'hex')
  assert.deepEqual(made, { size: pack.length, sha1, url: `https://panel.example.com/pack/${id}/${sha1}.zip` })
  const answer = await bench.app.request(`/pack/${id}/${sha1}.zip`)
  assert.equal(answer.status, 200)
  assert.deepEqual(Buffer.from(await answer.arrayBuffer()), pack)
  assert.equal((await bench.app.request(`/pack/${id}/${'0'.repeat(40)}.zip`)).status, 404)
  await bench.emi.call('DELETE', `servers/${id}/resourcepack`)
  assert.equal(await bench.emi.get(`servers/${id}/resourcepack`), null)
})

test('eine Aufgabe hält Mods und Plugins aktuell', async () => {
  const task = await bench.emi.post<Task>(`servers/${id}/tasks`, {
    name: 'Aktuell bleiben',
    on: true,
    trigger: { kind: 'cron', cron: '0 5 * * *' },
    steps: [{ kind: 'update' }],
  })
  await bench.emi.post(`servers/${id}/tasks/${task.id}/run`)
  const ran = await until(async () => {
    const [found] = await bench.emi.get<Task[]>(`servers/${id}/tasks`)
    return found?.ranAt ? found : null
  }, 'die Aufgabe')
  assert.equal(ran.result, null)
})
