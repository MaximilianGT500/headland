import { createHash } from 'node:crypto'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { SCORE_IDS, SCORES, type ScoreKind } from '../shared/gifts.ts'
import { atLeast, SOFTWARE_INFO } from '../shared/software.ts'
import { m, type Text } from '../shared/speech.ts'
import type { Player, PlayerAction, PlayerProfile, PlayersState, Ranking, Version } from '../shared/types.ts'
import type { Backups } from './backups.ts'
import type { Config } from './config.ts'
import type { Database } from './db.ts'
import { Refusal } from './errors.ts'
import { listIn, readIn, readTextIn, statIn, writeIn } from './fence.ts'
import type { Live } from './live.ts'
import { readItem, readItems } from './items.ts'
import { dig, isCompound, numberIn, readNbt, type Compound } from './nbt.ts'
import { readProperties, writeProperties } from './properties.ts'
import type { Servers } from './servers.ts'
import { inOwn } from './speech.ts'
import { inParallel, type Web } from './web.ts'
import { dimensionName, type Worlds } from './worlds.ts'

const HOUR = 60 * 60 * 1000
const MODES = [m`Überleben`, m`Kreativ`, m`Abenteuer`, m`Zuschauer`]
const ARMOR: Record<string, number> = { feet: 100, legs: 101, chest: 102, head: 103, offhand: -106 }
const STONE = ['stone', 'deepslate', 'granite', 'diorite', 'andesite', 'tuff', 'cobblestone']
const ORES: { ore: string; blocks: string[]; around: string[]; limit: number }[] = [
  { ore: m`Diamanterz`, blocks: ['diamond_ore', 'deepslate_diamond_ore'], around: STONE, limit: 20 },
  { ore: m`Smaragderz`, blocks: ['emerald_ore', 'deepslate_emerald_ore'], around: STONE, limit: 20 },
  {
    ore: m`Antiker Schrott`,
    blocks: ['ancient_debris'],
    around: ['netherrack', 'basalt', 'blackstone', 'soul_sand', 'soul_soil'],
    limit: 20,
  },
]
const ENOUGH_BLOCKS = 100
const GEYSER = 'https://api.geysermc.org/v2/utils/uuid/bedrock_or_java'
const PLACES: Record<number, string> = {
  100: 'armor.feet',
  101: 'armor.legs',
  102: 'armor.chest',
  103: 'armor.head',
  [-106]: 'weapon.offhand',
}
const WANTED_NAME = /^[.*]?\w{1,16}$/

const LISTABLE_NAME = /^\P{Cc}{1,40}$/u
const OFFLINE_UUID = /^[\da-f]{8}-[\da-f]{4}-3/i
const MOST_LIST = 4 * 1024 * 1024
export const MOST_STATS = 4 * 1024 * 1024
const MOST_DATA = 32 * 1024 * 1024

interface Listed {
  uuid: string
  name: string
  reason?: string
}
type Entry = Record<string, unknown>

const isEntry = (value: unknown): value is Entry => typeof value === 'object' && value !== null && !Array.isArray(value)
const nullIfMissing = (error: unknown) => {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
  throw error
}
const peopleIn = (list: Entry[]): Listed[] =>
  list.flatMap(({ uuid, name, reason }) =>
    typeof uuid === 'string' && /^[\w:-]{1,60}$/.test(uuid) && typeof name === 'string' && LISTABLE_NAME.test(name)
      ? [{ uuid, name, ...(typeof reason === 'string' ? { reason: reason.slice(0, 500) } : {}) }]
      : [],
  )
const isNamed = (entry: Entry, name: string) => typeof entry.name === 'string' && entry.name.toLowerCase() === name.toLowerCase()

const isBedrock = (name: string) => /^[.*]/.test(name)
const placeOf = (slot: number, chest: boolean) =>
  chest ? `enderchest.${slot}` : slot < 0 || slot >= 100 ? PLACES[slot] : slot < 9 ? `hotbar.${slot}` : `inventory.${slot - 9}`

export const dashed = (id: string) => (id.includes('-') ? id : id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'))

export function minedOf(mined: Record<string, number>): PlayerProfile['mined'] {
  const sum = (names: string[]) => names.reduce((total, name) => total + (mined[`minecraft:${name}`] ?? 0), 0)
  return ORES.flatMap(({ ore, blocks, around, limit }) => {
    const count = sum(blocks)
    const rock = sum(around)
    if (count === 0 || rock + count < ENOUGH_BLOCKS) return []
    const per = Math.round((count / (rock + count)) * 10000) / 10
    return [{ id: blocks[0]!, ore, count, per, limit, odd: count >= 10 && per > limit }]
  })
}

export function offlineUuid(name: string): string {
  const sum = createHash('md5').update(`OfflinePlayer:${name}`).digest()
  sum[6] = (sum[6]! & 0x0f) | 0x30
  sum[8] = (sum[8]! & 0x3f) | 0x80
  return dashed(sum.toString('hex'))
}

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

function readData(raw: Buffer): Compound | null {
  try {
    return readNbt(raw)
  } catch {
    return null
  }
}

export type Counted = Record<string, Record<string, number>>

export function readStats(raw: Buffer): Counted | null {
  try {
    const { stats } = JSON.parse(raw.toString('utf8')) as Entry
    if (!isEntry(stats)) return null
    return Object.fromEntries(
      Object.entries(stats).flatMap(([group, values]) =>
        isEntry(values) ? [[group, Object.fromEntries(Object.entries(values).filter(([, value]) => Number.isFinite(value)))]] : [],
      ),
    ) as Counted
  } catch {
    return null
  }
}

interface Tally {
  uuid: string
  name: string
  counted: Counted
}

const MOST_RANKED = 3000
const tenths = (value: number) => Math.round(value * 10) / 10
const custom = (counted: Counted, name: string) => counted['minecraft:custom']?.[`minecraft:${name}`] ?? 0
const total = (group: Record<string, number> | undefined) => Object.values(group ?? {}).reduce((sum, value) => sum + value, 0)
const plainly = (value: number): Text => m`${value}`
const RANKS: Record<ScoreKind, { count: (counted: Counted) => number; show: (value: number) => Text; per: number }> = {
  time: {
    count: (counted) => custom(counted, 'play_time') || custom(counted, 'play_one_minute'),
    show: (value) => m`${tenths(value / 72_000)} Stunden`,
    per: 72_000,
  },
  mined: { count: (counted) => total(counted['minecraft:mined']), show: plainly, per: 1 },
  mobs: { count: (counted) => custom(counted, 'mob_kills'), show: plainly, per: 1 },
  way: {
    count: (counted) =>
      Object.entries(counted['minecraft:custom'] ?? {}).reduce((sum, [name, value]) => (name.endsWith('_one_cm') ? sum + value : sum), 0),
    show: (value) => m`${tenths(value / 100_000)} km`,
    per: 100_000,
  },
  crafted: { count: (counted) => total(counted['minecraft:crafted']), show: plainly, per: 1 },
  deaths: { count: (counted) => custom(counted, 'deaths'), show: plainly, per: 1 },
}

export type Players = ReturnType<typeof createPlayers>

export function createPlayers(tools: {
  config: Config
  db: Database
  live: Live
  servers: Servers
  web: Web
  worlds: Worlds
  backups: Backups
}) {
  const { config, db, live, servers, web, worlds, backups } = tools
  const tallies = new Map<string, { until: number; work: Promise<Tally[]> }>()
  const faces = new Map<string, { until: number; work: Promise<string | null> }>()
  const root = (server: string) => servers.folderOf(server)

  const readEntries = async (server: string, file: string): Promise<Entry[] | null> => {
    try {
      const text = await readTextIn(root(server), file, MOST_LIST).catch(nullIfMissing)
      const list = text === null ? [] : (JSON.parse(text) as unknown)
      return Array.isArray(list) ? list.filter(isEntry) : null
    } catch {
      return null
    }
  }
  const readList = async (server: string, file: string) => peopleIn((await readEntries(server, file)) ?? [])
  const changing = new Map<string, Promise<unknown>>()
  const changeList = (server: string, file: string, change: (list: Entry[]) => Entry[]): Promise<void> => {
    const key = `${server}/${file}`
    const work = (changing.get(key) ?? Promise.resolve()).then(async () => {
      const list = await readEntries(server, file)
      if (!list) throw new Refusal(409, m`Die Datei ${file} lässt sich gerade nicht lesen`)
      await writeIn(root(server), file, `${JSON.stringify(change(list), null, 2)}\n`)
    })
    const settled = work.catch(() => undefined)
    changing.set(key, settled)
    void settled.then(() => changing.get(key) === settled && changing.delete(key))
    return work
  }

  const lookUpBedrock = async (name: string): Promise<Listed> => {
    const [prefix, own] = [name.slice(0, 1), name.slice(1)]
    for (const gamertag of new Set([own, own.replaceAll('_', ' ')])) {
      const query = `${encodeURIComponent(prefix + gamertag)}?prefix=${encodeURIComponent(prefix)}`
      const answer = await web.ask(`${GEYSER}/${query}`)
      if (answer.status === 503)
        throw new Refusal(503, m`Geyser kennt ${name} noch nicht. Einmal auf irgendeinem Server mit Geyser beitreten genügt.`, {
          name: m`Diesen Namen kennt Geyser noch nicht`,
        })
      if (answer.status === 200) return { uuid: dashed(((await answer.json()) as { id: string }).id), name }
    }
    throw new Refusal(404, m`Einen Spieler namens ${name} gibt es nicht`, { name: m`Den Namen gibt es nicht` })
  }

  const identityOf = async (server: string): Promise<'mojang' | 'offline' | 'unsure'> => {
    const { proxy, open } = servers.need(server).stored
    if ((await readProperties(root(server)))['online-mode'] !== 'false') return 'mojang'
    if (!proxy) return 'offline'
    if (open) return 'unsure'
    const config = await readTextIn(root(proxy), 'velocity.toml', MOST_LIST).catch(() => '')
    return /^\s*online-mode\s*=\s*false/m.test(config) ? 'offline' : 'mojang'
  }

  const lookUp = async (server: string, name: string): Promise<Listed> => {
    const identity = await identityOf(server)
    const fits = ({ uuid }: Listed) => !uuid.startsWith('offline:') && !(identity === 'mojang' && OFFLINE_UUID.test(uuid))
    const known = db
      .all<Listed>('SELECT uuid, name FROM players WHERE server_id = ? AND name = ? COLLATE NOCASE ORDER BY last_at DESC', server, name)
      .find(fits)
    if (known) return { uuid: known.uuid, name: known.name }
    const cached = (await readList(server, 'usercache.json')).find(
      (entry) => entry.name.toLowerCase() === name.toLowerCase() && fits(entry),
    )
    if (cached) return { uuid: cached.uuid, name: cached.name }
    if (isBedrock(name)) return lookUpBedrock(name)
    if (identity === 'offline') return { uuid: offlineUuid(name), name }
    const found = await web
      .json<{ id: string; name: string }>(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(name)}`)
      .catch((error: unknown) => {
        if (error instanceof Refusal && error.status === 404)
          throw new Refusal(404, m`Einen Spieler namens ${name} gibt es nicht`, { name: m`Den Namen gibt es nicht` })
        throw error
      })
    return { uuid: dashed(found.id), name: found.name }
  }

  const COMMANDS: Record<PlayerAction, (name: string, reason: string) => string> = {
    kick: (name, reason) => `kick ${name} ${reason}`,
    ban: (name, reason) => `ban ${name} ${reason}`,
    unban: (name) => `pardon ${name}`,
    op: (name) => `op ${name}`,
    deop: (name) => `deop ${name}`,
    allow: (name) => `whitelist add ${name}`,
    disallow: (name) => `whitelist remove ${name}`,
    banIp: (name, reason) => `ban-ip ${name} ${reason}`,
    unbanIp: (name) => `pardon-ip ${name}`,
  }
  const LISTS: Partial<Record<PlayerAction, { file: string; on: boolean }>> = {
    ban: { file: 'banned-players.json', on: true },
    unban: { file: 'banned-players.json', on: false },
    op: { file: 'ops.json', on: true },
    deop: { file: 'ops.json', on: false },
    allow: { file: 'whitelist.json', on: true },
    disallow: { file: 'whitelist.json', on: false },
  }

  const namesOf = async (server: string): Promise<Map<string, string>> => {
    const names = new Map(
      db
        .all<{ uuid: string; name: string }>('SELECT uuid, name FROM players WHERE server_id = ?', server)
        .map(({ uuid, name }) => [uuid, name]),
    )
    for (const { uuid, name } of await readList(server, 'usercache.json')) if (!names.has(uuid)) names.set(uuid, name)
    return names
  }

  const tally = (server: string): Promise<Tally[]> => {
    const known = tallies.get(server)
    if (known && known.until > Date.now()) return known.work
    const work = (async () => {
      const stats = relative(root(server), (await worlds.placesOf(server)).stats)
      const names = await namesOf(server)
      const files = (await listIn(root(server), stats).catch(() => []))
        .map(({ name }) => name)
        .filter((file) => names.has(file.slice(0, -5)))
        .slice(0, MOST_RANKED)
      const people: Tally[] = []
      await inParallel(files, 16, async (file) => {
        const uuid = file.slice(0, -5)
        const counted = readStats(await readIn(root(server), join(stats, file), MOST_STATS).catch(() => Buffer.alloc(0)))
        if (counted) people.push({ uuid, name: names.get(uuid)!, counted })
      })
      return people
    })()
    tallies.set(server, { until: Date.now() + 60_000, work })
    work.catch(() => tallies.delete(server))
    return work
  }

  const changed = (server: string) => live.changed(`servers/${server}/players`)

  return {
    names: namesOf,
    find(server: string, name: string): Promise<Listed> {
      if (!WANTED_NAME.test(name)) throw new Refusal(400, m`So heißt kein Spieler`, { name: m`So heißt kein Spieler` })
      return lookUp(server, name)
    },
    async lists(server: string): Promise<{ allowed: Listed[] | null; there: boolean; ops: Listed[]; banned: Listed[]; on: boolean }> {
      const [info, allowed, ops, banned, properties] = await Promise.all([
        statIn(root(server), 'whitelist.json').catch(() => null),
        readEntries(server, 'whitelist.json').then((list) => list && peopleIn(list)),
        readList(server, 'ops.json'),
        readList(server, 'banned-players.json'),
        readProperties(root(server)),
      ])
      return { allowed, there: info !== null, ops, banned, on: properties['white-list'] === 'true' }
    },

    async state(server: string): Promise<PlayersState> {
      const unit = servers.need(server)
      const [allowed, ops, banned, bannedIps, properties] = await Promise.all([
        readList(server, 'whitelist.json'),
        readList(server, 'ops.json'),
        readList(server, 'banned-players.json'),
        readEntries(server, 'banned-ips.json').then((list) => list ?? []),
        readProperties(root(server)),
      ])
      const players = new Map<string, Player>()
      const add = (uuid: string, name: string) => {
        const key = name.toLowerCase()
        let player = players.get(key)
        if (!player) {
          player = {
            uuid,
            name,
            online: false,
            firstAt: null,
            lastAt: null,
            seconds: 0,
            op: false,
            whitelisted: false,
            banned: null,
            bedrock: name.startsWith('.') || uuid.startsWith('00000000-0000-0000-'),
          }
          players.set(key, player)
        }
        return player
      }
      for (const row of db.all<{ uuid: string; name: string; first_at: number; last_at: number; seconds: number }>(
        'SELECT uuid, name, first_at, last_at, seconds FROM players WHERE server_id = ? ORDER BY last_at',
        server,
      ))
        Object.assign(add(row.uuid, row.name), { uuid: row.uuid, firstAt: row.first_at, lastAt: row.last_at, seconds: row.seconds })
      for (const entry of allowed) add(entry.uuid, entry.name).whitelisted = true
      for (const entry of ops) add(entry.uuid, entry.name).op = true
      for (const entry of banned) add(entry.uuid, entry.name).banned = entry.reason ? m`${entry.reason}` : m`Ohne Grund`
      for (const [name, guest] of unit.online) {
        const player = add(guest.uuid, name)
        player.online = true
        player.seconds += Math.round((Date.now() - guest.at) / 1000)
        player.lastAt = Date.now()
      }
      return {
        players: [...players.values()].sort(
          (a, b) => Number(b.online) - Number(a.online) || (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.name.localeCompare(b.name, 'de'),
        ),
        whitelist: properties['white-list'] === 'true',
        online: properties['online-mode'] !== 'false',
        bannedIps: bannedIps.flatMap(({ ip, reason }) =>
          typeof ip === 'string' ? [{ ip, reason: typeof reason === 'string' ? reason : '' }] : [],
        ),
      }
    },

    async act(server: string, action: PlayerAction, name: string, reason: string) {
      const unit = servers.need(server)
      const byIp = action === 'banIp' || action === 'unbanIp'
      if (byIp ? !/^[\da-f.:]{3,45}$/i.test(name) : !WANTED_NAME.test(name))
        throw new Refusal(400, byIp ? m`Das ist keine IP-Adresse` : m`So heißt kein Spieler`, {
          name: byIp ? m`Das ist keine IP-Adresse` : m`So heißt kein Spieler`,
        })
      const why = reason
        .replace(/[\r\n]+/g, ' ')
        .trim()
        .slice(0, 200)
      const byFile = isBedrock(name) && (action === 'allow' || action === 'disallow')
      if (unit.state === 'running' && !byFile) {
        servers.send(server, COMMANDS[action](name, why).trim())
        await new Promise((done) => setTimeout(done, 400))
        changed(server)
        return
      }
      if (SOFTWARE_INFO[unit.stored.software].proxy) throw new Refusal(409, m`Das geht nur, während der Proxy läuft`)
      const created = `${new Date().toISOString().slice(0, 19).replace('T', ' ')} +0000`
      if (byIp) {
        const ban = { ip: name, created, source: 'Headland', expires: 'forever', reason: why || inOwn(m`Gesperrt`) }
        await changeList(server, 'banned-ips.json', (list) => [
          ...list.filter(({ ip }) => ip !== name),
          ...(action === 'banIp' ? [ban] : []),
        ])
        return changed(server)
      }
      const place = LISTS[action]
      if (!place) throw new Refusal(409, m`Der Server läuft gerade nicht`)
      const player = place.on ? await lookUp(server, name) : null
      await changeList(server, place.file, (list) => [
        ...list.filter((entry) => !isNamed(entry, name) && !(player && entry.uuid === player.uuid)),
        ...(player
          ? [
              {
                ...player,
                ...(action === 'op' ? { level: 4, bypassesPlayerLimit: false } : {}),
                ...(action === 'ban' ? { created, source: 'Headland', expires: 'forever', reason: why || inOwn(m`Gesperrt`) } : {}),
              },
            ]
          : []),
      ])
      if (byFile && unit.state === 'running') servers.send(server, 'whitelist reload')
      changed(server)
    },

    async strike(server: string, { uuid, name }: Pick<Listed, 'uuid' | 'name'>) {
      await changeList(server, 'whitelist.json', (list) => list.filter((entry) => entry.uuid !== uuid && !isNamed(entry, name)))
      if (servers.need(server).state === 'running') servers.send(server, 'whitelist reload')
      changed(server)
    },

    async refresh(server: string) {
      const unit = servers.need(server)
      if (unit.state !== 'running') return
      const answer = await servers.ask(server, 'save-all', /^Saving the game|^Saved the game/, /^Saved the game/, 30_000)
      if (!answer.some((line) => line.startsWith('Saved'))) throw new Refusal(503, m`Der Server hat nicht geantwortet`)
      changed(server)
    },

    async take(server: string, uuid: string, wish: { slot: number; chest: boolean; id: string; count: number }) {
      const unit = servers.need(server)
      const [name] = [...unit.online].find(([, guest]) => guest.uuid === uuid) ?? []
      if (unit.state !== 'running' || !name) throw new Refusal(409, m`Wegnehmen geht nur, solange die Person spielt`)
      const { software, version } = unit.stored
      if (software !== 'custom' && !atLeast(version, '1.17')) throw new Refusal(409, m`Das geht erst ab Minecraft 1.17`)
      const place = placeOf(wish.slot, wish.chest)
      if (!place) throw new Refusal(400, m`Dieses Fach gibt es nicht`)
      await this.refresh(server)
      const now = await this.profile(server, uuid)
      const item = (wish.chest ? now.chest : now.inventory).find(({ slot }) => slot === wish.slot)
      if (!item || item.id !== wish.id || item.count !== wish.count)
        throw new Refusal(409, m`Dort liegt inzwischen etwas anderes. Sieh noch einmal nach.`)
      const answer = await servers.ask(
        server,
        `item replace entity ${name} ${place} with minecraft:air`,
        /^Replaced |^No targets accepted|^The target does not have|^No entity was found/,
        1,
        5000,
      )
      if (!answer[0]?.startsWith('Replaced')) throw new Refusal(409, m`Der Server hat nichts weggenommen. In der Konsole steht, warum.`)
      await this.refresh(server)
      return { name, item }
    },

    async setWhitelist(server: string, on: boolean) {
      const unit = servers.need(server)
      if (unit.state === 'running') await servers.ask(server, `whitelist ${on ? 'on' : 'off'}`, /^Whitelist is (?:now|already) turned/)
      await writeProperties(root(server), { 'white-list': String(on) })
      changed(server)
    },

    async profile(server: string, uuid: string, backup: string | null = null): Promise<PlayerProfile> {
      const unit = servers.need(server)
      const row = db.get<{ name: string; ip: string | null }>('SELECT name, ip FROM players WHERE server_id = ? AND uuid = ?', server, uuid)
      const listed = row ?? (await this.state(server)).players.find((player) => player.uuid === uuid)
      if (!listed) throw new Refusal(404, m`Diesen Spieler kennt der Server nicht`)
      const places = SOFTWARE_INFO[unit.stored.software].proxy ? null : await worlds.placesOf(server)
      const known = places !== null && UUID.test(uuid)
      const load = async (path: string) => {
        const file = relative(root(server), path)
        if (backup) return backups.file(server, backup, file)
        const [data, info] = await Promise.all([readIn(root(server), file, MOST_DATA), statIn(root(server), file)])
        return { data, at: Math.round(info?.mtimeMs ?? Date.now()) }
      }
      const [saved, counted] = await Promise.all([
        known ? load(join(places.playerData, `${uuid}.dat`)).catch(() => null) : null,
        known ? load(join(places.stats, `${uuid}.json`)).catch(() => null) : null,
      ])
      const data = saved && readData(saved.data)
      const savedAt = saved?.at ?? null
      const stats = counted && readStats(counted.data)
      const worn = dig(data ?? undefined, 'equipment')
      const pos = dig(data ?? undefined, 'Pos')
      const own = stats?.['minecraft:custom'] ?? {}
      const figures: [Text, number | undefined, (value: number) => Text][] = [
        [m`Spielzeit`, own['minecraft:play_time'] ?? own['minecraft:play_one_minute'], (value) => m`${tenths(value / 72000)} Stunden`],
        [m`Tode`, own['minecraft:deaths'], plainly],
        [m`Kreaturen besiegt`, own['minecraft:mob_kills'], plainly],
        [m`Spieler besiegt`, own['minecraft:player_kills'], plainly],
        [m`Gelaufen`, own['minecraft:walk_one_cm'], (value) => m`${tenths(value / 100000)} km`],
        [m`Gesprungen`, own['minecraft:jump'], plainly],
      ]
      return {
        uuid,
        name: listed.name,
        ip: row?.ip ?? null,
        mode: MODES[numberIn(dig(data ?? undefined, 'playerGameType')) ?? -1] ?? null,
        health: numberIn(dig(data ?? undefined, 'Health')),
        food: numberIn(dig(data ?? undefined, 'foodLevel')),
        xp: numberIn(dig(data ?? undefined, 'XpLevel')),
        place: Array.isArray(pos)
          ? { x: Number(pos[0]), y: Number(pos[1]), z: Number(pos[2]), dimension: dimensionName(dig(data ?? undefined, 'Dimension')) }
          : null,
        savedAt,
        inventory: [
          ...readItems(dig(data ?? undefined, 'Inventory')),
          ...(isCompound(worn)
            ? Object.entries(ARMOR).flatMap(([part, slot]) => (worn[part] ? (readItem(worn[part], slot) ?? []) : []))
            : []),
        ],
        chest: readItems(dig(data ?? undefined, 'EnderItems')),
        stats: figures.flatMap(([label, value, show]) => (value === undefined ? [] : [{ label, value: show(value) }])),
        mined: minedOf(stats?.['minecraft:mined'] ?? {}),
        visits: db
          .all<{ joined_at: number; left_at: number | null }>(
            'SELECT joined_at, left_at FROM visits WHERE server_id = ? AND uuid = ? ORDER BY joined_at DESC LIMIT 20',
            server,
            uuid,
          )
          .map((visit) => ({ joinedAt: visit.joined_at, leftAt: visit.left_at })),
      }
    },

    async ranks(server: string): Promise<Ranking[]> {
      const people = await tally(server)
      return SCORE_IDS.map((kind) => ({
        title: SCORES[kind].title,
        rows: people
          .map(({ uuid, name, counted }) => ({ uuid, name, amount: RANKS[kind].count(counted) }))
          .filter(({ amount }) => amount > 0)
          .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name))
          .slice(0, 10)
          .map(({ uuid, name, amount }) => ({ uuid, name, value: RANKS[kind].show(amount) })),
      })).filter(({ rows }) => rows.length > 0)
    },
    async tops(server: string, kind: ScoreKind, online: Set<string>): Promise<Map<string, number>> {
      const rows = (await tally(server))
        .map(({ name, counted }) => [name, Math.floor(RANKS[kind].count(counted) / RANKS[kind].per)] as const)
        .filter(([, amount]) => amount > 0)
        .sort((a, b) => b[1] - a[1])
      return new Map(rows.filter(([name], index) => index < 10 || online.has(name)))
    },
    async versions(server: string, uuid: string): Promise<Version[]> {
      if (!UUID.test(uuid)) return []
      const { playerData } = await worlds.placesOf(server)
      return backups.history(server, relative(root(server), join(playerData, `${uuid}.dat`)))
    },
    async bringBack(server: string, uuid: string, backup: string) {
      const unit = servers.need(server)
      if (!UUID.test(uuid)) throw new Refusal(404, m`Diesen Spieler kennt der Server nicht`)
      if ([...unit.online.values()].some((guest) => guest.uuid === uuid))
        throw new Refusal(409, m`Das geht nur, wenn die Person gerade nicht spielt`)
      const { playerData } = await worlds.placesOf(server)
      const file = relative(root(server), join(playerData, `${uuid}.dat`))
      const found = await backups.file(server, backup, file)
      if (!found) throw new Refusal(404, m`Davon ist in diesem Backup nichts enthalten`)
      const before = await readIn(root(server), file).catch(nullIfMissing)
      if (before) await writeIn(root(server), `${file}_old`, before)
      await writeIn(root(server), file, found.data)
      changed(server)
    },

    skin(uuid: string): Promise<string | null> {
      if (!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[\da-f]{4}-[\da-f]{12}$/i.test(uuid)) return Promise.resolve(null)
      const known = faces.get(uuid)
      if (known && known.until > Date.now()) return known.work
      const file = join(config.folders.cache, 'skins', `${uuid}.png`)
      const work = (async () => {
        const saved = await stat(file).catch(() => null)
        if (saved && saved.mtimeMs > Date.now() - 24 * HOUR) return file
        try {
          const profile = await web.json<{ properties: { name: string; value: string }[] }>(
            `https://sessionserver.mojang.com/session/minecraft/profile/${uuid.replaceAll('-', '')}`,
          )
          const textures = JSON.parse(
            Buffer.from(profile.properties.find(({ name }) => name === 'textures')?.value ?? '', 'base64').toString('utf8'),
          ) as {
            textures: { SKIN?: { url: string } }
          }
          const address = textures.textures.SKIN?.url.replace(/^http:/, 'https:')
          if (!address || new URL(address).hostname !== 'textures.minecraft.net') return saved ? file : null
          await mkdir(join(config.folders.cache, 'skins'), { recursive: true })
          await writeFile(file, await web.bytes(address))
          return file
        } catch {
          return saved ? file : null
        }
      })()
      faces.set(uuid, { until: Date.now() + HOUR, work })
      if (faces.size > 5000) faces.clear()
      return work
    },
  }
}
