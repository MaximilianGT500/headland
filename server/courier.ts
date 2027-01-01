import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { zstdCompress, zstdDecompress } from 'node:zlib'
import { inner, m, type Text } from '../shared/speech.ts'
import type { AwayState, DepotInfo, DepotServer } from '../shared/types.ts'
import type { Backups } from './backups.ts'
import { blockPath } from './blocks.ts'
import { letterIn, type Bundles } from './bundle.ts'
import type { Config } from './config.ts'
import type { Database } from './db.ts'
import { openDepot, prepare, type Depot, type Place } from './depot.ts'
import { Refusal, textOf } from './errors.ts'
import type { JobControl, Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import type { Pool } from './pool.ts'
import type { Servers, Unit } from './servers.ts'
import type { Tasks } from './tasks.ts'
import { inParallel } from './web.ts'

const compress = promisify(zstdCompress)
const decompress = promisify(zstdDecompress)
const WIDTH = 12
const AGAIN = 30 * 60 * 1000
const LETTER = 'server.json.zst'
const TABLES = ['tasks', 'players', 'visits', 'backups'] as const
const ID = /^[a-z0-9]{8}$/
const MOST_LETTER = 256 * 1024 * 1024
const AT_ONCE = 64
const portions = (names: string[]) =>
  Array.from({ length: Math.ceil(names.length / AT_ONCE) }, (_, index) => names.slice(index * AT_ONCE, (index + 1) * AT_ONCE))

export type Courier = ReturnType<typeof createCourier>

const paperOf = (id: string) => `${id}.json.zst`
const whereOf = (place: Place | null) =>
  place &&
  JSON.stringify(
    place.kind === 's3'
      ? [place.endpoint, place.bucket, place.folder, place.key]
      : [place.host, place.port, place.user, place.folder, place.key],
  )

export function createCourier({
  backups,
  bundles,
  config,
  db,
  jobs,
  live,
  pool,
  servers,
  tasks,
}: {
  backups: Backups
  bundles: Bundles
  config: Config
  db: Database
  jobs: Jobs
  live: Live
  pool: Pool
  servers: Servers
  tasks: Tasks
}) {
  let place = db.readSetting<Place>('depot')
  let active: string | null = null
  const queue = new Set<string>()
  const problems = new Map<string, Text>()
  const coming = new Set<string>()
  const listeners: ((unit: Unit, problem: Text) => void)[] = []
  const storeOf = (server: string) => join(config.folders.backups, server, 'blocks')

  const damaged = () => new Refusal(409, m`Ein Backup ist beschädigt und lässt sich nicht auslagern. Prüf deine Backups.`)
  const withDepot = async <T>(work: (depot: Depot) => Promise<T>): Promise<T> => {
    if (!place) throw new Refusal(409, m`Es ist keine Fernsicherung eingerichtet`)
    const depot = openDepot(place)
    try {
      return await work(depot)
    } finally {
      depot.close()
    }
  }

  const write = async (path: string, data: Buffer) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(`${path}.neu`, data)
    await rename(`${path}.neu`, path)
  }

  const damagedIn = async (server: string, names: string[]) => {
    const wrong: string[] = []
    await inParallel(
      portions(names),
      pool.width,
      async (part) => void wrong.push(...(await pool.run('checkBlocks', storeOf(server), part))),
    )
    return wrong
  }

  const sendBackup = async (depot: Depot, server: string, id: string, there: Map<string, number>, job: JobControl) => {
    const target = place
    const paper = await backups.paper(server, id)
    const lacking = (await backups.blocksIn(paper)).filter((hash) => !there.has(depot.blockName(hash)))
    if ((await damagedIn(server, lacking)).length > 0) throw damaged()
    let done = 0
    await inParallel(lacking, WIDTH, async (hash) => {
      job.signal.throwIfAborted()
      const data = await readFile(blockPath(storeOf(server), hash))
      await depot.put(`${server}/${depot.blockName(hash)}`, data)
      there.set(depot.blockName(hash), data.length)
      job.step(m`Blöcke werden übertragen`, ++done / lacking.length)
    })
    await depot.put(`${server}/${paperOf(id)}`, paper)
    there.set(paperOf(id), paper.length)
    if (place === target) backups.sent(server, id)
    live.changed(`servers/${server}/backups`)
  }

  const sweep = async (depot: Depot, server: string, there: Map<string, number>, job: JobControl) => {
    const dropped = backups.dropped(server)
    if (dropped.length === 0) return
    job.step(m`Alte Backups werden dort aufgeräumt`)
    for (const id of dropped)
      if (there.delete(paperOf(id))) {
        await depot.remove(`${server}/${paperOf(id)}`)
        job.signal.throwIfAborted()
      }
    const read = new Set<string>()
    const used = new Set<string>()
    for (const { id } of backups.known(server)) {
      const blocks = await backups.blocksOf(server, id).catch(() => null)
      if (!blocks) continue
      read.add(id)
      for (const hash of blocks) used.add(depot.blockName(hash))
    }
    for (const name of there.keys()) {
      const id = /^([\da-f-]{36})\.json\.zst$/.exec(name)?.[1]
      if (!id || read.has(id)) continue
      const paper = await depot.get(`${server}/${name}`)
      for (const hash of paper ? await backups.blocksIn(paper) : []) used.add(depot.blockName(hash))
    }
    const loose = [...there.keys()].filter((name) => name.startsWith('blocks/') && !used.has(name))
    await inParallel(loose, WIDTH, async (name) => {
      job.signal.throwIfAborted()
      await depot.remove(`${server}/${name}`)
    })
    backups.cleared(server, dropped)
  }

  const send = (server: string) => async (job: JobControl) =>
    withDepot(async (depot) => {
      job.step(m`Bestand wird verglichen`)
      const there = await depot.list(server)
      const target = place
      let problem: Refusal | null = null
      for (const { id, awayAt } of backups.known(server)) {
        if (there.has(paperOf(id))) {
          if (awayAt === null && place === target) backups.sent(server, id)
          continue
        }
        await sendBackup(depot, server, id, there, job).catch((error: unknown) => {
          if (!backups.known(server).some((entry) => entry.id === id)) return
          const isDamaged = (error as NodeJS.ErrnoException).code === 'ENOENT' || (error instanceof Refusal && error.status === 409)
          if (!isDamaged) throw error
          problem = damaged()
        })
      }
      await sweep(depot, server, there, job)
      if (!servers.units.has(server)) return
      await depot.put(`${server}/${LETTER}`, await compress(Buffer.from(JSON.stringify(bundles.letterOf(server, TABLES)))))
      if (problem) throw problem
    })

  const pump = async () => {
    if (active || !place) return
    for (const [server] of queue.entries()) {
      queue.delete(server)
      const unit = servers.units.get(server)
      if (!unit || !place || !backups.unsent(server)) continue
      active = server
      try {
        await jobs.start(null, m`Backups von ${unit.stored.name} auslagern`, send(server), true).done
        problems.delete(server)
      } catch (error) {
        const known = problems.has(server)
        problems.set(server, textOf(error))
        if (!known) for (const listener of listeners) listener(unit, textOf(error))
      } finally {
        active = null
        live.changed(`servers/${server}/backups`)
      }
    }
  }
  const want = (...ids: string[]) => {
    if (!place) return
    for (const id of ids) queue.add(id)
    setImmediate(() => void pump())
  }
  const wantAll = () => want(...[...servers.units.keys()].filter((id) => backups.unsent(id)))

  const timer = setInterval(wantAll, AGAIN)
  timer.unref()
  backups.onResult((unit, _problem, backup) => {
    if (backup) want(unit.stored.id)
  })
  backups.onDamage(async (server, blocks) => {
    if (!place) return
    await withDepot((depot) =>
      inParallel(blocks, WIDTH, async (hash) => {
        const data = await depot.get(`${server}/${depot.blockName(hash)}`)
        if (data) await write(blockPath(storeOf(server), hash), data)
      }),
    )
  })

  const readLetter = async (depot: Depot, id: string) => {
    const data = await depot.get(`${id}/${LETTER}`)
    const letter = data ? letterIn((await decompress(data, { maxOutputLength: MOST_LETTER })).toString('utf8')) : null
    return letter?.stored.id === id ? letter : null
  }

  const use = (next: Place | null) => {
    if (JSON.stringify(next) === JSON.stringify(place)) return
    const moved = whereOf(next) !== whereOf(place)
    place = next
    db.writeSetting('depot', next)
    problems.clear()
    if (moved) {
      backups.unsend()
      for (const id of servers.units.keys()) backups.cleared(id, backups.dropped(id))
    }
    wantAll()
    live.changed('servers', 'settings')
  }

  return {
    want,
    use,
    place: () => place,
    onProblem: (listener: (typeof listeners)[number]) => void listeners.push(listener),
    state: (server: string): AwayState => ({
      on: place !== null,
      busy: active === server || queue.has(server),
      problem: problems.get(server) ?? null,
    }),
    info: (): DepotInfo | null =>
      place && {
        kind: place.kind,
        address: place.kind === 's3' ? place.endpoint : place.host,
        port: place.kind === 's3' ? 443 : place.port,
        region: place.kind === 's3' ? place.region : '',
        bucket: place.kind === 's3' ? place.bucket : '',
        folder: place.folder,
        user: place.user,
        print: place.kind === 'sftp' ? place.print : '',
        sealed: place.key !== null,
      },
    async set(wish: Place, phrase: string) {
      const secret = wish.secret || (place?.kind === wish.kind ? place.secret : '')
      if (!secret) throw new Refusal(400, m`Hier fehlt etwas`, { secret: m`Trag das Passwort oder den Schlüssel ein` })
      use(await prepare({ ...wish, secret }, phrase, place?.key ?? null))
    },
    async list(isHere: (id: string) => boolean): Promise<DepotServer[]> {
      return withDepot(async (depot) => {
        const found: DepotServer[] = []
        const problems: unknown[] = []
        await inParallel(
          (await depot.folders()).filter((id) => ID.test(id)),
          WIDTH,
          async (id) => {
            const letter = await readLetter(depot, id).catch((error: unknown) => {
              if (error instanceof Refusal && error.status === 502) throw error
              problems.push(error)
              return null
            })
            if (!letter) return
            const { stored, tables } = letter
            found.push({
              id,
              name: stored.name,
              software: stored.software,
              version: stored.version,
              backups: tables.backups.length,
              last: Math.max(0, ...tables.backups.map(({ at }) => Number(at))),
              here: isHere(id),
            })
          },
        )
        if (found.length === 0 && problems.length > 0) throw problems[0]
        return found.sort((a, b) => b.last - a.last)
      })
    },
    bringBack(id: string) {
      if (!ID.test(id)) throw new Refusal(400, m`Diesen Server gibt es dort nicht`)
      if (servers.units.has(id)) throw new Refusal(409, m`Den Server gibt es hier schon. Seine Backups stehen bei ihm.`)
      if (coming.has(id)) throw new Refusal(409, m`Gerade läuft schon „${inner(m`Server zurückholen`)}“. Warte, bis das fertig ist.`)
      coming.add(id)
      const started = jobs.start(null, m`Server zurückholen`, async (job) =>
        withDepot(async (depot) => {
          job.step(m`Bestand wird gelesen`)
          const letter = await readLetter(depot, id)
          if (!letter) throw new Refusal(404, m`Diesen Server gibt es dort nicht`)
          const there = await depot.list(id)
          const { tables } = letter
          tables.backups = tables.backups
            .filter((row) => there.has(paperOf(String(row.id))))
            .map((row) => ({ ...row, away_at: Date.now() }))
          const newest = tables.backups.toSorted((a, b) => Number(b.at) - Number(a.at))[0]
          if (!newest) throw new Refusal(404, m`Dort liegt kein vollständiges Backup`)
          const root = join(config.folders.backups, id)
          const fresh = !existsSync(root)
          try {
            const blocks = new Set<string>()
            for (const { id: backup } of tables.backups) {
              const paper = await depot.get(`${id}/${paperOf(String(backup))}`)
              if (!paper) throw new Refusal(404, m`Dort liegt kein vollständiges Backup`)
              for (const hash of await backups.blocksIn(paper)) blocks.add(hash)
              await write(join(root, paperOf(String(backup))), paper)
            }
            let done = 0
            await inParallel([...blocks], WIDTH, async (hash) => {
              job.signal.throwIfAborted()
              const data = await depot.get(`${id}/${depot.blockName(hash)}`)
              if (data) await write(blockPath(storeOf(id), hash), data)
              job.step(m`Blöcke werden geholt`, ++done / blocks.size)
            })
            job.step(m`Blöcke werden geprüft`)
            const wrong = (await damagedIn(id, [...blocks])).length
            if (wrong > 0) throw new Refusal(409, m`${wrong} von ${blocks.size} Blöcken fehlen dort oder sind beschädigt`)
            await mkdir(servers.folderOf(id), { recursive: true })
            bundles.settle(letter)
            await backups.unfold(id, String(newest.id), job)
            await backups.measure(id)
            tasks.load(id)
            live.changed('servers')
            return { id }
          } catch (error) {
            if (servers.units.has(id)) await servers.remove(id)
            else if (fresh) await rm(root, { recursive: true, force: true })
            throw error
          }
        }),
      )
      const leave = () => void coming.delete(id)
      started.done.then(leave, leave)
      return started
    },
    remove(id: string, name: string) {
      if (!ID.test(id)) throw new Refusal(400, m`Diesen Server gibt es dort nicht`)
      return jobs.start(null, m`${name} aus der Fernsicherung löschen`, (job) =>
        withDepot(async (depot) => {
          const names = [...(await depot.list(id)).keys()].sort((a, b) => Number(a.startsWith('blocks/')) - Number(b.startsWith('blocks/')))
          let done = 0
          await inParallel(names, WIDTH, async (entry) => {
            job.signal.throwIfAborted()
            await depot.remove(`${id}/${entry}`)
            job.step(m`Blöcke werden gelöscht`, ++done / names.length)
          })
        }),
      )
    },
    open() {
      backups.rouse()
      wantAll()
    },
    close: () => clearInterval(timer),
  }
}
