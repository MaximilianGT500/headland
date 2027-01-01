import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { JAVA_VERSIONS, SOFTWARE } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { ServerSettings } from '../shared/types.ts'
import { filesBelow } from './backups.ts'
import type { Config } from './config.ts'
import type { Databases } from './databases.ts'
import type { Database } from './db.ts'
import { Refusal } from './errors.ts'
import { settingsInput, taskInput } from './input.ts'
import type { Live } from './live.ts'
import { defaults, isUp, type Servers, type Stored } from './servers.ts'
import { tarEntries, tarParts, writeEntryIn, type TarFile } from './tar.ts'
import type { Tasks } from './tasks.ts'

const TABLES = {
  tasks: ['id', 'server_id', 'record', 'ran_at', 'result'],
  players: ['server_id', 'uuid', 'name', 'first_at', 'last_at', 'seconds', 'ip'],
  visits: ['server_id', 'uuid', 'joined_at', 'left_at'],
  events: ['server_id', 'at', 'kind', 'player', 'text'],
  metrics: ['server_id', 'at', 'cpu', 'used', 'tick', 'players'],
  places: ['id', 'server_id', 'title', 'color', 'world', 'dimension', 'x', 'y', 'z', 'by_name', 'at'],
  rewarded: ['server_id', 'uuid', 'reward', 'mark'],
  polls: ['server_id', 'at', 'record'],
  fetched: ['server_id', 'uuid', 'kit', 'at'],
  remarks: ['id', 'server_id', 'uuid', 'name', 'kind', 'text', 'by_name', 'at', 'until'],
  letters: ['id', 'server_id', 'to_name', 'from_name', 'text', 'at'],
  contests: ['id', 'server_id', 'date_id', 'date_at', 'at', 'record', 'state'],
  dates: ['id', 'server_id', 'record', 'told'],
  requests: ['id', 'server_id', 'name', 'text', 'at', 'state', 'by_name'],
  gates: ['server_id', 'lost', 'ticked', 'door'],
  guests: ['server_id', 'uuid', 'name', 'how', 'by_name', 'at', 'until', 'kept', 'away', 'note', 'seen', 'lost', 'warned', 'gift', 'daily'],
  knocks: ['server_id', 'name', 'uuid', 'count', 'first_at', 'last_at', 'quiet'],
  queue: ['id', 'server_id', 'name', 'how', 'by_name', 'at', 'wish'],
  gatelog: ['server_id', 'at', 'what', 'name', 'how', 'by_name'],
  backups: ['id', 'server_id', 'at', 'note', 'reason', 'size', 'added', 'files', 'kept', 'checked_at', 'damaged', 'away_at'],
} as const
type Table = keyof typeof TABLES
const ALL = Object.keys(TABLES) as Table[]
const LETTER = 'headland.json'

export interface Letter {
  stored: Stored
  saved: number
  dropped: string[]
  tables: Record<Table, Record<string, string | number | null>[]>
}

const MOST_LETTER = 256 * 1024 * 1024
const ID = /^[a-z0-9]{8}$/
const PAPER = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/
const strange = () => new Refusal(400, m`Das ist kein Server von Headland`)
const textOr = <T>(value: unknown, other: T) => (typeof value === 'string' ? value.slice(0, 200) : other)

function soundSettings(name: string, wish: Partial<ServerSettings>): ServerSettings {
  const base = defaults(name, 25565, 2048)
  const tried: Record<string, unknown> = { ...base, ...wish }
  for (;;) {
    const found = settingsInput.safeParse(tried)
    if (found.success) return found.data
    for (const { path } of found.error.issues) {
      const key = String(path[0]) as keyof ServerSettings
      if (tried[key] === base[key]) return base
      tried[key] = base[key]
    }
  }
}

function isSound(table: Table, row: Record<string, unknown>): boolean {
  if (table === 'backups') return PAPER.test(String(row.id))
  if (typeof row.record !== 'string') return true
  try {
    const record: unknown = JSON.parse(row.record)
    return table !== 'tasks' || taskInput.safeParse(record).success
  } catch {
    return false
  }
}

export function letterIn(text: string): Letter {
  const { stored, saved, dropped, tables } = JSON.parse(text) as Partial<Letter>
  if (!stored || !ID.test(stored.id) || !SOFTWARE.includes(stored.software) || typeof tables !== 'object') throw strange()
  const name = textOr(stored.name, '').trim().slice(0, 60) || stored.id
  return {
    stored: {
      ...stored,
      name,
      createdAt: Number.isSafeInteger(stored.createdAt) ? stored.createdAt : Date.now(),
      version: textOr(stored.version, ''),
      loader: textOr(stored.loader, null),
      build: textOr(stored.build, null),
      java: JAVA_VERSIONS.find((java) => java === stored.java) ?? 21,
      ready: stored.ready === true,
      settings: soundSettings(name, stored.settings),
      proxy: null,
      far: [],
    },
    saved: Number.isSafeInteger(saved) ? saved! : 0,
    dropped: Array.isArray(dropped) ? dropped.filter((id) => PAPER.test(id)) : [],
    tables: Object.fromEntries(
      ALL.map((table) => {
        const rows: unknown = tables?.[table]
        const found = Array.isArray(rows) ? (rows as Record<string, string | number | null>[]).filter((row) => isSound(table, row)) : []
        return [table, found.map((row) => ('server_id' in row ? { ...row, server_id: stored.id } : row))]
      }),
    ) as Letter['tables'],
  }
}

export type Bundles = ReturnType<typeof createBundles>

export function createBundles({
  config,
  databases,
  db,
  live,
  servers,
  tasks,
}: {
  config: Config
  databases: Databases
  db: Database
  live: Live
  servers: Servers
  tasks: Tasks
}) {
  const placesOf = (id: string) => ({ server: servers.folderOf(id), backups: join(config.folders.backups, id) })
  const letterOf = (id: string, wanted: readonly Table[] = ALL): Letter => ({
    stored: servers.need(id).stored,
    saved: db.readSetting<number>(`stored:${id}`) ?? 0,
    dropped: db.readSetting<string[]>(`dropped:${id}`) ?? [],
    tables: Object.fromEntries(
      ALL.map((table) => [
        table,
        wanted.includes(table) ? db.all(`SELECT ${TABLES[table].join(', ')} FROM ${table} WHERE server_id = ?`, id) : [],
      ]),
    ) as Letter['tables'],
  })
  const settle = ({ stored, tables, saved, dropped }: Letter) => {
    const { settings } = stored
    if (servers.portTaken(settings.port, 'tcp', null)) settings.port = servers.freePort()
    settings.extraPorts = settings.extraPorts.filter(({ port, protocol }) => !servers.portTaken(port, protocol, null))
    stored.wanted = 'down'
    const unit = servers.adopt(stored)
    db.tx(() => {
      for (const table of ALL)
        for (const row of tables[table] ?? [])
          db.run(
            `INSERT INTO ${table} (${TABLES[table].join(', ')}) VALUES (${TABLES[table].map(() => '?').join(', ')})`,
            ...TABLES[table].map((column) => (column === 'server_id' ? stored.id : (row[column] ?? null))),
          )
    })
    if (saved) db.writeSetting(`stored:${stored.id}`, saved)
    if (dropped.length > 0) db.writeSetting(`dropped:${stored.id}`, dropped)
    return unit
  }

  return {
    letterOf,
    settle,
    async pack(id: string) {
      const unit = servers.need(id)
      const { stored } = unit
      if (isUp(unit.state) || unit.state === 'sleeping' || unit.state === 'closed')
        throw new Refusal(409, m`Stopp den Server, bevor er umzieht`)
      if (unit.state === 'moving' || unit.state === 'installing') throw new Refusal(409, m`Der Server ist gerade beschäftigt`)
      const mates = [...servers.units.values()].filter(({ stored: other }) => other.proxy === id)
      if (stored.proxy || mates.length > 0 || (stored.far ?? []).length > 0)
        throw new Refusal(409, m`Nimm den Server zuerst aus dem Netzwerk`)
      const places = placesOf(id)
      await databases.pack(id, places.server)
      const letter = letterOf(id)
      const parts = await Promise.all(
        Object.entries(places).map(async ([area, folder]) => ({ area, folder, ...(await filesBelow(folder)) })),
      )
      const [locked] = parts.flatMap((part) => part.locked)
      if (locked !== undefined) {
        await databases.clear(places.server)
        throw new Refusal(409, m`${locked} lässt sich nicht lesen`)
      }
      const size = parts.flatMap(({ files }) => files).reduce((sum, file) => sum + file.size, 0)
      const before = unit.state
      const files = async function* (): AsyncGenerator<TarFile> {
        yield { name: LETTER, at: Date.now(), from: Buffer.from(JSON.stringify(letter)) }
        for (const { area, folder, files: list, folders } of parts) {
          for (const path of folders) yield { name: `${area}/${path}`, at: Date.now() }
          for (const file of list) yield { name: `${area}/${file.path}`, at: file.at, from: file.path, root: folder }
        }
      }
      const body = async function* () {
        servers.setState(unit, 'moving')
        try {
          yield* tarParts(files())
        } finally {
          if (unit.state === 'moving') servers.setState(unit, before)
          await databases.clear(places.server)
        }
      }
      return { size, body: body() }
    },

    async unpack(source: AsyncIterable<Buffer>): Promise<string> {
      let letter: Letter | null = null
      const fresh: string[] = []
      try {
        for await (const entry of tarEntries(source, true)) {
          if (!letter) {
            if (entry.name !== LETTER || entry.size > MOST_LETTER) throw strange()
            const parts: Buffer[] = []
            for await (const part of entry.body()) parts.push(part)
            const found = letterIn(Buffer.concat(parts).toString('utf8'))
            if (servers.units.has(found.stored.id)) throw new Refusal(409, m`Diesen Server gibt es dort schon`)
            for (const place of Object.values(placesOf(found.stored.id))) {
              if (!existsSync(place)) fresh.push(place)
              await mkdir(place, { recursive: true })
            }
            letter = found
            continue
          }
          const [area, ...path] = entry.name.split('/')
          const place = placesOf(letter.stored.id)[area as 'server' | 'backups']
          if (place && path.length > 0) await writeEntryIn(entry, place, join(...path))
        }
        if (!letter) throw strange()
        const { id } = letter.stored
        settle(letter)
        await databases.unpack(id, placesOf(id).server)
        tasks.load(id)
        live.changed('servers')
        return id
      } catch (error) {
        if (letter && servers.units.has(letter.stored.id)) await servers.remove(letter.stored.id, true)
        else for (const place of fresh) await rm(place, { recursive: true, force: true })
        throw error
      }
    },
  }
}
