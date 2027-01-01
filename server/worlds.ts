import { createHash } from 'node:crypto'
import { existsSync, type Stats } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { atLeast, SOFTWARE_INFO } from '../shared/software.ts'
import { inner, m, type Text } from '../shared/speech.ts'
import type { Border, Datapack, Dimension, MapInfo, NewWorld, PastMoment, TrimResult, World } from '../shared/types.ts'
import { heightIn } from './anvil.ts'
import type { Backups } from './backups.ts'
import { filesBelow } from './backups.ts'
import type { Config } from './config.ts'
import { missing, Refusal } from './errors.ts'
import { lexical, listIn, readIn, readTextIn, removeIn, renameIn, statIn, statInSync, within, writeIn } from './fence.ts'
import type { Files } from './files.ts'
import type { Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import { dig, isCompound, numberIn, readNbt, textIn, type Compound, type Tag } from './nbt.ts'
import type { Pool } from './pool.ts'
import { readProperties, writeProperties } from './properties.ts'
import { DRAWN, isUp, type Servers, type Unit } from './servers.ts'
import { inParallel } from './web.ts'
import { unpack } from './archive.ts'
import { openZip, openZipIn, safeName, unzipInto, zipParts, type Packing } from './zip.ts'

const TITLES: Record<string, string> = { overworld: m`Oberwelt`, the_nether: m`Nether`, the_end: m`Ende` }
const PARTS = ['', '_nether', '_the_end']
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,40}$/u
const TYPES: Record<NewWorld['type'], string> = {
  normal: 'minecraft:normal',
  flat: 'minecraft:flat',
  large_biomes: 'minecraft:large_biomes',
  amplified: 'minecraft:amplified',
}

const LEVEL = 'level.dat'
const MOST_NBT = 64 * 1024 * 1024
const MOST_TEXT = 1024 * 1024
const findLevel = (paths: string[]) =>
  paths.filter((path) => path === LEVEL || path.endsWith(`/${LEVEL}`)).sort((a, b) => a.length - b.length)[0]

export function movesFor(level: string, name: string): [from: string, to: string][] {
  const base = level.slice(0, -LEVEL.length)
  return base === '' ? [['', `${name}/`]] : PARTS.map((part) => [`${base.slice(0, -1)}${part}/`, `${name}${part}/`])
}

export interface DimensionPlace {
  id: string
  folder: string
}

export interface WorldPlaces {
  playerData: string
  stats: string
  advancements: string
}

const MOST_CHUNKS = 16_384
const MOMENTS = 60
const OLD = '~frueher'
const ENDLESS = 59_000_000
const SALT = '987234911'
const keyOf = (blocks: string[]) => createHash('sha1').update(blocks.join()).digest('hex').slice(0, 16)
const DEEPEST = 3
const NO_DIMENSION = new Set(['region', 'entities', 'poi', 'data'])
const SEEN = /^(.+) has the following entity data: (.+)$/
const SEEN_FOR = 4000

interface Spot {
  x: number
  y: number
  z: number
  dimension: string
}

export const settingsPlaces = (folder: string, name: string) =>
  [['dimensions', 'minecraft', 'overworld'], []].map((path) => join(folder, ...path, 'data', 'minecraft', name))

export function readSpots(lines: string[], names: string[]): Map<string, Spot> {
  const places = new Map<string, number[]>()
  const dimensions = new Map<string, string>()
  const longestFirst = names.toSorted((a, b) => b.length - a.length)
  for (const line of lines) {
    const [, shown = '', data = ''] = SEEN.exec(line) ?? []
    const words = shown.split(/[^\w.*]+/)
    const name = longestFirst.find((entry) => words.includes(entry))
    if (!name) continue
    if (data.startsWith('[')) places.set(name, (data.match(/-?\d+(?:\.\d+)?(?:E-?\d+)?/g) ?? []).map(Number))
    else dimensions.set(name, dimensionName(/^-?\d+$/.test(data) ? Number(data) : data.replaceAll('"', '')))
  }
  return new Map(
    [...places].flatMap(([name, [x, y, z]]) =>
      z === undefined ? [] : [[name, { x: x!, y: y!, z, dimension: dimensions.get(name) ?? 'minecraft:overworld' }]],
    ),
  )
}

export type Worlds = ReturnType<typeof createWorlds>

const infoOf = (root: string, path: string): Promise<Stats | null> => statIn(root, path).catch(() => null)
const isThere = (root: string, path: string): boolean => {
  try {
    return statInSync(root, path) !== null
  } catch {
    return false
  }
}
const entriesOf = (root: string, path: string) => listIn(root, path).catch(() => [])

export async function activeWorld(root: string): Promise<string> {
  const name = (await readProperties(root))['level-name'] || 'world'
  try {
    return relative(resolve(root), lexical(root, name)) || 'world'
  } catch {
    return 'world'
  }
}

export async function dimensionsOf(root: string, world: string): Promise<DimensionPlace[]> {
  const base = join(root, world)
  const found: DimensionPlace[] = []
  const add = (id: string, folder: string) => {
    if (isThere(root, relative(root, join(folder, 'region'))) && !found.some((entry) => entry.id === id)) found.push({ id, folder })
  }
  const look = async (space: string, path: string[]) => {
    const folder = join(base, 'dimensions', space, ...path)
    for (const entry of await entriesOf(root, relative(root, folder))) {
      if (!entry.isDirectory() || NO_DIMENSION.has(entry.name)) continue
      const inside = [...path, entry.name]
      add(`${space}:${inside.join('/')}`, join(folder, entry.name))
      if (inside.length < DEEPEST) await look(space, inside)
    }
  }
  for (const { name } of await entriesOf(root, join(world, 'dimensions'))) await look(name, [])
  add('minecraft:overworld', base)
  add('minecraft:the_nether', join(base, 'DIM-1'))
  add('minecraft:the_end', join(base, 'DIM1'))
  add('minecraft:the_nether', join(root, `${world}_nether`, 'DIM-1'))
  add('minecraft:the_end', join(root, `${world}_the_end`, 'DIM1'))
  const order = ['minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end']
  return found.sort((a, b) => (order.indexOf(a.id) + 1 || 9) - (order.indexOf(b.id) + 1 || 9) || a.id.localeCompare(b.id))
}

const bounded = (border: Border): Border | null => (border.size >= ENDLESS ? null : border)
export function borderIn(tag: Tag | undefined): Border | null {
  if (!isCompound(tag)) return null
  const found = new Map(
    Object.entries(tag).map(([name, value]) => [
      name
        .toLowerCase()
        .replace(/^border/, '')
        .replaceAll('_', ''),
      numberIn(value),
    ]),
  )
  const size = found.get('size')
  return size ? { x: found.get('centerx') ?? 0, z: found.get('centerz') ?? 0, size } : null
}

export type TileKind = keyof typeof TILE
const TILE = { whole: '.png', small: '.klein.png', heights: '.hoch.png', layers: '.schicht' } as const

export function placesOf(root: string, world: string): WorldPlaces {
  const base = join(root, world)
  const modern =
    isThere(root, join(world, 'players')) ||
    (isThere(root, join(world, 'dimensions', 'minecraft', 'overworld')) && !isThere(root, join(world, 'playerdata')))
  return modern
    ? {
        playerData: join(base, 'players', 'data'),
        stats: join(base, 'players', 'stats'),
        advancements: join(base, 'players', 'advancements'),
      }
    : { playerData: join(base, 'playerdata'), stats: join(base, 'stats'), advancements: join(base, 'advancements') }
}

export const titleOf = (dimension: string): Text => {
  const name = dimension.slice(dimension.indexOf(':') + 1)
  return dimension.startsWith('minecraft:') ? (TITLES[name] ?? m`${name}`) : m`${dimension}`
}

export const readFileNbt = (root: string, path: string): Promise<Compound | null> =>
  readIn(root, path, MOST_NBT).then(
    (data) => {
      try {
        return readNbt(data)
      } catch {
        return null
      }
    },
    () => null,
  )

export function createWorlds(tools: {
  config: Config
  servers: Servers
  files: Files
  jobs: Jobs
  live: Live
  pool: Pool
  backups: Backups
}) {
  const { config, servers, files, jobs, live, pool, backups } = tools
  const painting = new Map<string, Promise<boolean>>()
  const layouts = new Map<string, PastMoment['regions']>()
  const seen = new Map<string, { at: number; spots: Promise<Map<string, Spot>> }>()

  const spotsOf = (unit: Unit): Promise<Map<string, Spot>> => {
    const { id, version, software } = unit.stored
    const names = [...unit.online.keys()]
    if (names.length === 0 || unit.state !== 'running' || (software !== 'custom' && !atLeast(version, '1.14')))
      return Promise.resolve(new Map())
    const known = seen.get(id)
    if (known && Date.now() - known.at < SEEN_FOR) return known.spots
    const spots = servers
      .ask(
        id,
        ['Pos', 'Dimension'].map((part) => `execute as @a run data get entity @s ${part}`),
        SEEN,
        names.length * 2,
        1200,
      )
      .then((lines) => readSpots(lines, names))
    seen.set(id, { at: Date.now(), spots })
    return spots
  }

  const need = (server: string): { unit: Unit; root: string } => {
    const unit = servers.need(server)
    if (SOFTWARE_INFO[unit.stored.software].proxy) throw new Refusal(400, m`Ein Proxy hat keine Welten`)
    return { unit, root: servers.folderOf(server) }
  }
  const check = (name: string) => {
    if (!NAME.test(name))
      throw new Refusal(400, m`Nimm Buchstaben, Ziffern, Leerzeichen und Bindestriche`, {
        name: m`Nimm Buchstaben, Ziffern, Leerzeichen und Bindestriche`,
      })
    return name
  }
  const known = async (root: string, name: string) => {
    const isWorld = NAME.test(name) && (isThere(root, join(name, LEVEL)) || (isThere(root, name) && name === (await activeWorld(root))))
    if (!isWorld) throw missing(m`Diese Welt`)
    return name
  }
  const resting = (unit: Unit, why: string) => {
    if (isUp(unit.state)) throw new Refusal(409, why)
  }
  const changed = (server: string) => live.changed(`servers/${server}/worlds`, `servers/${server}/map`)

  const seedOf = async (root: string, world: string, level: Compound | null) => {
    const old = dig(level ?? undefined, 'Data', 'WorldGenSettings', 'seed') ?? dig(level ?? undefined, 'Data', 'RandomSeed')
    if (old !== undefined) return String(old)
    for (const place of settingsPlaces(world, 'world_gen_settings.dat')) {
      const file = await readFileNbt(root, place)
      const seed = dig(file ?? undefined, 'data', 'seed') ?? dig(file ?? undefined, 'seed')
      if (seed !== undefined) return String(seed)
    }
    return null
  }

  const borderOf = async (root: string, dimension: string, folder: string, data: Tag | undefined): Promise<Border | null> => {
    for (const place of [join(folder, 'data', 'minecraft', 'world_border.dat'), join(folder, 'data', 'world_border.dat')]) {
      const file = await readFileNbt(root, relative(root, place))
      const border = file && borderIn(dig(file, 'data') ?? file)
      if (border) return bounded(border)
    }
    const border = dimension === 'minecraft:overworld' ? borderIn(data) : null
    return border && bounded(border)
  }
  const slimeOf = async (root: string, world: string, level: Compound | null): Promise<MapInfo['slime']> => {
    const seed = await seedOf(root, world, level)
    if (!seed || !/^-?\d+$/.test(seed)) return null
    const settings = await readTextIn(root, 'spigot.yml', MOST_TEXT).catch(() => '')
    return { seed, salt: /^[ \t]+seed-slime:[ \t]*(-?\d+)[ \t]*\r?$/m.exec(settings)?.[1] ?? SALT }
  }

  const aboutPack = async (root: string, path: string, folder: boolean): Promise<string> => {
    if (folder) return readTextIn(root, join(path, 'pack.mcmeta'), MOST_TEXT)
    const zip = await openZipIn(root, path)
    try {
      const entry = zip.find('pack.mcmeta')
      return entry ? (await zip.read(entry, MOST_TEXT)).toString('utf8') : ''
    } finally {
      await zip.close()
    }
  }
  const datapacksOf = async (root: string, world: string, level: Compound | null): Promise<Datapack[]> => {
    const place = join(world, 'datapacks')
    const off = dig(level ?? undefined, 'Data', 'DataPacks', 'Disabled')
    const disabled = new Set(Array.isArray(off) ? off.map(String) : [])
    const packs = await Promise.all(
      (await entriesOf(root, place)).map(async ({ name: file }): Promise<Datapack | null> => {
        const info = await infoOf(root, join(place, file))
        if (!info || (!info.isDirectory() && !file.endsWith('.zip'))) return null
        const text = await aboutPack(root, join(place, file), info.isDirectory()).catch(() => '')
        let description: string | null = null
        try {
          const raw = (JSON.parse(text) as { pack?: { description?: unknown } }).pack?.description
          description = typeof raw === 'string' ? raw.replace(/§./g, '') : null
        } catch {
          description = null
        }
        return { file, text: description, enabled: !disabled.has(`file/${file}`), size: info.size }
      }),
    )
    return packs.filter((pack) => pack !== null)
  }

  const describe = async (root: string, name: string, active: string): Promise<World> => {
    const folder = join(root, name)
    const level = await readFileNbt(root, join(name, LEVEL))
    const data = dig(level ?? undefined, 'Data')
    const places = await dimensionsOf(root, name)
    const dimensions = await Promise.all(
      places.map(async ({ id, folder: place }): Promise<Dimension> => {
        const parts = await Promise.all(
          ['region', 'entities', 'poi'].map((part) => filesBelow(root, undefined, relative(root, join(place, part)))),
        )
        return {
          id,
          title: titleOf(id),
          size: parts.flatMap((part) => part.files).reduce((sum, { size }) => sum + size, 0),
          regions: parts[0]!.files.length,
        }
      }),
    )
    const whole = await filesBelow(root, undefined, name)
    const isOwn = (place: string) => place === folder || place.startsWith(folder + sep)
    const extra = dimensions.filter((_, index) => !isOwn(places[index]!.folder)).reduce((sum, { size }) => sum + size, 0)
    const time = numberIn(dig(data, 'DayTime')) ?? numberIn(dig(data, 'Time'))
    return {
      name,
      active: name === active,
      size: whole.files.reduce((sum, { size }) => sum + size, 0) + extra,
      playedAt: numberIn(dig(data, 'LastPlayed')),
      version: textIn(dig(data, 'Version', 'Name')),
      seed: await seedOf(root, name, level),
      days: time === null ? null : Math.floor(time / 24000),
      hardcore: numberIn(dig(data, 'hardcore') ?? dig(data, 'difficulty_settings', 'hardcore')) === 1,
      dimensions,
      datapacks: await datapacksOf(root, name, level),
    }
  }

  const partsOf = (root: string, name: string) => PARTS.map((part) => name + part).filter((folder) => isThere(root, folder))

  return {
    placesOf: async (server: string) => {
      const { root } = need(server)
      const world = await activeWorld(root)
      return { ...placesOf(root, world), world, root }
    },
    async list(server: string): Promise<World[]> {
      const { root } = need(server)
      const active = await activeWorld(root)
      const names = (await entriesOf(root, ''))
        .filter((entry) => entry.isDirectory() && isThere(root, join(entry.name, LEVEL)))
        .map(({ name }) => name)
      const own = names.filter((name) => !/_(?:nether|the_end)$/.test(name) || !names.includes(name.replace(/_(?:nether|the_end)$/, '')))
      const worlds = await Promise.all(own.map((name) => describe(root, name, active)))
      if (!own.includes(active))
        worlds.push({
          name: active,
          active: true,
          size: 0,
          playedAt: null,
          version: null,
          seed: (await readProperties(root))['level-seed'] || null,
          days: null,
          hardcore: false,
          dimensions: [],
          datapacks: await datapacksOf(root, active, null),
        })
      return worlds.sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'de'))
    },

    async create(server: string, input: NewWorld) {
      const { unit, root } = need(server)
      check(input.name)
      if (partsOf(root, input.name).length > 0)
        throw new Refusal(409, m`Eine Welt mit dem Namen gibt es schon`, { name: m`Schon vergeben` })
      resting(unit, m`Stopp den Server, bevor du eine neue Welt anlegst`)
      await writeProperties(root, {
        'level-name': input.name,
        'level-seed': input.seed.trim(),
        'level-type': TYPES[input.type],
        'generate-structures': String(input.structures),
        hardcore: String(input.hardcore),
      })
      changed(server)
    },

    async use(server: string, name: string) {
      const { unit, root } = need(server)
      await known(root, name)
      resting(unit, m`Stopp den Server, bevor du die Welt wechselst`)
      await writeProperties(root, { 'level-name': name })
      changed(server)
    },

    async rename(server: string, name: string, next: string) {
      const { unit, root } = need(server)
      await known(root, name)
      check(next)
      resting(unit, m`Stopp den Server, bevor du eine Welt umbenennst`)
      if (partsOf(root, next).length > 0) throw new Refusal(409, m`Den Namen gibt es schon`, { name: m`Schon vergeben` })
      for (const part of partsOf(root, name)) await renameIn(root, part, next + part.slice(name.length))
      if ((await activeWorld(root)) === name) await writeProperties(root, { 'level-name': next })
      changed(server)
    },

    async remove(server: string, name: string) {
      const { unit, root } = need(server)
      await known(root, name)
      if ((await activeWorld(root)) === name) resting(unit, m`Diese Welt wird gerade gespielt. Stopp erst den Server.`)
      return jobs.start(server, m`Welt löschen`, async () => {
        for (const part of partsOf(root, name)) await removeIn(root, part)
        await rm(join(config.folders.cache, DRAWN, server, name), { recursive: true, force: true })
        changed(server)
      })
    },

    async clear(server: string, name: string, dimension: string) {
      const { unit, root } = need(server)
      await known(root, name)
      resting(unit, m`Stopp den Server, bevor du eine Dimension zurücksetzt`)
      const place = (await dimensionsOf(root, name)).find(({ id }) => id === dimension)
      if (!place) throw missing(m`Diese Dimension`)
      return jobs.start(server, m`${inner(titleOf(dimension))} zurücksetzen`, async (job) => {
        await backups.make(unit, 'trim', m`Vor dem Zurücksetzen: ${inner(titleOf(dimension))}`, job)
        resting(unit, m`Stopp den Server, bevor du eine Dimension zurücksetzt`)
        const folder = relative(root, place.folder)
        for (const part of ['region', 'entities', 'poi']) await removeIn(root, join(folder, part))
        if (dimension === 'minecraft:the_end') await removeIn(root, join(folder, 'data', 'minecraft', 'ender_dragon_fight.dat'))
        changed(server)
      })
    },

    import(server: string, upload: string, name: string) {
      const { root } = need(server)
      check(name)
      const taken = () => new Refusal(409, m`Eine Welt mit dem Namen gibt es schon`, { name: m`Schon vergeben` })
      if (partsOf(root, name).length > 0) throw taken()
      return jobs.start(server, m`Welt importieren`, async (job) => {
        const file = files.upload(upload)
        const step = (done: number, total: number) => job.step(m`Dateien werden entpackt`, total > 0 ? done / total : null)
        const temp = join(config.folders.temp, `welt-${upload}`)
        const none = () => new Refusal(400, m`In dem Archiv ist keine Welt. Es fehlt die Datei level.dat.`)
        const bring = async () => {
          if (file.endsWith('.zip')) {
            const zip = await openZip(file)
            try {
              const level = findLevel(zip.entries.flatMap((entry) => safeName(entry.name) ?? []))
              if (level === undefined) throw none()
              const moves = movesFor(level, name)
              await unzipInto(zip, root, '', {
                rename: (path) => {
                  const move = moves.find(([from]) => path.startsWith(from))
                  return move ? move[1] + path.slice(move[0].length) : null
                },
                onBytes: step,
              })
            } finally {
              await zip.close()
            }
            return
          }
          await mkdir(temp, { recursive: true })
          await unpack(file, temp, step)
          const level = findLevel((await filesBelow(temp)).files.map(({ path }) => path))
          if (level === undefined) throw none()
          for (const [from, to] of movesFor(level, name))
            if (existsSync(join(temp, from)))
              await within(root, to.slice(0, -1), (place) => rename(join(temp, from), place), { link: true, make: true })
        }
        try {
          if (partsOf(root, name).length > 0) throw taken()
          await bring().catch(async (error: unknown) => {
            for (const part of partsOf(root, name)) await removeIn(root, part)
            throw error
          })
          for (const part of partsOf(root, name)) await removeIn(root, join(part, 'session.lock'))
        } finally {
          await rm(file, { force: true })
          await rm(temp, { recursive: true, force: true })
        }
        changed(server)
      })
    },

    async export(server: string, name: string) {
      const { unit, root } = need(server)
      await known(root, name)
      const parts = partsOf(root, name)
      if (unit.state === 'running')
        await servers.ask(server, 'save-all flush', /^Saving the game|^Saved the game/, /^Saved the game/, 60_000)
      const packings = async function* (): AsyncGenerator<Packing> {
        for (const part of parts)
          for (const file of (await filesBelow(root, (path) => path === 'session.lock', part)).files)
            yield { name: `${part}/${file.path}`, from: join(part, file.path), root, at: file.at }
      }
      return { name: `${name}.zip`, body: Readable.from(zipParts(packings())) }
    },

    async section(
      server: string,
      name: string,
      { dimension, from, to, backup }: { dimension: string; from: [number, number]; to: [number, number]; backup: string | null },
    ) {
      const { unit, root } = need(server)
      await known(root, name)
      resting(unit, m`Stopp den Server, bevor du einen Ausschnitt zurückholst`)
      const place = (await dimensionsOf(root, name)).find(({ id }) => id === dimension)
      if (!place) throw missing(m`Diese Dimension`)
      const [left, right] = [Math.min(from[0], to[0]), Math.max(from[0], to[0])]
      const [top, bottom] = [Math.min(from[1], to[1]), Math.max(from[1], to[1])]
      const count = (right - left + 1) * (bottom - top + 1)
      if (count > MOST_CHUNKS) throw new Refusal(400, m`Höchstens ${MOST_CHUNKS} Chunks auf einmal`)
      const regions = new Map<string, number[]>()
      const loose: string[] = []
      for (let z = top; z <= bottom; z++)
        for (let x = left; x <= right; x++) {
          const file = `r.${x >> 5}.${z >> 5}.mca`
          regions.set(file, [...(regions.get(file) ?? []), (x & 31) + (z & 31) * 32])
          loose.push(`c.${x}.${z}.mcc`)
        }
      return jobs.start(server, backup ? m`Ausschnitt zurückholen` : m`Ausschnitt neu erzeugen`, async (job) => {
        job.step(m`Der jetzige Stand wird gesichert`)
        const middle = m`Vor dem Ausschnitt bei X ${((left + right + 1) * 8).toString()}, Z ${((top + bottom + 1) * 8).toString()}`
        await backups.make(unit, 'restore', middle, { ...job, step: () => undefined }, backup)
        resting(unit, m`Stopp den Server, bevor du einen Ausschnitt zurückholst`)
        const folder = relative(root, place.folder)
        let found = 0
        let done = 0
        for (const [file, indexes] of regions) {
          for (const part of ['region', 'entities', 'poi']) {
            const path = join(folder, part, file)
            const old = backup ? await backups.file(server, backup, path) : null
            const back = await pool.run('spliceRegion', root, path, old?.data ?? null, indexes)
            if (part === 'region') found += back
          }
          job.step(m`Chunks werden getauscht`, ++done / regions.size)
        }
        for (const file of loose)
          for (const part of ['region', 'entities']) {
            const path = join(folder, part, file)
            if (!backup && !isThere(root, path)) continue
            const old = backup ? await backups.file(server, backup, path) : null
            if (old) await writeIn(root, path, old.data)
            else await removeIn(root, path)
          }
        changed(server)
        if (backup && found === 0) throw new Refusal(404, m`In diesem Backup gab es dort noch keine Chunks. Minecraft erzeugt sie neu.`)
        return { chunks: found }
      })
    },
    async trim(server: string, name: string, minutes: number, really: boolean) {
      const { unit, root } = need(server)
      await known(root, name)
      if (really) resting(unit, m`Stopp den Server, bevor du die Welt verkleinerst`)
      const total: TrimResult = { chunks: 0, dropped: 0, before: 0, after: 0 }
      return jobs.start(
        server,
        really ? m`Welt verkleinern` : m`Welt untersuchen`,
        async (job): Promise<TrimResult> => {
          if (really) await backups.make(unit, 'trim', m`Vor dem Verkleinern: ${name}`, job)
          if (really) resting(unit, m`Stopp den Server, bevor du die Welt verkleinerst`)
          const regions = (
            await Promise.all(
              (await dimensionsOf(root, name)).map(async ({ folder }) =>
                (await entriesOf(root, relative(root, join(folder, 'region'))))
                  .filter((entry) => entry.isFile() && entry.name.endsWith('.mca'))
                  .map((entry) => join(folder, 'region', entry.name)),
              ),
            )
          ).flat()
          let done = 0
          await inParallel(regions, pool.width, async (region) => {
            job.signal.throwIfAborted()
            const part = await pool.run('trimRegion', region, minutes * 60 * 20, really, root)
            total.chunks += part.chunks
            total.dropped += part.dropped
            total.before += part.before
            total.after += part.after
            job.step(m`Regionen werden gelesen`, ++done / regions.length)
          })
          if (really) changed(server)
          return total
        },
        !really,
      )
    },

    async setDatapack(server: string, world: string, file: string, on: boolean) {
      const { root } = need(server)
      await known(root, world)
      if (/["\\]/.test(file)) throw new Refusal(400, m`Dieser Name geht nicht`)
      const answer = await servers.ask(
        server,
        `datapack ${on ? 'enable' : 'disable'} "file/${file}"`,
        /^(?:Enabling|Disabling) data pack|^Pack '|^Unknown data pack/,
      )
      if (answer.length === 0) throw new Refusal(409, m`Datenpakete lassen sich nur umschalten, während der Server läuft`)
      changed(server)
    },
    async removeDatapack(server: string, world: string, file: string) {
      const { root } = need(server)
      await known(root, world)
      if (!file || file === '.' || file === '..' || /[/\\\0]/.test(file)) throw new Refusal(400, m`Dieser Name geht nicht`)
      await removeIn(root, join(world, 'datapacks', file))
      changed(server)
    },

    async map(server: string, wanted: string | null, open: boolean): Promise<MapInfo> {
      const { unit, root } = need(server)
      const world = wanted ? await known(root, wanted) : await activeWorld(root)
      const level = await readFileNbt(root, join(world, LEVEL))
      const data = dig(level ?? undefined, 'Data')
      const pos = dig(data, 'spawn', 'pos')
      const spawn: [number, number] =
        pos instanceof Int32Array ? [pos[0] ?? 0, pos[2] ?? 0] : [numberIn(dig(data, 'SpawnX')) ?? 0, numberIn(dig(data, 'SpawnZ')) ?? 0]
      const version = numberIn(dig(data, 'DataVersion')) ?? 0
      const dimensions = await Promise.all(
        (await dimensionsOf(root, world)).map(async ({ id, folder }) => ({
          id,
          title: titleOf(id),
          regions: (await filesBelow(root, undefined, relative(root, join(folder, 'region')))).files.flatMap(
            ({ path, size, at }): [number, number, number][] => {
              const match = /^r\.(-?\d+)\.(-?\d+)\.mca$/.exec(path)
              return match && size > 8192 ? [[Number(match[1]), Number(match[2]), at]] : []
            },
          ),
          border: await borderOf(root, id, folder, data),
        })),
      )
      const { playerData } = placesOf(root, world)
      const played = world === (await activeWorld(root))
      const spots = played ? await spotsOf(unit) : new Map<string, Spot>()
      const players = await Promise.all(
        (played ? [...unit.online] : []).map(async ([name, { uuid }]) => {
          const spot = spots.get(name)
          if (spot) return { name, uuid, ...spot, online: true }
          const file = await readFileNbt(root, relative(root, join(playerData, `${uuid}.dat`)))
          const place = dig(file ?? undefined, 'Pos')
          if (!Array.isArray(place)) return null
          const [x, y, z] = place.map(Number) as [number, number, number]
          return { name, uuid, x, y, z, dimension: dimensionName(dig(file ?? undefined, 'Dimension')), online: true }
        }),
      )
      return {
        world,
        drawing: DRAWN,
        dimensions,
        spawn,
        supported: version >= 1451 || version === 0,
        finds: !SOFTWARE_INFO[unit.stored.software].proxy && atLeast(unit.stored.version, '1.19'),
        time: numberIn(dig(data, 'DayTime')) ?? null,
        slime: open ? await slimeOf(root, world, level) : null,
        players: players.filter((player) => player !== null),
      }
    },

    async saveNow(server: string) {
      const { unit } = need(server)
      if (unit.state !== 'running') throw new Refusal(409, m`Der Server läuft gerade nicht`)
      const answer = await servers.ask(server, 'save-all flush', /^Saving the game|^Saved the game/, /^Saved the game/, 60_000)
      if (!answer.some((line) => line.startsWith('Saved'))) throw new Refusal(503, m`Der Server hat nicht geantwortet`)
      live.changed(`servers/${server}/map`)
    },

    async past(server: string, world: string | null, dimension: string): Promise<PastMoment[]> {
      const { root } = need(server)
      const name = world ? await known(root, world) : await activeWorld(root)
      const place = (await dimensionsOf(root, name)).find(({ id }) => id === dimension)
      if (!place) throw missing(m`Diese Dimension`)
      const folder = `${relative(root, join(place.folder, 'region')).replaceAll('\\', '/')}/`
      const moments: PastMoment[] = []
      for (const { id, at, note, damaged } of backups.list(server).backups.slice(0, MOMENTS)) {
        if (damaged) continue
        const key = `${id} ${folder}`
        let regions = layouts.get(key)
        if (!regions) {
          const files = await backups.filesIn(server, id, folder).catch(() => [])
          regions = files.flatMap(({ path, size, blocks }): [number, number, string][] => {
            const match = /^r\.(-?\d+)\.(-?\d+)\.mca$/.exec(path.slice(folder.length))
            return match && size > 8192 ? [[Number(match[1]), Number(match[2]), keyOf(blocks)]] : []
          })
          if (layouts.size > MOMENTS * 4) layouts.clear()
          layouts.set(key, regions)
        }
        if (regions.length > 0) moments.push({ id, at, note, regions })
      }
      return moments.reverse()
    },

    async pastTile(server: string, world: string, dimension: string, x: number, z: number, kind: TileKind, backup: string) {
      const { root } = need(server)
      await known(root, world)
      const place = (await dimensionsOf(root, world)).find(({ id }) => id === dimension)
      if (!place) return null
      const path = relative(root, join(place.folder, 'region', `r.${x}.${z}.mca`)).replaceAll('\\', '/')
      const [file] = await backups.filesIn(server, backup, path)
      if (!file || file.size <= 8192) return null
      const roofed = dimension === 'minecraft:the_nether'
      const target = join(config.folders.cache, DRAWN, server, OLD, `${keyOf(file.blocks)}${roofed ? '-unten' : ''}`)
      const picture = `${target}${TILE[kind]}`
      if (existsSync(picture)) return picture
      let work = painting.get(target)
      if (!work) {
        work = (async () => {
          const source = `${target}.mca`
          await mkdir(dirname(target), { recursive: true })
          await writeFile(source, (await backups.file(server, backup, path))!.data)
          await pool.run('paintTile', source, roofed, target).finally(() => rm(source, { force: true }))
          return true
        })().finally(() => painting.delete(target))
        painting.set(target, work)
      }
      await work
      return picture
    },

    async tile(server: string, world: string, dimension: string, x: number, z: number, kind: TileKind): Promise<string | null> {
      const { root } = need(server)
      await known(root, world)
      const place = (await dimensionsOf(root, world)).find(({ id }) => id === dimension)
      if (!place) return null
      const region = relative(root, join(place.folder, 'region', `r.${x}.${z}.mca`))
      const info = await infoOf(root, region)
      if (!info || info.size <= 8192) return null
      const target = join(config.folders.cache, DRAWN, server, world, dimension.replace(':', '~'), `${x}.${z}`)
      const file = `${target}${TILE[kind]}`
      const drawn = await stat(file).catch(() => null)
      if (drawn && drawn.mtimeMs >= info.mtimeMs) return file
      let work = painting.get(target)
      if (!work) {
        work = within(root, region, (held) => pool.run('paintTile', held, dimension === 'minecraft:the_nether', target)).finally(() =>
          painting.delete(target),
        )
        painting.set(target, work)
      }
      await work
      return file
    },

    async heightAt(server: string, world: string, dimension: string, x: number, z: number): Promise<number | null> {
      const [column, row] = [Math.floor(x), Math.floor(z)]
      const file = await this.tile(server, world, dimension, column >> 9, row >> 9, 'heights').catch(() => null)
      return file ? heightIn(await readFile(file), column & 511, row & 511) : null
    },
  }
}

export function dimensionName(tag: unknown): string {
  if (typeof tag === 'string') return tag
  return tag === -1 ? 'minecraft:the_nether' : tag === 1 ? 'minecraft:the_end' : 'minecraft:overworld'
}
