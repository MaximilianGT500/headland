import type { Config } from './config.ts'
import type { Database } from './db.ts'
import type { Web } from './web.ts'

const LATEST = 'https://api.github.com/repos/MaximilianGT500/headland/releases/latest'
const HALF_DAY = 12 * 60 * 60 * 1000

interface Known {
  version: string
  page: string
}

const partsOf = (version: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number) ?? null

export function isNewer(version: string, than: string): boolean {
  const [one, other] = [partsOf(version), partsOf(than)]
  if (!one || !other) return false
  const at = one.findIndex((part, index) => part !== other[index])
  return at >= 0 && one[at]! > other[at]!
}

export function createReleases({ config, db, web }: { config: Config; db: Database; web: Web }) {
  const wanted = () => (db.readSetting<boolean>('news') ?? true) && !config.demo && !config.nodeKey
  const look = async () => {
    if (!wanted()) return
    const { tag_name: tag, html_url: page } = await web.json<{ tag_name: string; html_url: string }>(LATEST, {
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2026-03-10' },
    })
    if (partsOf(tag) && page.startsWith('https://github.com/')) db.writeSetting('latest', { version: tag.replace(/^v/, ''), page })
  }
  const timer = setInterval(() => void look().catch(() => undefined), HALF_DAY)
  timer.unref()
  return {
    wanted,
    look,
    news(): Known | null {
      const known = wanted() ? db.readSetting<Known>('latest') : null
      return known && isNewer(known.version, config.version) ? known : null
    },
    close: () => clearInterval(timer),
  }
}
