import { randomInt } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable, type Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { backup, DatabaseSync } from 'node:sqlite'
import { createGunzip, createGzip } from 'node:zlib'
import { ZodError } from 'zod'
import { inner, isLanguage, m, type Text } from '../shared/speech.ts'
import { createAudit } from './audit.ts'
import { hashPassword } from './auth.ts'
import { makeFolders, readConfig, type Config } from './config.ts'
import { openDatabase, type Database } from './db.ts'
import { reasonOf, Refusal } from './errors.ts'
import { problemsOf } from './input.ts'
import { stepDown } from './owner.ts'
import { inOwn, setOwnLanguage } from './speech.ts'
import { BRAND_FILES } from '../shared/look.ts'
import { tarEntries, tarParts, writeEntry } from './tar.ts'

const FILE = 'headland.db'
const BESIDE = ['sftp.key', 'database/key/root', ...BRAND_FILES.map((name) => `brand/${name}`)]
const LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'

export interface Streams {
  input: Readable
  output: Writable
  say: (text: Text) => void
}

const fileOf = (config: Config) => join(config.data, FILE)

async function withDatabase<T>(config: Config, work: (db: Database) => Promise<T> | T): Promise<T> {
  if (!existsSync(fileOf(config))) throw new Refusal(404, m`In ${config.data} liegt noch keine Datenbank. Starte Headland zuerst.`)
  const db = openDatabase(fileOf(config))
  const language = db.readSetting<string>('language')
  if (isLanguage(language)) setOwnLanguage(language)
  try {
    return await work(db)
  } finally {
    db.close()
  }
}

async function showCode(config: Config, { output }: Streams) {
  const code = await withDatabase(config, (db) => db.readSetting<string>('setupCode'))
  if (!code)
    throw new Refusal(409, m`Headland ist schon eingerichtet. Ein vergessenes Passwort setzt du zurück mit: ${'headland password <name>'}`)
  output.write(`${code}\n`)
}

const listUsers = (config: Config, { say }: Streams) =>
  withDatabase(config, (db) => {
    const rows = db.all<{ name: string; admin: number; totp: string | null; seen_at: number | null }>('SELECT * FROM users ORDER BY name')
    const width = Math.max(0, ...rows.map(({ name }) => name.length))
    for (const { name, admin, totp, seen_at: seenAt } of rows)
      say(
        m`${name.padEnd(width)}  ${inner(admin ? m`Administrator` : m`Person`)}, ${inner(totp ? m`mit zweitem Faktor` : m`ohne zweiten Faktor`)}, ${inner(seenAt ? m`zuletzt ${{ at: seenAt, form: 'moment' }}` : m`noch nie angemeldet`)}`,
      )
  })

async function resetPassword(config: Config, { say }: Streams, name = '') {
  if (!name) throw new Refusal(400, m`Nenn die Person, zum Beispiel: ${'headland password emi'}`)
  const next = Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-')
  const password = await hashPassword(next)
  const found = await withDatabase(config, (db) => {
    const row = db.get<{ id: string; name: string }>('SELECT id, name FROM users WHERE name = ?', name)
    if (!row) throw new Refusal(404, m`Eine Person namens „${name}“ gibt es nicht. Alle zeigt: ${'headland users'}`)
    db.tx(() => {
      db.run('UPDATE users SET password = ?, totp = NULL, blocked = 0 WHERE id = ?', password, row.id)
      db.run('DELETE FROM recovery WHERE user_id = ?', row.id)
      db.run('DELETE FROM sessions WHERE user_id = ?', row.id)
    })
    const detail = m`${row.name}`
    createAudit(db, () => null).write({ user: 'headland password', ip: '', server: null, action: m`Passwort zurückgesetzt`, detail })
    return row.name
  })
  say(m`Neues Passwort für ${found}: ${next}`)
  say(m`Der zweite Faktor ist aus, und alle Geräte sind abgemeldet. Setz unter Konto gleich ein eigenes Passwort.`)
}

async function inTemp<T>(config: Config, work: (folder: string) => Promise<T>): Promise<T> {
  makeFolders(config)
  const folder = await mkdtemp(join(config.folders.temp, 'sicherung-'))
  try {
    return await work(folder)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

const save = (config: Config, { output }: Streams) =>
  inTemp(config, async (folder) => {
    const copy = join(folder, FILE)
    const source = await withDatabase(config, () => new DatabaseSync(fileOf(config), { readOnly: true }))
    await backup(source, copy).finally(() => source.close())
    const at = Date.now()
    const files = [{ name: FILE, at, from: copy }, ...BESIDE.map((name) => ({ name, at, from: join(config.data, name) }))]
    await pipeline(Readable.from(tarParts(files)), createGzip(), output, { end: false })
  })

const bringBack = (config: Config, { input, say }: Streams) =>
  inTemp(config, async (folder) => {
    const wanted = new Set([FILE, ...BESIDE])
    const found: string[] = []
    const plain = input.pipe(createGunzip())
    input.on('error', (error) => plain.destroy(error))
    for await (const entry of tarEntries(plain)) {
      if (!wanted.has(entry.name) || entry.folder) continue
      await writeEntry(entry, join(folder, entry.name))
      found.push(entry.name)
    }
    if (!found.includes(FILE)) throw new Refusal(400, m`Das ist keine Sicherung von Headland`)
    openDatabase(join(folder, FILE)).close()
    const now = fileOf(config)
    for (const ending of ['-wal', '-shm']) await rm(`${now}.vorher${ending}`, { force: true })
    if (existsSync(now)) await rename(now, `${now}.vorher`)
    if (existsSync(`${now}-wal`)) await rename(`${now}-wal`, `${now}.vorher-wal`)
    await rm(`${now}-shm`, { force: true })
    for (const name of found) await mkdir(dirname(join(config.data, name)), { recursive: true })
    for (const name of found) await rename(join(folder, name), join(config.data, name))
    say(m`Die Sicherung ist eingespielt. Der Stand davor liegt daneben als ${`${FILE}.vorher`}.`)
  })

const showContact = (config: Config, { output }: Streams) =>
  withDatabase(config, (db) => void output.write(`${db.readSetting<number>('contact') ?? 0} ${db.readSetting<string>('name') ?? ''}\n`))

const help = ({ say }: Streams) => {
  const rows: [string, Text][] = [
    ['code', m`Code zum Einrichten`],
    ['users', m`Alle Personen zeigen`],
    ['password <name>', m`Ein vergessenes Passwort zurücksetzen`],
    ['backup > datei.tar.gz', m`Personen, Einstellungen und Verlauf sichern, ohne Welten`],
    ['restore < datei.tar.gz', m`Eine Sicherung einspielen, Headland muss dafür aus sein`],
    ['contact', m`Wann sich das Panel zuletzt bei diesem Node gemeldet hat`],
    ['version', m`Version zeigen`],
  ]
  for (const [command, text] of rows) say(m`${`headland ${command}`.padEnd(34)}${inner(text)}`)
}

export async function run(config: Config, [command = 'help', ...words]: string[], streams: Streams) {
  switch (command) {
    case 'code':
      return showCode(config, streams)
    case 'users':
      return listUsers(config, streams)
    case 'password':
      return resetPassword(config, streams, words.join(' '))
    case 'backup':
      return save(config, streams)
    case 'restore':
      return bringBack(config, streams)
    case 'contact':
      return showContact(config, streams)
    case 'version':
      return void streams.output.write(`${config.version}\n`)
    case 'help':
      return help(streams)
    default:
      throw new Refusal(404, m`Den Befehl ${command} gibt es nicht. Alle zeigt: ${'headland help'}`)
  }
}

if (import.meta.main) {
  try {
    const config = readConfig(process.env)
    stepDown(config)
    await run(config, process.argv.slice(2), {
      input: process.stdin,
      output: process.stdout,
      say: (text) => void process.stdout.write(`${inOwn(text)}\n`),
    })
  } catch (error) {
    const reason = error instanceof ZodError ? inOwn(Object.values(problemsOf(error))[0] ?? '') : reasonOf(error)
    process.stderr.write(`${reason}\n`)
    process.exitCode = 1
  }
}
