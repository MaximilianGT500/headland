import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, readlink, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { readSignal } from '../server/console.ts'
import { nextRun, parseCron } from '../server/cron.ts'
import { createPool } from '../server/pool.ts'
import { readForm } from '../shared/forms/index.ts'
import type { FileContent, FileEntry, GameEvent, LogHits, ServerDetail, Task } from '../shared/types.ts'
import { openBench, PASSWORD, sleep, until, type Bench } from './werkzeug.ts'

const SECRET = 'nur für Headland'
let bench: Bench
let id = ''
let root = ''
let treasure = ''

before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Survival' })
  root = bench.folderOf(id)
  await mkdir(join(bench.config.data, 'tresor'))
  treasure = join(bench.config.data, 'tresor/geheim.txt')
  await writeFile(treasure, SECRET)
})
after(() => bench.close())

const intact = async () => {
  assert.equal(await readFile(treasure, 'utf8'), SECRET)
  assert.deepEqual(await readdir(join(bench.config.data, 'tresor')), ['geheim.txt'])
}
const filesAt = (server: string, path: string) => `servers/${server}/files${path}`
const person = async (name: string, areas: string[], level = 'view') => {
  await bench.emi.post('users', { name, password: PASSWORD, admin: false, servers: [{ id, level, areas }] })
  const visitor = bench.visitor()
  await visitor.post('session', { name, password: PASSWORD, code: '' })
  return visitor
}

test('ein Upload überschreibt über eine vorbereitete Verknüpfung nicht die Datenbank von Headland', async () => {
  const database = join(bench.config.data, 'headland.db')
  for (const name of ['foto.txt.neu', 'text.yml.neu']) await symlink(database, join(root, name))
  await bench.emi.upload('PUT', filesAt(id, '/upload?path=foto.txt'), 'kein SQLite')
  await bench.emi.call('PUT', filesAt(id, '/text'), { path: 'text.yml', text: 'an: true', changedAt: null })
  assert.equal(await readFile(join(root, 'foto.txt'), 'utf8'), 'kein SQLite')
  assert.equal((await readFile(database)).subarray(0, 15).toString(), 'SQLite format 3')
})

test('Verknüpfungen nach draußen lassen sich sehen und löschen, aber nicht benutzen', async () => {
  await symlink(join(bench.config.data, 'tresor'), join(root, 'hinaus'))
  await symlink(join(bench.config.data, 'tresor/neu.txt'), join(root, 'ins-leere.txt'))
  const listed = await bench.emi.get<FileEntry[]>(filesAt(id, '?path='))
  assert.equal(listed.find(({ name }) => name === 'hinaus')?.size, 0)
  for (const path of ['hinaus/geheim.txt', 'ins-leere.txt']) {
    await assert.rejects(bench.emi.get(filesAt(id, `/text?path=${path}`)), { status: 403 })
    await assert.rejects(bench.emi.upload('PUT', filesAt(id, `/upload?path=${path}`), 'böse'), { status: 403 })
    assert.equal((await bench.emi.raw('GET', filesAt(id, `/download?path=${path}`))).status, 403)
  }
  await assert.rejects(bench.emi.post(filesAt(id, '/folder'), { path: 'hinaus', name: 'neu' }), { status: 403 })
  const drive = bench.panel.drives.on(id)
  const wish = { read: false, write: true, append: false, create: true, empty: true, sole: false }
  await assert.rejects(drive.open('ins-leere.txt', wish), /Server/)
  await assert.rejects(drive.open('hinaus/geheim.txt', wish), /Server/)
  await intact()
  await bench.emi.post(filesAt(id, '/remove'), { paths: ['hinaus', 'ins-leere.txt'] })
  assert.ok(!existsSync(join(root, 'hinaus')))
  await intact()
})

test('eine Kopie behält Verknüpfungen als Verknüpfungen', async () => {
  await mkdir(join(root, 'ordner'))
  await writeFile(join(root, 'ordner/notiz.txt'), 'Hallo Lea')
  await symlink(treasure, join(root, 'ordner/zeiger'))
  await bench.emi.post(filesAt(id, '/copy'), { paths: ['ordner'] })
  assert.equal(await readFile(join(root, 'ordner Kopie/notiz.txt'), 'utf8'), 'Hallo Lea')
  assert.equal(await readlink(join(root, 'ordner Kopie/zeiger')), treasure)
  const zip = Buffer.from(await (await bench.emi.raw('GET', filesAt(id, '/download?path=ordner'))).arrayBuffer())
  assert.ok(zip.includes('notiz.txt') && !zip.includes('zeiger'))
})

test('laden zwei Leute dieselbe Datei hoch, gewinnt eine ganze Fassung', async () => {
  const versions = ['a', 'b', 'c'].map((letter) => letter.repeat(400_000))
  await Promise.all(versions.map((text) => bench.emi.upload('PUT', filesAt(id, '/upload?path=zugleich.txt'), text)))
  assert.ok(versions.includes(await readFile(join(root, 'zugleich.txt'), 'utf8')))
  assert.deepEqual(
    (await readdir(root)).filter((name) => /^\.zugleich/.test(name)),
    [],
  )
})

test('zwei gleichzeitige Änderungen an einer Datei überschreiben sich nicht still', async () => {
  const { changedAt } = await bench.emi.call<FileContent>('PUT', filesAt(id, '/text'), { path: 'plan.yml', text: 'x: 0', changedAt: null })
  await sleep(30)
  const results = await Promise.allSettled(
    ['x: 1', 'x: 22'].map((text) => bench.emi.call('PUT', filesAt(id, '/text'), { path: 'plan.yml', text, changedAt })),
  )
  assert.deepEqual(results.map(({ status }) => status).sort(), ['fulfilled', 'rejected'])
})

test('Logs führen nicht hinaus, und weder Leitung noch Bombe halten die Suche auf', { skip: process.platform === 'win32' }, async () => {
  const logs = join(root, 'logs')
  await mkdir(logs, { recursive: true })
  await symlink(treasure, join(logs, '2026-12-01-1.log'))
  execFileSync('mkfifo', [join(logs, '2026-12-02-1.log')])
  await writeFile(join(logs, '2026-12-03-1.log.gz'), gzipSync(Buffer.alloc(300 * 1024 * 1024, 'x')))
  await writeFile(join(logs, '2026-12-04-1.log'), '[12:00:00] [Server thread/INFO]: Mia sucht nur Holz\n')
  const begun = Date.now()
  const { hits } = await bench.emi.get<LogHits>(`servers/${id}/logs?q=nur`)
  assert.deepEqual(
    hits.map(({ file }) => file),
    ['2026-12-04-1.log'],
  )
  assert.ok(Date.now() - begun < 20_000)
})

test('mit Einstellungen allein richtet niemand Befehle ein', async () => {
  const mia = await person('Mia', ['settings', 'tasks'])
  const task = { name: 'Nachts', on: true, trigger: { kind: 'cron', cron: '0 4 * * *' }, steps: [{ kind: 'command', text: 'op Mia' }] }
  await assert.rejects(mia.post(`servers/${id}/tasks`, task), { status: 403 })
  await mia.post(`servers/${id}/tasks`, { ...task, steps: [{ kind: 'say', text: 'Gute Nacht' }] })
  const own = await bench.emi.post<Task>(`servers/${id}/tasks`, task)
  await assert.rejects(mia.call('PUT', `servers/${id}/tasks/${own.id}`, { ...task, steps: [{ kind: 'command', text: 'op Lea' }] }), {
    status: 403,
  })
  await mia.call('PUT', `servers/${id}/tasks/${own.id}`, { ...task, name: 'Umbenannt', on: false })
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await assert.rejects(mia.call('PUT', `servers/${id}`, { ...settings, buttons: [{ label: 'Op', command: 'op Mia' }] }), { status: 403 })
  await bench.emi.call('PUT', `servers/${id}`, { ...settings, buttons: [{ label: 'Tag', command: 'time set day' }] })
  await mia.call('PUT', `servers/${id}`, { ...settings, note: 'Hallo', buttons: [{ label: 'Tag', command: 'time set day' }] })
  await assert.rejects(mia.get(`servers/${id}/plan`), { status: 403 })
})

test('die Fernsteuerung des Spiels öffnet nur, wer die Konsole bedienen darf', async () => {
  await writeFile(join(root, 'server.properties'), 'motd=Hallo\nenable-rcon=false\nrcon.password=sehr-geheim\n')
  const lea = await person('Lea', ['settings'])
  assert.deepEqual(Object.keys(await lea.get<Record<string, string>>(`servers/${id}/properties`)).sort(), ['enable-rcon', 'motd'])
  await assert.rejects(lea.call('PUT', `servers/${id}/properties`, { 'enable-rcon': 'true', 'rcon.password': 'meins' }), { status: 403 })
  await lea.call('PUT', `servers/${id}/properties`, { motd: 'Willkommen' })
  const text = await readFile(join(root, 'server.properties'), 'utf8')
  assert.match(text, /motd=Willkommen/)
  assert.match(text, /rcon\.password=sehr-geheim/)
})

test('wer nur zusieht, liest weder Befehle noch gesperrte Adressen', async () => {
  await writeFile(join(root, 'banned-ips.json'), JSON.stringify([{ ip: '203.0.113.7', reason: 'Gesperrt' }]))
  bench.panel.db.run(
    "INSERT INTO events (server_id, at, kind, player, text) VALUES (?, ?, 'command', 'Emi', '/login mein-passwort')",
    id,
    Date.now(),
  )
  const emily = await person('Emily', [])
  const state = await emily.get<{ bannedIps: unknown[] }>(`servers/${id}/players`)
  assert.deepEqual(state.bannedIps, [])
  const shown = JSON.stringify(await emily.get<GameEvent[]>(`servers/${id}/events`))
  assert.ok(shown.includes('"command"') && !shown.includes('mein-passwort'))
  assert.match(JSON.stringify(await bench.emi.get<GameEvent[]>(`servers/${id}/events`)), /mein-passwort/)
})

test('zur doppelten Stunde im Herbst läuft ein Zeitplan nur einmal', () => {
  const before = process.env.TZ
  process.env.TZ = 'Europe/Berlin'
  try {
    const first = nextRun(parseCron('30 2 * * *'), Date.parse('2026-10-25T00:00:00+02:00'))!
    assert.equal(new Date(first).toISOString(), '2026-10-25T00:30:00.000Z')
    assert.equal(new Date(nextRun(parseCron('30 2 * * *'), first)!).toISOString(), '2026-10-26T01:30:00.000Z')
    const hourly = nextRun(parseCron('0 * * * *'), Date.parse('2026-10-25T00:00:00Z'))!
    assert.equal(new Date(hourly).toISOString(), '2026-10-25T01:00:00.000Z')
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
})

test('eine hängende Hintergrundarbeit gibt auf, und die nächste läuft trotzdem', async () => {
  const pool = createPool(1, 1)
  const slow = join(root, 'langsam.bin')
  await writeFile(slow, Buffer.alloc(64 * 1024 * 1024))
  try {
    await assert.rejects(pool.run('hashFile', slow, 'sha512'))
    await assert.rejects(pool.run('hashFile', slow, 'sha512'))
  } finally {
    await pool.close()
  }
  const patient = createPool(1)
  try {
    assert.match(await patient.run('hashFile', slow, 'sha1'), /^[\da-f]{40}$/)
  } finally {
    await patient.close()
  }
})

test('ein Plugin täuscht mit langen Zeilen weder Ereignisse vor noch hält es Headland auf', () => {
  const begun = performance.now()
  readSignal(`[12:00:00] [Server thread/INFO]: Disconnecting GameProfile[${'name=a '.repeat(20_000)}`, () => false)
  readSignal(`[12:00:00] [Server thread/INFO]: Disconnecting ${'a'.repeat(200_000)}`, () => false)
  assert.ok(performance.now() - begun < 1000)
  const line =
    '[12:00:00] [Server thread/INFO]: Disconnecting GameProfile[id=8667ba71-b85a-4004-af54-457a9734eed7,name=Lea] (/203.0.113.9:50412): You are not white-listed'
  assert.deepEqual(
    readSignal(line, () => false),
    {
      kind: 'refused',
      player: 'Lea',
      uuid: '8667ba71-b85a-4004-af54-457a9734eed7',
      ip: '203.0.113.9',
    },
  )
})

test('boshafte Einstellungsdateien halten das Formular nicht auf', () => {
  const begun = performance.now()
  const deep = (open: string, close: string) => open.repeat(50_000) + close.repeat(50_000)
  for (const [name, text] of [
    ['a.json', deep('{"a":', '}')],
    ['a.conf', deep('a{', '}')],
    ['a.yml', `a: ${' '.repeat(100_000)}x`],
    ['a.toml', `a${'.a'.repeat(50_000)} = 1`],
    ['a.cfg', `S:${'x'.repeat(100_000)}`],
    ['a.yml', `#${' ='.repeat(50_000)}\na: 1`],
    ['a.yml', '- a\n'.repeat(20_000)],
  ] as const)
    readForm(name, text)
  assert.ok(performance.now() - begun < 8000, `${Math.round(performance.now() - begun)} ms`)
  readForm('a.json', '{"__proto__": {"an": true}}')
  assert.equal(({} as { an?: boolean }).an, undefined)
})

test('kommen zwei Spieler zugleich, begrüßt die Aufgabe beide', async () => {
  const server = await bench.make({ name: 'Begrüßung', start: true })
  await bench.reach(server, 'running')
  await bench.emi.post(`servers/${server}/tasks`, {
    name: 'Hallo',
    on: true,
    trigger: { kind: 'event', event: 'join', minutes: 0 },
    steps: [
      { kind: 'wait', seconds: 1 },
      { kind: 'command', text: 'say Hallo {player}' },
    ],
  })
  const unit = bench.panel.servers.need(server)
  for (const player of ['Mia', 'Lea']) bench.panel.servers.bus.emit('joined', unit, player)
  const lines = () => JSON.stringify(unit.console.tail())
  await until(() => lines().includes('Hallo Mia') && lines().includes('Hallo Lea'), 'beide Grüße')
})
