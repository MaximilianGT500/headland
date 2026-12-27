import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { after, before, test } from 'node:test'
import { createSpeech, type Text } from '../shared/speech.ts'
import { createAuth } from '../server/auth.ts'
import { run } from '../server/cli.ts'
import { makeFolders, readConfig, type Config } from '../server/config.ts'
import { openDatabase } from '../server/db.ts'
import { stepDown } from '../server/owner.ts'

const german = createSpeech('de')
let folder = ''
let config: Config

async function call(words: string[], input = Buffer.alloc(0)) {
  const output = new PassThrough()
  const parts: Buffer[] = []
  output.on('data', (part: Buffer) => parts.push(part))
  const lines: string[] = []
  await run(config, words, { input: Readable.from([input]), output, say: (text: Text) => void lines.push(german.say(text)) })
  return { lines, data: Buffer.concat(parts) }
}

const withAuth = async <T>(work: (auth: ReturnType<typeof createAuth>) => T | Promise<T>): Promise<T> => {
  const db = openDatabase(join(config.data, 'headland.db'))
  try {
    return await work(createAuth(db))
  } finally {
    db.close()
  }
}

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'headland-befehle-'))
  config = readConfig({ DATA_DIR: join(folder, 'daten') })
  makeFolders(config)
})
after(() => rm(folder, { recursive: true, force: true }))

test('In den Datenordner schaut nur Headland, auch wenn er vorher offen war', async () => {
  const mode = async () => (await stat(config.data)).mode & 0o777
  assert.equal(await mode(), 0o700)
  await chmod(config.data, 0o755)
  const me = { uid: process.getuid!(), gid: process.getgid!() }
  stepDown({ ...config, ...me })
  assert.equal(await mode(), 0o700)
})

test('Der Code zum Einrichten bleibt über Neustarts gleich, bis jemand ihn benutzt', async () => {
  await assert.rejects(call(['code']), /noch keine Datenbank/)
  const code = await withAuth((auth) => auth.setupCode()!)
  assert.equal(await withAuth((auth) => auth.setupCode()), code)
  assert.equal((await call(['code'])).data.toString(), `${code}\n`)
  await withAuth((auth) => auth.setUp(code, 'Emi', 'geheim-genug-1', '127.0.0.1', 'Test'))
  await assert.rejects(call(['code']), /schon eingerichtet/)
})

test('Ein vergessenes Passwort bekommt ein neues, das alte und offene Sitzungen gelten nicht mehr', async () => {
  const { lines } = await call(['password', 'emi'])
  const password = /^Neues Passwort für Emi: ([\w-]{23})$/.exec(lines[0]!)?.[1]
  assert.ok(password)
  await withAuth(async (auth) => {
    await assert.rejects(auth.signIn('Emi', 'geheim-genug-1', '', '127.0.0.1', 'Test'), /stimmt nicht/)
    assert.ok(await auth.signIn('Emi', password, '', '127.0.0.1', 'Test'))
  })
  await assert.rejects(call(['password', 'Lea']), /„Lea“ gibt es nicht/)
  assert.match((await call(['users'])).lines[0]!, /^Emi {2}Administrator, ohne zweiten Faktor, zuletzt /)
})

test('Eine Sicherung bringt Personen und Einstellungen zurück', async () => {
  await mkdir(join(config.data, 'brand'), { recursive: true })
  await writeFile(join(config.data, 'brand/logo'), 'mein Logo')
  const { data } = await call(['backup'])
  await rm(join(config.data, 'brand'), { recursive: true })
  await withAuth((auth) => auth.add('Mia', 'geheim-genug-2', false))
  assert.equal((await call(['users'])).lines.length, 2)
  const { lines } = await call(['restore'], data)
  assert.match(lines[0]!, /eingespielt/)
  assert.equal((await call(['users'])).lines.length, 1)
  assert.ok((await readFile(join(config.data, 'headland.db.vorher'))).length > 0)
  assert.equal(await readFile(join(config.data, 'brand/logo'), 'utf8'), 'mein Logo')
  await assert.rejects(call(['restore'], Buffer.from('nichts')))
  assert.equal((await call(['users'])).lines.length, 1)
})

test('Unbekannte Befehle verweisen auf die Hilfe', async () => {
  await assert.rejects(call(['tanzen']), /Den Befehl tanzen gibt es nicht/)
  assert.equal((await call(['help'])).lines.length, 7)
  assert.match((await call(['version'])).data.toString(), /^\d+\.\d+\.\d+\n$/)
})
