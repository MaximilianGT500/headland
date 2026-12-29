import { readdir, stat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { hasForm } from '../shared/forms/index.ts'
import type { ContentKind } from '../shared/software.ts'
import type { ConfigFile } from '../shared/types.ts'
import { readProperties } from './properties.ts'

const DEEPEST = 3
const MOST = 200
const LARGEST = 1024 * 1024
const MAIN = /(?:^|\/)(?:config|settings|options|common|general)[^/]*$/i

const clean = (text: string) => text.toLowerCase().replace(/[-_ ]/g, '')
export function belongs(entry: string, names: string[]): boolean {
  const stem = entry.replace(/\.[^.]+$/, '').toLowerCase()
  return names.some((name) => {
    const wanted = name.toLowerCase()
    return (
      clean(stem) === clean(wanted) ||
      clean(entry) === clean(wanted) ||
      (stem.startsWith(wanted) && /^[-_.]/.test(stem.slice(wanted.length)))
    )
  })
}

const entriesOf = (path: string) => readdir(path, { withFileTypes: true }).catch(() => [])

export async function configsOf(root: string, kind: ContentKind, names: string[]): Promise<ConfigFile[]> {
  const found: ConfigFile[] = []
  const take = async (path: string) => {
    if (!hasForm(path) || found.length >= MOST) return
    const info = await stat(join(root, path)).catch(() => null)
    if (info?.isFile() && info.size > 0 && info.size <= LARGEST) found.push({ path, size: info.size, changedAt: Math.round(info.mtimeMs) })
  }
  const walk = async (folder: string, depth: number) => {
    for (const entry of await entriesOf(join(root, folder))) {
      const path = posix.join(folder, entry.name)
      if (entry.isDirectory()) {
        if (depth < DEEPEST) await walk(path, depth + 1)
      } else await take(path)
    }
  }
  const level = (await readProperties(root))['level-name'] || 'world'
  const world = /^[^/\\]+$/.test(level) && level !== '..' ? level : 'world'
  for (const place of kind === 'plugin' ? ['plugins'] : ['config', posix.join(world, 'serverconfig')])
    for (const entry of await entriesOf(join(root, place))) {
      if (!belongs(entry.name, names)) continue
      const path = posix.join(place, entry.name)
      if (entry.isDirectory()) await walk(path, 1)
      else await take(path)
    }
  const rank = ({ path }: ConfigFile) => (MAIN.test(path) ? 0 : 1) + path.split('/').length * 2
  return found.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path))
}
