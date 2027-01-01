import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { StockFind, StockState } from '../shared/stock.ts'
import type { Job } from '../shared/types.ts'
import type { Config } from './config.ts'
import { Refusal } from './errors.ts'
import { listIn, statIn } from './fence.ts'
import type { Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import type { Players } from './players.ts'
import type { Pool } from './pool.ts'
import { DRAWN, type Servers } from './servers.ts'
import { inParallel } from './web.ts'
import { activeWorld, dimensionsOf, placesOf, type Worlds } from './worlds.ts'

const REGION = /^r\.-?\d+\.-?\d+\.mca$/
const ITEM = /^[a-z0-9_.-]{1,64}(?::[a-z0-9_./-]{1,150})?$/
const EMPTY: StockState = { at: null, world: '', holders: 0, items: 0, lines: [] }

export type Stock = ReturnType<typeof createStock>

export function createStock({
  config,
  jobs,
  live,
  players,
  pool,
  servers,
  worlds,
}: {
  config: Config
  jobs: Jobs
  live: Live
  players: Players
  pool: Pool
  servers: Servers
  worlds: Worlds
}) {
  const folderOf = (server: string) => join(config.folders.cache, DRAWN, server, 'bestand')
  const sumOf = (server: string) => join(folderOf(server), 'summe.json')
  const counting = new Map<string, Job>()
  const need = (server: string) => {
    const unit = servers.need(server)
    if (SOFTWARE_INFO[unit.stored.software].proxy) throw new Refusal(409, m`Ein Proxy hat keine Welten`)
    return unit
  }

  return {
    async state(server: string): Promise<StockState> {
      need(server)
      return readFile(sumOf(server), 'utf8').then(
        (text) => JSON.parse(text) as StockState,
        () => EMPTY,
      )
    },
    count(server: string): { job: Job } {
      const unit = need(server)
      const before = counting.get(server)
      if (before) return { job: before }
      const { job, done } = jobs.start(
        server,
        m`Gegenstände zählen`,
        async ({ signal, step }) => {
          const at = Date.now()
          if (unit.state === 'running') {
            step(m`Der Server speichert die Welt`)
            await worlds.saveNow(server).catch(() => undefined)
          }
          const root = servers.folderOf(server)
          const world = await activeWorld(root)
          const parts = (
            await Promise.all(
              (await dimensionsOf(root, world)).map(async ({ id, folder }) =>
                (
                  await Promise.all(
                    ['region', 'entities'].map(async (kind) =>
                      (await listIn(root, relative(root, join(folder, kind))).catch(() => []))
                        .map(({ name }) => name)
                        .filter((file) => REGION.test(file))
                        .map((file) => ({
                          id,
                          path: relative(root, join(folder, kind, file)),
                          label: `${id.replace(/\W+/g, '_')}.${kind}.${file.slice(0, -4)}`,
                        })),
                    ),
                  )
                ).flat(),
              ),
            )
          ).flat()
          const kept: string[] = []
          let ready = 0
          await inParallel(parts, pool.width, async ({ id, path, label }) => {
            signal.throwIfAborted()
            const counted = await pool.run('countRegion', root, path, id, folderOf(server), label)
            if (counted) kept.push(counted)
            step(m`Kisten werden gezählt`, ++ready / parts.length)
          })
          const playerData = relative(root, placesOf(root, world).playerData)
          if (await statIn(root, playerData).catch(() => null))
            kept.push(await pool.run('countPlayers', root, playerData, [...(await players.names(server))], folderOf(server)))
          const sums = await pool.run('sumStock', folderOf(server), kept)
          await mkdir(folderOf(server), { recursive: true })
          await writeFile(`${sumOf(server)}.neu`, JSON.stringify({ at, world, ...sums } satisfies StockState))
          await rename(`${sumOf(server)}.neu`, sumOf(server))
          live.changed(`servers/${server}/stock`)
        },
        true,
      )
      counting.set(server, job)
      void done.then(
        () => counting.delete(server),
        () => counting.delete(server),
      )
      return { job }
    },
    async find(server: string, item: string): Promise<StockFind> {
      need(server)
      if (!ITEM.test(item)) throw new Refusal(400, m`So heißt kein Gegenstand`)
      return pool.run('findStock', folderOf(server), item.replace(/^minecraft:/, ''))
    },
  }
}
