import { randomUUID } from 'node:crypto'
import { m } from '../shared/speech.ts'
import type { BoardNotice, NoticePlace, PublicNotice } from '../shared/types.ts'
import type { Database } from './db.ts'
import { missing } from './errors.ts'

export function createNotices(db: Database) {
  const list = () => db.readSetting<BoardNotice[]>('notices') ?? []
  return {
    list,
    shown: (place: NoticePlace, now = Date.now()): PublicNotice[] =>
      list()
        .filter(({ places, from, until }) => places.includes(place) && (from ?? 0) <= now && (until ?? Infinity) > now)
        .map(({ id, tone, title, text }) => ({ id, tone, title, text })),
    save(id: string | null, notice: Omit<BoardNotice, 'id'>) {
      const before = list()
      if (id && !before.some((entry) => entry.id === id)) throw missing(m`Diesen Hinweis`)
      db.writeSetting(
        'notices',
        id
          ? before.map((entry) => (entry.id === id ? { ...notice, id: randomUUID() } : entry))
          : [{ ...notice, id: randomUUID() }, ...before],
      )
    },
    remove(id: string) {
      const before = list()
      const gone = before.find((entry) => entry.id === id)
      if (!gone) throw missing(m`Diesen Hinweis`)
      db.writeSetting(
        'notices',
        before.filter((entry) => entry !== gone),
      )
      return gone.title
    },
  }
}
