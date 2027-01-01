import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { zstdCompress, zstdDecompress } from 'node:zlib'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { inner, m, packText, unpackText, type Text } from '../shared/speech.ts'
import type { Backup, BackupReason, BackupsState, Version } from '../shared/types.ts'
import { BLOCK, readBlock, type StoredFile } from './blocks.ts'
import type { Config } from './config.ts'
import type { Databases } from './databases.ts'
import type { Database } from './db.ts'
import { missing, textOf, Refusal } from './errors.ts'
import { removeIn, within } from './fence.ts'
import type { JobControl, Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import type { Pool } from './pool.ts'
import { isUp, type Servers, type Unit } from './servers.ts'
import { inParallel } from './web.ts'
import { zipParts, type Packing } from './zip.ts'

const compress = promisify(zstdCompress)
const decompress = promisify(zstdDecompress)
const RECENT = 3
const MOST_PAPER = 512 * 1024 * 1024
const MOST_FILE = 1024 * 1024 * 1024
const PAPER = /^([\da-f-]{36})\.json\.zst(?:\.neu)?$/
const SHOWN = 3
const NEVER = ['logs', 'crash-reports', 'debug', 'cache', '.cache', '.headland-neu', 'server.properties.neu']
const NEVER_NAMES = /(?:^|\/)(?:session\.lock|\.console_history|[^/]*\.headland-neu|[^/]*\.neu)$/

interface Manifest {
  version: 1
  files: StoredFile[]
  folders: string[]
}

interface Row {
  id: string
  at: number
  note: string
  reason: BackupReason
  size: number
  added: number
  files: number
  kept: number
  checked_at: number | null
  damaged: number
  away_at: number | null
}

const dateOf = (at: number) => {
  const day = new Date(at)
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}
const listed = (names: string[]) => `${names.slice(0, SHOWN).join(', ')}${names.length > SHOWN ? ' …' : ''}`

export type Backups = ReturnType<typeof createBackups>

function matcher(rule: string): (path: string) => boolean {
  if (!/[*?]/.test(rule)) return (path) => path === rule || path.startsWith(`${rule}/`)
  const tokens = rule.match(/\*\*|[^]/g)!
  const last = tokens.length
  const reach = (states: boolean[]) => {
    for (let at = 0; at < last; at++) if (states[at] && tokens[at]!.startsWith('*')) states[at + 1] = true
    return states
  }
  const none = () => new Array<boolean>(last + 1).fill(false)
  const first = reach(none().with(0, true))
  return (path) => {
    let states = first
    for (let at = 0; at < path.length; at++) {
      const letter = path[at]!
      if (letter === '/' && states[last]) return true
      const next = none()
      let alive = false
      for (let place = 0; place < last; place++) {
        if (!states[place]) continue
        const token = tokens[place]!
        if (token === '**' || (token === '*' && letter !== '/')) next[place] = alive = true
        else if (token === '?' ? letter !== '/' : token === letter) next[place + 1] = alive = true
      }
      if (!alive) return false
      states = reach(next)
    }
    return states[last]!
  }
}

export function skipper(patterns: string): (path: string) => boolean {
  const rules = [...NEVER, ...patterns.split(/[\n,]/)]
    .map((entry) =>
      entry
        .trim()
        .replace(/^\.?\//, '')
        .replace(/\/$/, ''),
    )
    .filter(Boolean)
    .map(matcher)
  return (path) => NEVER_NAMES.test(path) || rules.some((rule) => rule(path))
}

const isInside = (path: unknown) =>
  typeof path === 'string' && !path.includes('\0') && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')

function manifestIn(data: Buffer): Manifest {
  const { files, folders } = JSON.parse(data.toString('utf8')) as Manifest
  const sound =
    Array.isArray(files) &&
    Array.isArray(folders) &&
    folders.every(isInside) &&
    files.every(
      ({ path, size, at, mode, blocks }) =>
        isInside(path) &&
        [size, at, mode].every(Number.isFinite) &&
        Array.isArray(blocks) &&
        blocks.every((block) => typeof block === 'string' && /^[\da-f]{64}$/.test(block)),
    )
  if (!sound) throw new Refusal(409, m`Das Verzeichnis dieses Backups ist beschädigt`)
  return { version: 1, files, folders }
}
const unfold = async (paper: Buffer) => manifestIn(await decompress(paper, { maxOutputLength: MOST_PAPER }))

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code
const isGone = (error: unknown) => codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR'

export async function filesBelow(root: string, skip: (path: string) => boolean = () => false, start = '') {
  const files: { path: string; size: number; at: number }[] = []
  const folders: string[] = []
  const locked: string[] = []
  const look = (folder: string) =>
    within(
      root,
      join(start, folder, '.halt'),
      async (halt) => {
        const here = dirname(halt)
        await inParallel(await readdir(here, { withFileTypes: true }), 16, async (entry) => {
          const path = folder ? `${folder}/${entry.name}` : entry.name
          if (skip(path)) return
          if (entry.isDirectory()) return void folders.push(path)
          if (!entry.isFile()) return
          const info = await lstat(join(here, entry.name)).catch((error: unknown) => void (isGone(error) || locked.push(path)))
          if (info?.isFile()) files.push({ path, size: info.size, at: Math.round(info.mtimeMs) })
        })
      },
      { link: true },
    ).catch((error: unknown) => void (isGone(error) || locked.push(folder)))
  await look('')
  for (let done = 0; done < folders.length;) {
    const wave = folders.slice(done)
    done = folders.length
    await inParallel(wave, 8, look)
  }
  return { files, folders, locked }
}

export function expired(backups: Pick<Backup, 'id' | 'at' | 'kept'>[], rules: { last: number; daily: number; weekly: number }): string[] {
  const newest = backups.toSorted((a, b) => b.at - a.at)
  const keep = new Set(newest.slice(0, Math.max(1, rules.last)).map(({ id }) => id))
  const spread = (count: number, slot: (at: number) => string) => {
    const seen = new Set<string>()
    for (const { id, at } of newest) {
      const name = slot(at)
      if (seen.has(name)) continue
      if (seen.size >= count) break
      seen.add(name)
      keep.add(id)
    }
  }
  const dayOf = (at: number) => new Date(at).toDateString()
  spread(rules.daily, dayOf)
  spread(rules.weekly, (at) => {
    const day = new Date(at)
    day.setDate(day.getDate() - ((day.getDay() + 6) % 7))
    return day.toDateString()
  })
  return newest.filter(({ id, kept }) => !kept && !keep.has(id)).map(({ id }) => id)
}

export function createBackups(tools: {
  config: Config
  db: Database
  databases: Databases
  jobs: Jobs
  live: Live
  pool: Pool
  servers: Servers
}) {
  const { config, databases, db, jobs, live, pool, servers } = tools
  const listeners: ((unit: Unit, problem: Text | null, backup: Backup | null) => void)[] = []
  let heal: ((server: string, blocks: string[]) => Promise<void>) | null = null
  const rootOf = (server: string) => join(config.folders.backups, server)
  const storeOf = (server: string) => join(rootOf(server), 'blocks')
  const manifestOf = (server: string, id: string) => join(rootOf(server), `${id}.json.zst`)

  const read = async (server: string, id: string): Promise<Manifest> => {
    const packed = await readFile(manifestOf(server, id)).catch(() => null)
    if (!packed) throw new Refusal(404, m`Die Dateien zu diesem Backup fehlen`)
    return unfold(packed)
  }
  const recent = new Map<string, Promise<Manifest>>()
  const readAgain = (server: string, id: string): Promise<Manifest> => {
    const key = `${server}/${id}`
    const known = recent.get(key) ?? read(server, id)
    recent.delete(key)
    recent.set(key, known)
    known.catch(() => recent.delete(key))
    if (recent.size > RECENT) recent.delete(recent.keys().next().value!)
    return known
  }
  const toBackup = (row: Row): Backup => ({
    id: row.id,
    at: row.at,
    note: unpackText(row.note),
    reason: row.reason,
    size: row.size,
    added: row.added,
    files: row.files,
    kept: row.kept === 1,
    checkedAt: row.checked_at,
    damaged: row.damaged === 1,
    awayAt: row.away_at,
  })
  const rows = (server: string) => db.all<Row>('SELECT * FROM backups WHERE server_id = ? ORDER BY at DESC', server)
  const find = (server: string, id: string) => {
    const row = db.get<Row>('SELECT * FROM backups WHERE server_id = ? AND id = ?', server, id)
    if (!row) throw missing(m`Dieses Backup`)
    return row
  }

  const blocksOf = async (server: string, id: string) => [...new Set((await read(server, id)).files.flatMap((file) => file.blocks))]

  const seat = (root: string, folder: string) =>
    within(
      root,
      folder,
      async (place) => {
        const now = await lstat(place).catch(() => null)
        if (now?.isDirectory()) return
        if (now) await rm(place, { force: true })
        await mkdir(place)
      },
      { link: true, make: true },
    )

  const lay = async (server: string, files: StoredFile[], folders: string[], job: JobControl, since = 0) => {
    const root = servers.folderOf(server)
    const store = storeOf(server)
    await mkdir(root, { recursive: true })
    for (const folder of folders.toSorted()) await seat(root, folder)
    const total = files.reduce((sum, { size }) => sum + size, 0)
    let done = 0
    let problem: Text = ''
    const put = async (wanted: StoredFile[]) => {
      const left: StoredFile[] = []
      await inParallel(wanted, pool.width * 2, async (file) => {
        await pool.run('restoreFile', store, root, file, since).then(
          () => void (done += file.size),
          (error: unknown) => {
            problem = textOf(error)
            left.push(file)
          },
        )
        job.step(m`Dateien werden zurückgeholt`, total > 0 ? done / total : null)
      })
      return left
    }
    let left = await put(files)
    if (left.length > 0 && heal) {
      const wrong = await pool.run('checkBlocks', store, [...new Set(left.flatMap(({ blocks }) => blocks))])
      if (wrong.length > 0) {
        job.step(m`Beschädigte Blöcke kommen aus der Fernsicherung`)
        await heal(server, wrong).catch((error: unknown) => void (problem = textOf(error)))
        left = await put(left)
      }
    }
    if (!left.some(({ path }) => path.startsWith(`${databases.papers}/`))) await databases.unpack(server, root, job)
    if (left.length > 0) {
      const names = left.map(({ path }) => path)
      throw new Refusal(409, m`Nicht alles ließ sich zurückholen. Es fehlt: ${listed(names)}. ${inner(problem)}`)
    }
  }

  const measure = async (server: string) => {
    const { files } = await filesBelow(rootOf(server))
    db.writeSetting(
      `stored:${server}`,
      files.reduce((sum, { size }) => sum + size, 0),
    )
  }

  const dropped = (server: string) => db.readSetting<string[]>(`dropped:${server}`) ?? []

  const sweep = async (server: string) => {
    const own = rows(server)
    const used = new Set<string>()
    for (const { id } of own) {
      const manifest = await read(server, id).catch(() => null)
      if (!manifest) return void db.run('UPDATE backups SET damaged = 1 WHERE server_id = ? AND id = ?', server, id)
      for (const file of manifest.files) for (const block of file.blocks) used.add(block)
    }
    for (const name of await readdir(rootOf(server)).catch(() => [] as string[])) {
      const id = PAPER.exec(name)?.[1]
      if (id && (name.endsWith('.neu') || !own.some((row) => row.id === id))) await rm(join(rootOf(server), name), { force: true })
    }
    const store = storeOf(server)
    for (const shelf of await readdir(store).catch(() => [] as string[]))
      await inParallel(await readdir(join(store, shelf)), 16, async (name) => {
        if (!used.has(shelf + name)) await rm(join(store, shelf, name), { force: true })
      })
  }

  const drop = async (server: string, ids: string[]) => {
    if (ids.length === 0) return
    const sent = rows(server).filter((row) => ids.includes(row.id) && row.away_at !== null)
    if (sent.length > 0) db.writeSetting(`dropped:${server}`, [...dropped(server), ...sent.map(({ id }) => id)])
    for (const id of ids) {
      db.run('DELETE FROM backups WHERE server_id = ? AND id = ?', server, id)
      await rm(manifestOf(server, id), { force: true })
    }
    await sweep(server)
  }

  const wake = async (unit: Unit) => {
    const { id } = unit.stored
    if (unit.state !== 'running') return
    await servers.ask(id, 'save-on', /^Automatic saving is now enabled|^Saving is already turned on/)
    db.writeSetting(`calm:${id}`, false)
  }
  const rouse = (unit: Unit) => {
    if (db.readSetting<boolean>(`calm:${unit.stored.id}`) && !jobs.of(unit.stored.id)) void wake(unit).catch(() => undefined)
  }

  const calm = async <T>(unit: Unit, work: () => Promise<T>): Promise<T> => {
    const { id, software } = unit.stored
    if (unit.state !== 'running' || SOFTWARE_INFO[software].proxy) return work()
    db.writeSetting(`calm:${id}`, true)
    await servers.ask(id, 'save-off', /^Automatic saving is now disabled|^Saving is already turned off/)
    try {
      await servers.ask(id, 'save-all flush', /^Saving the game|^Saved the game/, /^Saved the game/, 90_000)
      return await work()
    } finally {
      await wake(unit)
    }
  }

  const noteOf = (note: Text, lacking: Text | null, locked: string[]): Text => {
    const first = lacking ? (note ? m`${inner(note)}, ohne Datenbanken` : m`Ohne Datenbanken: ${inner(lacking)}`) : note
    if (locked.length === 0) return first
    return first ? m`${inner(first)}, ohne ${listed(locked)}` : m`Nicht lesbar und deshalb nicht dabei: ${listed(locked)}`
  }

  const copy = async (unit: Unit, reason: BackupReason, note: Text, job: JobControl, needed: string | null): Promise<Backup> => {
    const { id: server, settings } = unit.stored
    const root = servers.folderOf(server)
    const store = storeOf(server)
    await mkdir(store, { recursive: true })
    job.step(m`Dateien werden verglichen`)
    const past = rows(server)
    const last = past[0]
    const careful = past.some(({ damaged, checked_at: checkedAt }) => damaged === 1 && (checkedAt ?? 0) >= last!.at)
    const known = last && !careful ? (await read(server, last.id).catch(() => null))?.files : []
    const before = new Map(known?.map((file) => [file.path, file]))
    const skip = skipper(settings.skipInBackup)
    let added = 0
    const report: { lacking: Text | null; locked: string[] } = { lacking: null, locked: [] }
    const manifest = await calm(unit, async (): Promise<Manifest> => {
      if (!skip(databases.papers))
        await databases.pack(server, root, job).catch((error: unknown) => {
          job.signal.throwIfAborted()
          report.lacking = textOf(error)
        })
      const { files, folders, locked } = await filesBelow(root, skip)
      report.locked = locked
      const total = files.reduce((sum, { size }) => sum + size, 0)
      const stored: StoredFile[] = []
      let done = 0
      await inParallel(
        files.toSorted((a, b) => b.size - a.size),
        pool.width * 2,
        async ({ path, size, at }) => {
          job.signal.throwIfAborted()
          const known = before.get(path)
          if (known && known.size === size && known.at === at) stored.push(known)
          else {
            const result = await pool.run('storeFile', store, root, path, careful)
            if (result === 'locked') locked.push(path)
            else if (result !== 'gone') {
              stored.push(result.file)
              added += result.added
            }
          }
          done += size
          job.step(m`Änderungen werden gespeichert`, total > 0 ? done / total : null)
        },
      )
      return { version: 1, files: stored.sort((a, b) => a.path.localeCompare(b.path)), folders: folders.sort() }
    }).finally(() => databases.clear(root))
    const id = randomUUID()
    const packed = await compress(Buffer.from(JSON.stringify(manifest)))
    const target = manifestOf(server, id)
    await writeFile(`${target}.neu`, packed)
    await rename(`${target}.neu`, target)
    db.run(
      'INSERT INTO backups (id, server_id, at, note, reason, size, added, files) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      server,
      Date.now(),
      packText(noteOf(note, report.lacking, report.locked)),
      reason,
      manifest.files.reduce((sum, { size }) => sum + size, 0),
      added + packed.length,
      manifest.files.length,
    )
    job.step(m`Alte Backups werden aufgeräumt`)
    const old = expired(rows(server).map(toBackup), { last: settings.keepLast, daily: settings.keepDaily, weekly: settings.keepWeekly })
    await drop(
      server,
      old.filter((entry) => entry !== needed),
    )
    await measure(server)
    live.changed(`servers/${server}/backups`)
    return toBackup(find(server, id))
  }

  const tellAll = (unit: Unit, problem: Text | null, backup: Backup | null) =>
    listeners.forEach((listener) => listener(unit, problem, backup))

  const make = async (unit: Unit, reason: BackupReason, note: Text, job: JobControl, needed: string | null = null) => {
    try {
      const backup = await copy(unit, reason, note, job, needed)
      tellAll(unit, null, backup)
      return backup
    } catch (error) {
      await sweep(unit.stored.id).catch(() => undefined)
      if (!job.signal.aborted) tellAll(unit, textOf(error), null)
      throw error
    }
  }

  servers.bus.on('ready', rouse)
  servers.bus.on('stopped', (unit) => {
    if (!unit.stored.settings.backupOnStop || unit.then || jobs.of(unit.stored.id)) return
    setImmediate(() => {
      if (isUp(unit.state) || jobs.of(unit.stored.id)) return
      jobs.start(unit.stored.id, m`Backup anlegen`, (job) => make(unit, 'stop', '', job))
    })
  })

  return {
    make,
    onResult: (listener: (typeof listeners)[number]) => void listeners.push(listener),
    list: (server: string): Omit<BackupsState, 'away'> => ({
      backups: rows(server).map(toBackup),
      stored: db.readSetting<number>(`stored:${server}`) ?? 0,
    }),
    start: (server: string, reason: BackupReason, note: Text) =>
      jobs.start(server, m`Backup anlegen`, (job) => make(servers.need(server), reason, note, job)),
    keep(server: string, id: string, kept: boolean) {
      find(server, id)
      db.run('UPDATE backups SET kept = ? WHERE id = ?', kept ? 1 : 0, id)
    },
    remove(server: string, id: string) {
      find(server, id)
      return jobs.start(server, m`Backup löschen`, async () => {
        await drop(server, [id])
        await measure(server)
      })
    },
    check(server: string, id: string) {
      find(server, id)
      return jobs.start(server, m`Backup prüfen`, async (job) => {
        const names = await blocksOf(server, id)
        const parts = Array.from({ length: Math.ceil(names.length / 64) }, (_, index) => names.slice(index * 64, index * 64 + 64))
        let done = 0
        let wrong: string[] = []
        await inParallel(parts, pool.width, async (part) => {
          wrong.push(...(await pool.run('checkBlocks', storeOf(server), part)))
          done += part.length
          job.step(m`Blöcke werden gelesen`, done / names.length)
        })
        if (wrong.length > 0 && heal) {
          job.step(m`Beschädigte Blöcke kommen aus der Fernsicherung`)
          await heal(server, wrong)
          wrong = await pool.run('checkBlocks', storeOf(server), wrong)
        }
        db.run('UPDATE backups SET checked_at = ?, damaged = ? WHERE id = ?', Date.now(), wrong.length > 0 ? 1 : 0, id)
        if (wrong.length > 0)
          throw new Refusal(409, m`${wrong.length} von ${names.length} Blöcken sind beschädigt. Leg ein neues Backup an.`)
      })
    },
    restore(server: string, id: string, only: string[]) {
      const row = find(server, id)
      const unit = servers.need(server)
      if (isUp(unit.state)) throw new Refusal(409, m`Stopp den Server, bevor du ein Backup wiederherstellst`)
      return jobs.start(server, m`Backup wiederherstellen`, async (job) => {
        const manifest = await read(server, id)
        const root = servers.folderOf(server)
        const inside = (path: string) => only.length === 0 || only.some((part) => path === part || path.startsWith(`${part}/`))
        const files = manifest.files.filter(({ path }) => inside(path))
        if (files.length === 0) throw new Refusal(404, m`Davon ist in diesem Backup nichts enthalten`)
        job.step(m`Der jetzige Stand wird gesichert`)
        await make(unit, 'restore', m`Vor dem Stand vom ${{ at: row.at, form: 'moment' }}`, { ...job, step: () => undefined }, id)
        if (isUp(unit.state)) throw new Refusal(409, m`Stopp den Server, bevor du ein Backup wiederherstellst`)
        const wanted = new Set(files.map(({ path }) => path))
        const now = await filesBelow(root, skipper(unit.stored.settings.skipInBackup))
        await inParallel(
          now.files.filter(({ path }) => inside(path) && !wanted.has(path)),
          8,
          ({ path }) => removeIn(root, path),
        )
        await lay(server, files, manifest.folders.filter(inside), job, row.at).finally(() => live.changed(`servers/${server}`))
      })
    },
    async history(server: string, path: string): Promise<Version[]> {
      const list: (Version & { key: string })[] = []
      for (const row of rows(server)) {
        const file = (await read(server, row.id).catch(() => null))?.files.find((entry) => entry.path === path)
        const key = file?.blocks.join() ?? ''
        if (!file || list.at(-1)?.key === key) continue
        list.push({ backup: row.id, at: row.at, changedAt: file.at, size: file.size, key })
      }
      return list.map(({ key: _key, ...version }) => version)
    },
    async file(server: string, id: string, path: string): Promise<{ data: Buffer; at: number } | null> {
      find(server, id)
      const file = (await readAgain(server, id)).files.find((entry) => entry.path === path)
      if (!file) return null
      if (file.blocks.length * BLOCK > MOST_FILE) throw new Refusal(413, m`${path} ist zu groß`)
      return { data: Buffer.concat(file.blocks.map((block) => readBlock(storeOf(server), block))), at: file.at }
    },
    async contents(server: string, id: string) {
      find(server, id)
      const sizes = new Map<string, { size: number; folder: boolean }>()
      for (const { path, size } of (await read(server, id)).files) {
        const top = path.split('/')[0]!
        const entry = sizes.get(top) ?? { size: 0, folder: path.includes('/') }
        entry.size += size
        sizes.set(top, entry)
      }
      return [...sizes]
        .map(([name, entry]) => ({ name, ...entry }))
        .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
    },
    async download(server: string, id: string) {
      const row = find(server, id)
      const manifest = await read(server, id)
      const store = storeOf(server)
      const packings = function* (): Generator<Packing> {
        for (const { path, at, size, blocks } of manifest.files) {
          const from =
            blocks.length < 2
              ? Buffer.concat(blocks.map((block) => readBlock(store, block)))
              : async function* () {
                  for (const block of blocks) yield readBlock(store, block)
                }
          yield { name: path, at, size, from }
        }
      }
      return {
        name: `${servers.need(server).stored.name} ${dateOf(row.at)}.zip`,
        parts: zipParts(packings()),
      }
    },
    measure,

    onDamage: (work: NonNullable<typeof heal>) => void (heal = work),
    unsent: (server: string) => rows(server).filter(({ away_at }) => away_at === null).length > 0 || dropped(server).length > 0,
    known: (server: string) => rows(server).map(({ id, away_at: awayAt }) => ({ id, awayAt })),
    blocksOf,
    paper: (server: string, id: string) => readFile(manifestOf(server, id)),
    async filesIn(server: string, id: string, start: string): Promise<StoredFile[]> {
      find(server, id)
      return (await readAgain(server, id)).files.filter(({ path }) => path.startsWith(start))
    },
    blocksIn: async (paper: Buffer) => [...new Set((await unfold(paper)).files.flatMap(({ blocks }) => blocks))],
    sent: (server: string, id: string) =>
      db.run('UPDATE backups SET away_at = ? WHERE server_id = ? AND id = ?', Date.now(), server, id) > 0,
    unsend: () => void db.run('UPDATE backups SET away_at = NULL'),
    dropped,
    cleared: (server: string, ids: string[]) =>
      db.writeSetting(
        `dropped:${server}`,
        dropped(server).filter((id) => !ids.includes(id)),
      ),
    rouse: () => void [...servers.units.values()].forEach(rouse),
    async unfold(server: string, id: string, job: JobControl) {
      const { files, folders } = await read(server, id)
      await lay(server, files, folders, job)
    },
  }
}
