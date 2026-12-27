import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { promisify } from 'node:util'
import ssh, { type ConnectConfig, type SFTPWrapper } from 'ssh2'
import { codeAt } from '../server/totp.ts'
import type { AuditEntry, DoorKey, NodeInfo, Sftp } from '../shared/types.ts'
import { freePort, german, openBench, PASSWORD, until, type Bench } from './werkzeug.ts'

let main: Bench
let node: Bench
let wire: Awaited<ReturnType<Bench['listen']>>
let near = ''
let far = ''
let port = 0
const open = new Set<InstanceType<typeof ssh.Client>>()

async function enter(name: string, way: Partial<ConnectConfig>, answers: string[] = []) {
  const client = new ssh.Client()
  open.add(client)
  const asked: string[] = []
  client.on('keyboard-interactive', (_title, _text, _language, prompts, finish) => {
    asked.push(...prompts.map(({ prompt }) => prompt))
    finish(prompts.map(() => answers.shift() ?? ''))
  })
  await new Promise<void>((done, fail) => {
    client.on('ready', () => done())
    client.on('error', fail)
    client.connect({ host: '127.0.0.1', port, username: name, ...way })
  })
  const sftp = await promisify<SFTPWrapper>((done) => client.sftp(done))()
  const list = async (path: string) =>
    (await promisify<string, { filename: string }[]>((folder, done) => sftp.readdir(folder, done as never))(path))
      .map(({ filename }) => filename)
      .sort()
  const act = <T = void>(work: (done: (error?: Error | null, value?: T) => void) => void) =>
    new Promise<T>((done, fail) => work((error, value) => (error ? fail(error) : done(value as T))))
  return { client, sftp, asked, list, act, end: () => client.end() }
}
const refused = (code: number) => (error: Error & { code?: number }) => error.code === code

before(async () => {
  port = await freePort()
  main = await openBench({ SFTP_PORT: String(port) })
  near = await main.make({ name: 'Survival' })
  const made = await main.emi.post<{ id: string; secret: string }>('nodes', { name: 'Keller', address: '127.0.0.1', port: 1, players: '' })
  node = await openBench({ NODE_KEY: made.secret, PORT_RANGE: '26765-26864' })
  wire = await node.listen()
  await main.emi.call('PUT', `nodes/${made.id}`, { name: 'Keller', address: '127.0.0.1', port: wire.port, players: '' })
  await until(async () => (await main.emi.get<NodeInfo[]>('nodes'))[0]?.up, 'die Verbindung')
  far = (
    await main.emi.post<{ id: string }>('servers', {
      node: made.id,
      name: 'Fern',
      software: 'paper',
      version: '26.4.1',
      memory: 1024,
      port: 26765,
      eula: true,
      start: false,
      whitelist: false,
    })
  ).id
  await main.reach(far, 'stopped')
})
after(async () => {
  for (const client of open) client.destroy()
  await wire.close()
  await node.close()
  await main.close()
})

const turn = (on: boolean) => main.emi.call<Sftp>('PUT', 'sftp', { on })

test('SFTP ist aus, bis es jemand einschaltet', async () => {
  assert.equal((await main.emi.get<Sftp>('sftp')).on, false)
  await assert.rejects(enter('Emi', { password: PASSWORD }))
  await turn(true)
  const state = await main.emi.get<Sftp>('sftp')
  assert.equal(state.on, true)
  assert.equal(state.port, port)
  assert.equal(state.problem, null)
  assert.match(state.print, /^SHA256:[\w+/]{43}$/)
})

test('der Schlüssel des Rechners bleibt über einen Neustart gleich', async () => {
  const { print } = await main.emi.get<Sftp>('sftp')
  await main.restart()
  assert.equal((await main.emi.get<Sftp>('sftp')).print, print)
  await until(async () => (await main.emi.get<NodeInfo[]>('nodes'))[0]?.up, 'die Verbindung')
})

test('jeder Server ist ein Ordner, auch die auf einem Node', async () => {
  const visit = await enter('Emi', { password: PASSWORD })
  assert.deepEqual(await visit.list('/'), ['Fern', 'Survival'])
  assert.ok((await visit.list('/Survival')).includes('server.properties'))
  await assert.rejects(visit.list('/Gibt es nicht'), refused(2))
  await assert.rejects(
    visit.act((done) => visit.sftp.mkdir('/Neu', done)),
    refused(2),
  )
  await assert.rejects(
    visit.act((done) => visit.sftp.rmdir('/Survival', done)),
    refused(3),
  )
  visit.end()
})

for (const [title, folder, root] of [
  ['auf diesem Rechner', 'Survival', () => main.folderOf(near)],
  ['auf einem Node', 'Fern', () => node.folderOf(far)],
] as const)
  test(`Dateien hochladen, lesen, umbenennen und löschen ${title}`, async () => {
    const visit = await enter('Emi', { password: PASSWORD })
    const { sftp, act } = visit
    const data = randomBytes(3 * 1024 * 1024 + 17)
    const source = join(main.config.folders.temp, 'quelle.bin')
    const back = join(main.config.folders.temp, 'zurueck.bin')
    await writeFile(source, data)
    await act((done) => sftp.mkdir(`/${folder}/plugins/Neu`, done)).catch(async () => {
      await act((done) => sftp.mkdir(`/${folder}/plugins`, done))
      await act((done) => sftp.mkdir(`/${folder}/plugins/Neu`, done))
    })
    await act((done) => sftp.fastPut(source, `/${folder}/plugins/Neu/daten.bin.filepart`, done))
    await act((done) => sftp.utimes(`/${folder}/plugins/Neu/daten.bin.filepart`, 1_700_000_000, 1_700_000_000, done))
    await act((done) => sftp.rename(`/${folder}/plugins/Neu/daten.bin.filepart`, `/${folder}/plugins/Neu/daten.bin`, done))
    assert.ok((await readFile(join(root(), 'plugins/Neu/daten.bin'))).equals(data))
    const info = await act<{ size: number; mtime: number }>((done) => sftp.stat(`/${folder}/plugins/Neu/daten.bin`, done as never))
    assert.deepEqual([info.size, info.mtime], [data.length, 1_700_000_000])
    await act((done) => sftp.fastGet(`/${folder}/plugins/Neu/daten.bin`, back, done))
    assert.ok((await readFile(back)).equals(data))
    await assert.rejects(
      act((done) => sftp.rmdir(`/${folder}/plugins/Neu`, done)),
      /nicht leer/,
    )
    await act((done) => sftp.appendFile(`/${folder}/plugins/Neu/notiz.txt`, 'eins ', done))
    await act((done) => sftp.appendFile(`/${folder}/plugins/Neu/notiz.txt`, 'zwei', done))
    assert.equal(await readFile(join(root(), 'plugins/Neu/notiz.txt'), 'utf8'), 'eins zwei')
    await act((done) => sftp.writeFile(`/${folder}/plugins/Neu/notiz.txt`, 'kurz', done))
    assert.equal(await readFile(join(root(), 'plugins/Neu/notiz.txt'), 'utf8'), 'kurz')
    for (const name of ['daten.bin', 'notiz.txt']) await act((done) => sftp.unlink(`/${folder}/plugins/Neu/${name}`, done))
    await act((done) => sftp.rmdir(`/${folder}/plugins/Neu`, done))
    assert.deepEqual(
      (await visit.list(`/${folder}/plugins`)).filter((name) => name === 'Neu'),
      [],
    )
    visit.end()
    const report = await until(
      async () =>
        (await main.emi.get<AuditEntry[]>('audit')).find(
          ({ action, serverName }) => german(action) === 'Dateien über SFTP geändert' && serverName === folder,
        ),
      'der Eintrag im Protokoll',
    )
    assert.match(german(report.detail), /plugins\/Neu\/daten\.bin/)
    assert.equal(report.user, 'Emi')
  })

test('aus dem Ordner eines Servers führt kein Weg heraus', async () => {
  await writeFile(join(main.config.data, 'geheim.txt'), 'nichts für dich')
  await symlink(main.config.data, join(main.folderOf(near), 'ausgang'))
  const visit = await enter('Emi', { password: PASSWORD })
  const { sftp, act } = visit
  for (const path of ['/Survival/ausgang/geheim.txt', '/Survival/ausgang'])
    await assert.rejects(
      act((done) => sftp.stat(path, done as never)),
      refused(3),
    )
  await assert.rejects(
    act((done) => sftp.readFile('/Survival/../../geheim.txt', done as never)),
    refused(2),
  )
  await assert.rejects(
    act((done) => sftp.symlink('/etc/passwd', '/Survival/passwd', done)),
    refused(8),
  )
  await assert.rejects(
    act((done) => sftp.rename('/Survival/server.properties', '/Fern/server.properties', done)),
    /nur Kopieren/,
  )
  visit.end()
})

test('verabschiedet sich ein Programm, schließt sich auch die Sitzung', async () => {
  const visit = await enter('Emi', { password: PASSWORD })
  const gone = once(visit.sftp, 'close')
  visit.sftp.end()
  await gone
  visit.end()
})

test('andere sehen nur Server, die sie verwalten dürfen', async () => {
  const other = await main.make({ name: 'Kreativ' })
  const { id: mia } = await main.emi.post<{ id: string }>('users', {
    name: 'Mia',
    password: 'mias-passwort',
    admin: false,
    servers: [
      { id: near, level: 'manage' },
      { id: other, level: 'moderate' },
      { id: far, level: 'manage' },
    ],
  })
  const visit = await enter('Mia', { password: 'mias-passwort' })
  assert.deepEqual(await visit.list('/'), ['Fern', 'Survival'])
  const gone = once(visit.client, 'close')
  await main.emi.call('PUT', `users/${mia}`, { admin: false, servers: [{ id: far, level: 'manage' }] })
  await gone
  const again = await enter('Mia', { password: 'mias-passwort' })
  assert.deepEqual(await again.list('/'), ['Fern'])
  again.end()
  await main.emi.call('DELETE', `servers/${other}`)
})

test('mit einem SSH-Schlüssel geht es ohne Passwort', async () => {
  const pair = ssh.utils.generateKeyPairSync('ed25519', { comment: 'emi@laptop' })
  await assert.rejects(main.emi.post('account/doors', { name: '', key: pair.private }), /privater Schlüssel/)
  await assert.rejects(main.emi.post('account/doors', { name: '', key: 'ssh-ed25519 quatsch' }), /kein öffentlicher/)
  const weak = ssh.utils.generateKeyPairSync('rsa', { bits: 1024 })
  await assert.rejects(main.emi.post('account/doors', { name: '', key: weak.public }), /zu schwach/)
  await assert.rejects(enter('Emi', { privateKey: pair.private }))
  await main.emi.post('account/doors', { name: '', key: pair.public })
  await assert.rejects(main.emi.post('account/doors', { name: '', key: pair.public }), /hast du schon/)
  const strong = ssh.utils.generateKeyPairSync('rsa', { bits: 2048 })
  await main.emi.post('account/doors', { name: 'Alter Rechner', key: strong.public })
  for (const { private: key } of [pair, strong]) (await enter('Emi', { privateKey: key })).end()
  const keys = await main.emi.get<DoorKey[]>('account/doors')
  assert.deepEqual(keys.map(({ name, kind }) => [name, kind]).sort(), [
    ['Alter Rechner', 'rsa'],
    ['emi@laptop', 'ed25519'],
  ])
  assert.ok(keys.every(({ usedAt, print }) => usedAt && print.startsWith('SHA256:')))
  await main.emi.call('DELETE', `account/doors/${keys.find(({ kind }) => kind === 'ed25519')!.id}`)
  await assert.rejects(enter('Emi', { privateKey: pair.private }))
})

test('mit zweitem Faktor fragt SFTP nach dem Code', async () => {
  const { secret } = await main.emi.get<{ secret: string }>('account/second')
  const step = Math.floor(Date.now() / 30_000)
  const { codes } = await main.emi.post<{ codes: string[] }>('account/second', { secret, code: codeAt(secret, step) })
  await assert.rejects(enter('Emi', { password: PASSWORD }))
  await assert.rejects(enter('Emi', { password: PASSWORD, tryKeyboard: true }, ['000000']))
  const visit = await enter('Emi', { password: PASSWORD, tryKeyboard: true }, [codes[0]!])
  assert.deepEqual(visit.asked, ['Code aus deiner App: '])
  visit.end()
  const other = await enter('Emi', { tryKeyboard: true }, [PASSWORD, codes[1]!])
  assert.deepEqual(other.asked, ['Passwort: ', 'Code aus deiner App: '])
  other.end()
  await main.emi.post('account/second/off', { password: PASSWORD })
})

test('nach zu vielen falschen Passwörtern ist eine Pause', async () => {
  for (let count = 0; count < 5; count++) await assert.rejects(enter('Mia', { password: 'falsch' }))
  await assert.rejects(enter('Mia', { password: 'mias-passwort' }))
})

test('gleichnamige Server bekommen eigene Ordner', async () => {
  const twin = await main.make({ name: 'Survival' })
  const odd = await main.make({ name: 'a/b' })
  await mkdir(join(main.folderOf(odd), 'plugins'), { recursive: true })
  const visit = await enter('Emi', { password: PASSWORD })
  const names = await visit.list('/')
  assert.deepEqual(names, ['Fern', 'Survival', `Survival (${[near, twin].find((id) => names.includes(`Survival (${id})`))})`, 'a-b'].sort())
  assert.ok((await visit.list('/a-b')).includes('plugins'))
  visit.end()
})

test('ausgeschaltet trennt SFTP alle Verbindungen', async () => {
  const visit = await enter('Emi', { password: PASSWORD })
  const gone = once(visit.client, 'close')
  await turn(false)
  await gone
  await assert.rejects(enter('Emi', { password: PASSWORD }))
})
