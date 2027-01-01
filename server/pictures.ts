import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { compareVersions, SOFTWARE_INFO } from '../shared/software.ts'
import { m, type Text } from '../shared/speech.ts'
import type { PicturesState } from '../shared/types.ts'
import type { Config } from './config.ts'
import type { Database } from './db.ts'
import { missing, Refusal, textOf } from './errors.ts'
import { listIn, statIn } from './fence.ts'
import type { Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import type { Pool } from './pool.ts'
import type { Servers } from './servers.ts'
import type { Web } from './web.ts'

const MOJANG = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const SHAPE = 1
const AGAIN = 10 * 60_000
const LOOK = 24 * 60 * 60_000
const SAMPLES = ['stone', 'oak_log', 'chest', 'apple', 'diamond', 'iron_pickaxe']
const ENOUGH = 4
const NAME = /^[a-z0-9_./-]{1,200}$/
const SPACE = /^[a-z0-9_.-]{1,64}$/
const MOST_MISSING = 20_000
const RENAMED: Record<string, string> = {
  cactus_green: 'green_dye',
  chain: 'iron_chain',
  dandelion_yellow: 'yellow_dye',
  grass: 'short_grass',
  grass_path: 'dirt_path',
  pottery_shard_archer: 'archer_pottery_sherd',
  pottery_shard_arms_up: 'arms_up_pottery_sherd',
  pottery_shard_prize: 'prize_pottery_sherd',
  pottery_shard_skull: 'skull_pottery_sherd',
  rose_red: 'red_dye',
  scute: 'turtle_scute',
  sign: 'oak_sign',
  zombie_pigman_spawn_egg: 'zombified_piglin_spawn_egg',
}

interface MojangList {
  latest: { release: string }
  versions: { id: string; type: string; url: string }[]
}
interface MojangVersion {
  downloads: { client?: { sha1: string; size: number; url: string } }
}

export type Pictures = ReturnType<typeof createPictures>

export function createPictures({
  config,
  db,
  jobs,
  live,
  pool,
  servers,
  web,
}: {
  config: Config
  db: Database
  jobs: Jobs
  live: Live
  pool: Pool
  servers: Servers
  web: Web
}) {
  const folder = join(config.folders.cache, 'bilder')
  const absent = new Set<string>()
  const drawing = new Map<string, Promise<Buffer | null>>()
  const known = new Map<string, { mark: string; spaces: Promise<Record<string, string[]>> }>()
  let version: string | null = null
  let problem: Text | null = null
  let looked = 0
  let work: Promise<void> | null = null

  const isOn = () => db.readSetting<boolean>('pictures') ?? true
  const jarOf = (id: string) => join(folder, `${id}.jar`)
  const stampOf = (id: string) => `${id}-${SHAPE}`
  const present = async (): Promise<string | null> => {
    const names = (await readdir(folder).catch(() => [])).flatMap((name) => (name.endsWith('.jar') ? [name.slice(0, -4)] : []))
    return names.sort(compareVersions).at(-1) ?? null
  }
  const clean = async (keep: string) => {
    for (const name of await readdir(folder).catch(() => []))
      if (name !== `${keep}.jar` && name !== stampOf(keep)) await rm(join(folder, name), { recursive: true, force: true })
  }

  const fetchClient = async () => {
    const list = await web.cached<MojangList>(MOJANG, 60)
    const wanted = list.latest.release
    if (wanted === version) return
    const entry = list.versions.find(({ id }) => id === wanted)
    const client = entry && (await web.cached<MojangVersion>(entry.url, 60)).downloads.client
    if (!client) throw missing(m`Der Client von Minecraft ${wanted}`)
    const fresh = join(folder, `${wanted}.neu`)
    const { done } = jobs.start(
      null,
      m`Bilder der Gegenstände holen`,
      async ({ signal, step }) => {
        let got = 0
        step(m`Minecraft ${wanted} von Mojang`, 0)
        await mkdir(folder, { recursive: true })
        await web.download(
          client,
          fresh,
          (count) => {
            got += count
            step(m`Minecraft ${wanted} von Mojang`, Math.min(1, got / client.size))
          },
          signal,
        )
        const drawn = await Promise.all(SAMPLES.map((name) => pool.run('drawPicture', { minecraft: [fresh] }, `minecraft:${name}`, null)))
        if (drawn.filter(Boolean).length < ENOUGH) {
          await rm(fresh, { force: true })
          throw new Refusal(502, m`Mit den Bildern aus Minecraft ${wanted} kann Headland noch nichts anfangen`)
        }
        await rename(fresh, jarOf(wanted))
      },
      true,
    )
    await done
    version = wanted
    absent.clear()
    await clean(wanted)
  }

  const start = present().then((found) => {
    version = found
  })
  const isDue = () => Date.now() - looked > (version === null ? AGAIN : LOOK)
  const prepare = (): Promise<void> => {
    if (work || !isOn() || !isDue()) return work ?? Promise.resolve()
    looked = Date.now()
    work = start
      .then(fetchClient)
      .then(
        () => {
          problem = null
        },
        (error: unknown) => {
          problem = textOf(error)
        },
      )
      .finally(() => {
        work = null
        live.changed('pictures')
      })
    return work
  }

  const spacesOf = async (server: string): Promise<Record<string, string[]>> => {
    const { software } = servers.need(server).stored
    const place = SOFTWARE_INFO[software].folder
    if (!place || SOFTWARE_INFO[software].proxy) return {}
    const root = servers.folderOf(server)
    const jars = (await listIn(root, place).catch(() => []))
      .flatMap(({ name }) => (name.endsWith('.jar') ? [join(place, name)] : []))
      .sort()
    const marks = await Promise.all(
      jars.map(async (path) => {
        const info = await statIn(root, path).catch(() => null)
        return info?.isFile() ? `${path} ${info.size} ${info.mtimeMs}` : null
      }),
    )
    const mark = marks.join('\n')
    const before = known.get(server)
    if (before?.mark === mark) return before.spaces
    const spaces = pool.run(
      'spacesIn',
      jars.filter((_, index) => marks[index] !== null),
      root,
    )
    known.set(server, { mark, spaces })
    spaces.catch(() => known.delete(server))
    return spaces
  }

  const draw = async (server: string | null, space: string, asked: string, tint: number | null): Promise<Buffer | null> => {
    const name = (space === 'minecraft' && RENAMED[asked]) || asked
    await start
    if (!version) void prepare()
    if (!version || !isOn() || !SPACE.test(space) || !NAME.test(name) || name.includes('..')) return null
    const place = tint === null ? name : `${name}~${tint.toString(16)}`
    const file = join(folder, stampOf(version), space === 'minecraft' ? space : `${server}-${space}`, `${place}.png`)
    const key = file
    if (absent.has(key)) return null
    const running = drawing.get(key)
    if (running) return running
    const job = (async () => {
      const saved = await readFile(file).catch(() => null)
      if (saved) return saved
      const spaces = space === 'minecraft' || server === null ? {} : await spacesOf(server)
      if (space !== 'minecraft' && !spaces[space]) return null
      const picture = await pool.run(
        'drawPicture',
        { ...spaces, minecraft: [jarOf(version!)] },
        `${space}:${name}`,
        tint,
        server === null ? null : servers.folderOf(server),
      )
      if (!picture) return null
      const body = Buffer.from(picture)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(`${file}.neu`, body)
      await rename(`${file}.neu`, file)
      return body
    })()
    drawing.set(key, job)
    try {
      const body = await job
      if (!body) {
        if (absent.size > MOST_MISSING) absent.clear()
        absent.add(key)
      }
      return body
    } finally {
      drawing.delete(key)
    }
  }

  return {
    prepare,
    on: isOn,
    async state(): Promise<PicturesState> {
      await start
      const on = isOn()
      void prepare()
      return { on, stamp: on && version ? stampOf(version) : null, version, busy: work !== null, problem }
    },
    draw,
    async turn(on: boolean) {
      db.writeSetting('pictures', on)
      if (on) {
        looked = 0
        problem = null
        void prepare()
      } else {
        version = null
        absent.clear()
        await rm(folder, { recursive: true, force: true })
      }
      live.changed('pictures')
    },
  }
}
