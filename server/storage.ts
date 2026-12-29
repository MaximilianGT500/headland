import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Storage, Waste, Weight } from '../shared/storage.ts'
import type { Config } from './config.ts'
import type { Database } from './db.ts'
import type { Live } from './live.ts'
import type { Pool } from './pool.ts'
import { DRAWN, type Servers } from './servers.ts'

const DAY = 24 * 3_600_000
const FRESH = 60_000

export type Storages = ReturnType<typeof createStorages>

export function createStorages({
  config,
  db,
  live,
  pool,
  servers,
}: {
  config: Config
  db: Database
  live: Live
  pool: Pool
  servers: Servers
}) {
  const known = new Map<string, { at: number; days: number; value: Promise<Storage> }>()
  const drawingsOf = (server: string) => join(config.folders.cache, DRAWN, server)
  const look = async (server: string, days: number): Promise<Storage> => {
    const root = servers.folderOf(server)
    const before = Date.now() - days * DAY
    const [heaps, drawings, logs, reports] = await Promise.all([
      pool.run('weighServer', root),
      pool.run('weigh', drawingsOf(server)),
      pool.run('wasteIn', root, 'logs', before, false),
      pool.run('wasteIn', root, 'reports', before, false),
    ])
    const { bytes } = db.get<{ bytes: number | null }>('SELECT sum(added) AS bytes FROM backups WHERE server_id = ?', server)!
    return { at: Date.now(), heaps, backups: bytes ?? 0, drawings: drawings.bytes, waste: { logs, reports, drawings } }
  }
  return {
    async state(server: string, days: number): Promise<Storage> {
      servers.need(server)
      const last = known.get(server)
      if (last && last.days === days && Date.now() - last.at < FRESH) return last.value
      const value = look(server, days)
      known.set(server, { at: Date.now(), days, value })
      value.catch(() => known.delete(server))
      return value
    },
    async clean(server: string, kinds: Waste[], days: number): Promise<Weight> {
      const root = servers.folderOf(servers.need(server).stored.id)
      const total: Weight = { bytes: 0, files: 0 }
      for (const kind of kinds) {
        const gone =
          kind === 'drawings'
            ? await pool.run('weigh', drawingsOf(server))
            : await pool.run('wasteIn', root, kind, Date.now() - days * DAY, true)
        if (kind === 'drawings') await rm(drawingsOf(server), { recursive: true, force: true })
        total.bytes += gone.bytes
        total.files += gone.files
      }
      known.delete(server)
      live.changed(`servers/${server}/storage`)
      return total
    },
  }
}
