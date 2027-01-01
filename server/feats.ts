import { join, relative } from 'node:path'
import type { Feats } from '../shared/types.ts'
import type { Database } from './db.ts'
import { listIn, readTextIn } from './fence.ts'
import { inParallel } from './web.ts'
import type { Worlds } from './worlds.ts'

const FRESH = 60_000
const MOST_FILES = 3000
const MOST_BYTES = 8 * 1024 * 1024
const MOST_SHOWN = 60
const GAME = 'minecraft:'

export function doneIn(text: string): Map<string, number | null> {
  const done = new Map<string, number | null>()
  try {
    const file = JSON.parse(text) as Record<string, { done?: boolean; criteria?: Record<string, string> } | number>
    for (const [id, entry] of Object.entries(file)) {
      if (typeof entry !== 'object' || !entry?.done || /:recipes\//.test(id)) continue
      const times = Object.values(entry.criteria ?? {})
        .map((at) => Date.parse(at.replace(/^(\S+) (\S+) ([+-]\d\d)(\d\d)$/, '$1T$2$3:$4')))
        .filter((at) => !Number.isNaN(at))
      done.set(id.startsWith(GAME) ? id.slice(GAME.length) : id, times.length > 0 ? Math.max(...times) : null)
    }
  } catch {
    return done
  }
  return done
}

export function createFeats({ db, worlds }: { db: Database; worlds: Worlds }) {
  const known = new Map<string, { until: number; work: Promise<Feats> }>()

  const read = async (server: string): Promise<Feats> => {
    const { advancements, root } = await worlds.placesOf(server)
    const folder = relative(root, advancements)
    const names = new Map(
      db
        .all<{ uuid: string; name: string }>('SELECT uuid, name FROM players WHERE server_id = ?', server)
        .map(({ uuid, name }) => [uuid, name]),
    )
    const files = (await listIn(root, folder).catch(() => []))
      .map(({ name }) => name)
      .filter((file) => names.has(file.replace(/\.json$/, '')))
      .slice(0, MOST_FILES)
    const people: Feats['people'] = []
    const reached = new Map<string, { uuid: string; at: number | null }[]>()
    await inParallel(files, 16, async (file) => {
      const uuid = file.replace(/\.json$/, '')
      const done = doneIn(await readTextIn(root, join(folder, file), MOST_BYTES).catch(() => ''))
      if (done.size === 0) return
      people.push({ uuid, name: names.get(uuid)!, done: [...done.keys()].filter((id) => !id.includes(':')).length })
      for (const [id, at] of done) {
        const list = reached.get(id) ?? []
        list.push({ uuid, at })
        reached.set(id, list)
      }
    })
    return {
      people: people.sort((a, b) => b.done - a.done || a.name.localeCompare(b.name)),
      reached: Object.fromEntries(
        [...reached].map(([id, list]) => [
          id,
          { count: list.length, by: list.sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).slice(0, MOST_SHOWN) },
        ]),
      ),
    }
  }

  return {
    list(server: string): Promise<Feats> {
      const saved = known.get(server)
      if (saved && saved.until > Date.now()) return saved.work
      const work = read(server)
      known.set(server, { until: Date.now() + FRESH, work })
      work.catch(() => known.delete(server))
      return work
    },
  }
}
