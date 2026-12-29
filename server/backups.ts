import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { zstdCompress, zstdDecompress } from 'node:zlib'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { inner, m, packText, unpackText, type Text } from '../shared/speech.ts'
import type { Backup, BackupReason, BackupsState, Version } from '../shared/types.ts'
import { readBlock, type StoredFile } from './blocks.ts'
import type { Config } from './config.ts'
import type { Databases } from './databases.ts'
import type { Database } from './db.ts'
import { missing, textOf, Refusal } from './errors.ts'
import type { JobControl, Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import type { Pool } from './pool.ts'
import { isUp, type Servers, type Unit } from './servers.ts'
import { inParallel } from './web.ts'
import { zipParts, type Packing } from './zip.ts'

const compress = promisify(zstdCompress)
const decompress = promisify(zstdDecompress)
const RECENT = 3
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

export type Backups = ReturnType<typeof createBackups>

export function skipper(patterns: string): (path: string) => boolean {
  const rules = [...NEVER, ...patterns.split(/[\n,]/)]
    .map((entry) =>
      entry
        .trim()
        .replace(/^\.?\//, '')
        .replace(/\/$/, ''),
    )
    .filter(Boolean)
    .map(
      (entry) =>
        new RegExp(
          `^${entry
            .replace(/[.+^${}()|[\]\\]/g, '\\$&')
            .replaceAll('**', '\0')
            .replaceAll('*', '[^/]*')
            .replaceAll('?', '[^/]')
            .replaceAll('\0', '.*')}(?:/|$)`,
        ),
    )
  return (path) => NEVER_NAMES.test(path) || rules.some((rule) => rule.test(path))
}

export async function filesBelow(root: string, skip: (path: string) => boolean = () => false) {
  const files: { path: string; size: number; at: number }[] = []
  const folders: string[] = []
  const walk = async (folder: string): Promise<void> => {
    const entries = await readdir(join(root, folder), { withFileTypes: true }).catch(() => [])
    await inParallel(entries, 16, async (entry) => {
      const path = folder ? `${folder}/${entry.name}` : entry.name
      if (skip(path)) return
      if (entry.isDirectory()) {
        folders.push(path)
        await walk(path)
      } else if (entry.isFile()) {
        const info = await stat(join(root, path)).catch(() => null)
        if (info) files.push({ path, size: info.size, at: Math.round(info.mtimeMs) })
      }
    })
  }
  await walk('')
  return { files, folders }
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
    return JSON.parse((await decompress(packed)).toString('utf8')) as Manifest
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

  const lay = async (server: string, files: StoredFile[], folders: string[], job: JobControl) => {
    const root = servers.folderOf(server)
    for (const folder of folders) await mkdir(join(root, folder), { recursive: true })
    const total = files.reduce((sum, { size }) => sum + size, 0)
    let done = 0
    await inParallel(files, pool.width * 2, async (file) => {
      await pool.run('restoreFile', storeOf(server), root, file)
      done += file.size
      job.step(m`Dateien werden zurückgeholt`, total > 0 ? done / total : null)
    })
    await databases.unpack(server, root, job)
  }

  const measure = async (server: string) => {
    const { files } = await filesBelow(rootOf(server))
    db.writeSetting(
      `stored:${server}`,
      files.reduce((sum, { size }) => sum + size, 0),
    )
  }

  const dropped = (server: string) => db.readSetting<string[]>(`dropped:${server}`) ?? []

  const drop = async (server: string, ids: string[]) => {
    if (ids.length === 0) return
    const sent = rows(server).filter((row) => ids.includes(row.id) && row.away_at !== null)
    if (sent.length > 0) db.writeSetting(`dropped:${server}`, [...dropped(server), ...sent.map(({ id }) => id)])
    for (const id of ids) {
      db.run('DELETE FROM backups WHERE server_id = ? AND id = ?', server, id)
      await rm(manifestOf(server, id), { force: true })
    }
    const used = new Set<string>()
    for (const { id } of rows(server)) for (const file of (await read(server, id)).files) for (const block of file.blocks) used.add(block)
    const store = storeOf(server)
    for (const shelf of await readdir(store).catch(() => [] as string[])) {
      const names = await readdir(join(store, shelf))
      await inParallel(names, 16, async (name) => {
        if (!used.has(shelf + name)) await rm(join(store, shelf, name), { force: true })
      })
    }
  }

  const calm = async <T>(unit: Unit, work: () => Promise<T>): Promise<T> => {
    const { id, software } = unit.stored
    if (unit.state !== 'running' || SOFTWARE_INFO[software].proxy) return work()
    await servers.ask(id, 'save-off', /^Automatic saving is now disabled|^Saving is already turned off/)
    try {
      await servers.ask(id, 'save-all flush', /^Saving the game|^Saved the game/, /^Saved the game/, 90_000)
      return await work()
    } finally {
      if (unit.state === 'running') await servers.ask(id, 'save-on', /^Automatic saving is now enabled|^Saving is already turned on/)
    }
  }

  const copy = async (unit: Unit, reason: BackupReason, note: Text, job: JobControl, needed: string | null): Promise<Backup> => {
    const { id: server, settings } = unit.stored
    const root = servers.folderOf(server)
    const store = storeOf(server)
    await mkdir(store, { recursive: true })
    job.step(m`Dateien werden verglichen`)
    const last = rows(server)[0]
    const before = new Map(last ? (await read(server, last.id).catch(() => null))?.files.map((file) => [file.path, file]) : [])
    const skip = skipper(settings.skipInBackup)
    let added = 0
    const report: { lacking: Text | null } = { lacking: null }
    const manifest = await calm(unit, async (): Promise<Manifest> => {
      if (!skip(databases.papers))
        await databases.pack(server, root, job).catch((error: unknown) => {
          job.signal.throwIfAborted()
          report.lacking = textOf(error)
        })
      const { files, folders } = await filesBelow(root, skip)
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
            const result = await pool.run('storeFile', store, root, path)
            if (result) {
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
      packText(report.lacking ? (note ? m`${inner(note)}, ohne Datenbanken` : m`Ohne Datenbanken: ${inner(report.lacking)}`) : note),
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
      if (!job.signal.aborted) tellAll(unit, textOf(error), null)
      throw error
    }
  }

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
        job.step(m`Der jetzige Stand wird gesichert`)
        await make(unit, 'restore', m`Vor dem Stand vom ${{ at: row.at, form: 'moment' }}`, { ...job, step: () => undefined }, id)
        const files = manifest.files.filter(({ path }) => inside(path))
        if (files.length === 0) throw new Refusal(404, m`Davon ist in diesem Backup nichts enthalten`)
        const wanted = new Set(files.map(({ path }) => path))
        const now = await filesBelow(root, skipper(unit.stored.settings.skipInBackup))
        for (const { path } of now.files) if (inside(path) && !wanted.has(path)) await rm(join(root, path), { force: true })
        await lay(server, files, manifest.folders.filter(inside), job)
        live.changed(`servers/${server}`)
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
      const file = (await read(server, id)).files.find((entry) => entry.path === path)
      if (!file) return null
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
        name: `${servers.need(server).stored.name} ${new Date(row.at).toISOString().slice(0, 10)}.zip`,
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
    async blocksIn(paper: Buffer) {
      const { files, folders } = JSON.parse((await decompress(paper)).toString('utf8')) as Manifest
      const outside = (path: string) => /(?:^|\/)\.\.(?:\/|$)|^\/|\0/.test(path)
      if (files.some(({ path, blocks }) => outside(path) || blocks.some((block) => !/^[\da-f]{64}$/.test(block))) || folders.some(outside))
        throw new Refusal(409, m`Das Verzeichnis dieses Backups ist beschädigt`)
      return [...new Set(files.flatMap(({ blocks }) => blocks))]
    },
    sent: (server: string, id: string) =>
      db.run('UPDATE backups SET away_at = ? WHERE server_id = ? AND id = ?', Date.now(), server, id) > 0,
    unsend: () => void db.run('UPDATE backups SET away_at = NULL'),
    dropped,
    cleared: (server: string, ids: string[]) =>
      db.writeSetting(
        `dropped:${server}`,
        dropped(server).filter((id) => !ids.includes(id)),
      ),
    async unfold(server: string, id: string, job: JobControl) {
      const { files, folders } = await read(server, id)
      await lay(server, files, folders, job)
    },
  }
}
