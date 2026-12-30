import { SOFTWARE_INFO } from '../shared/software.ts'
import { m, packText } from '../shared/speech.ts'
import type { Config } from './config.ts'
import type { Content } from './content.ts'
import type { Database } from './db.ts'
import { reasonOf } from './errors.ts'
import type { Jobs } from './jobs.ts'
import type { Notify } from './notify.ts'
import type { Releases } from './release.ts'
import type { Servers } from './servers.ts'

const HOUR = 60 * 60_000
const EVERY = 12 * HOUR
const FIRST = 10 * 60_000

export type Updates = ReturnType<typeof createUpdates>

export function createUpdates({
  config,
  content,
  db,
  jobs,
  notify,
  releases,
  servers,
}: {
  config: Config
  content: Content
  db: Database
  jobs: Jobs
  notify: Notify
  releases: Releases
  servers: Servers
}) {
  const round = async () => {
    if (!(db.readSetting<boolean>('news') ?? true)) return
    await releases.look().catch(() => undefined)
    const news = releases.news()
    if (news && db.readSetting<string>('told:headland') !== news.version) {
      db.writeSetting('told:headland', news.version)
      notify.update(null, m`Headland ${news.version} ist da`, m`Du hast ${config.version}.`)
    }
    for (const unit of [...servers.units.values()]) {
      const { id, name, ready, software } = unit.stored
      if (!ready || !SOFTWARE_INFO[software].content || jobs.of(id)) continue
      try {
        const before = db.readSetting<number>(`told:${id}`) ?? 0
        const count = await content.checkUpdates(id)
        if (count !== before) db.writeSetting(`told:${id}`, count)
        if (count > before)
          notify.update(unit, m`${{ n: count, one: m`Update`, many: m`Updates` }} für ${name}`, m`Mods und Plugins haben neue Versionen.`)
      } catch (error) {
        console.error(`${name}:`, packText(reasonOf(error)))
      }
    }
  }
  const safely = () => void round().catch(() => undefined)
  const first = config.demo ? null : setTimeout(safely, FIRST)
  const timer = config.demo ? null : setInterval(safely, EVERY)
  first?.unref()
  timer?.unref()
  return {
    round,
    close() {
      if (first) clearTimeout(first)
      if (timer) clearInterval(timer)
    },
  }
}
