import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { PackOffer } from '../shared/meeting.ts'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { Config } from './config.ts'
import type { Content } from './content.ts'
import { filesBelow } from './backups.ts'
import { missing } from './errors.ts'
import type { Market } from './market.ts'
import { PACK_LOADER, type Packs } from './packs.ts'
import type { Servers } from './servers.ts'

interface Built {
  print: string
  number: string
  size: number
  mods: number
}

export type Offers = ReturnType<typeof createOffers>

export function createOffers(tools: { config: Config; content: Content; market: Market; packs: Packs; servers: Servers }) {
  const { config, content, market, packs, servers } = tools
  const folder = join(config.folders.cache, 'angebote')
  const building = new Map<string, Promise<Built>>()
  const fileOf = (server: string) => join(folder, `${server}.mrpack`)
  const noteOf = (server: string) => join(folder, `${server}.json`)
  const builtOf = async (server: string): Promise<Built | null> => {
    if (!existsSync(fileOf(server))) return null
    return readFile(noteOf(server), 'utf8').then(
      (text) => JSON.parse(text) as Built,
      () => null,
    )
  }

  const look = async (server: string) => {
    const { stored } = servers.need(server)
    const { page } = stored.settings
    if (!page.on || !page.pack || !PACK_LOADER[stored.software]) return null
    const found = (await content.known(server)).filter(({ name }) => !name.endsWith('.disabled'))
    await content.identify(server, found)
    return { stored, page, mods: found.filter(({ known }) => known.side !== 'server') }
  }
  type Seen = NonNullable<Awaited<ReturnType<typeof look>>>

  const printOf = async ({ stored, page, mods }: Seen) => {
    const root = servers.folderOf(stored.id)
    const byPath = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : 1)
    const { loader, settings, software, version } = stored
    const parts: unknown[] = [settings.name, software, version, loader, mods.toSorted(byPath).map(({ path, stamp }) => [path, stamp])]
    for (const name of page.packFolders) parts.push(name, (await filesBelow(root, undefined, name)).files.toSorted(byPath))
    return createHash('sha1').update(JSON.stringify(parts)).digest('hex')
  }
  const nextNumber = (last: string | undefined) => {
    const now = new Date()
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('.')
    if (!last?.startsWith(day)) return day
    return `${day}-${Number(last.split('-')[1] ?? 1) + 1}`
  }

  const build = async (server: string, seen: Seen, print: string, last: Built | null): Promise<Built> => {
    const { stored, page, mods } = seen
    const number = nextNumber(last?.number)
    const made = await packs.export(server, { name: stored.settings.name, number, folders: page.packFolders }, true)
    if (!made.complete && last) {
      made.body.destroy()
      return last
    }
    await mkdir(folder, { recursive: true })
    const fresh = `${fileOf(server)}.neu`
    try {
      await pipeline(made.body, createWriteStream(fresh))
      const built: Built = { print: made.complete ? print : '', number, size: (await stat(fresh)).size, mods: mods.length }
      await rename(fresh, fileOf(server))
      await writeFile(noteOf(server), JSON.stringify(built))
      return built
    } finally {
      await rm(fresh, { force: true })
    }
  }

  return {
    async show(server: string): Promise<PackOffer | null> {
      const seen = await look(server)
      if (!seen) return null
      const { stored, mods } = seen
      const { pack, software, version, loader } = stored
      const base = { version, loader: `${SOFTWARE_INFO[software].title} ${loader ?? ''}`.trim() }
      if (pack?.project && pack.source !== 'file') {
        const { files, project, release, source, title, number } = pack
        const page = (await market.projects(source, [project]).catch(() => null))?.get(project)?.page ?? null
        return {
          ...base,
          title,
          number,
          size: null,
          mods: null,
          url: page && source === 'modrinth' && release ? `${page.replace('/project/', '/modpack/')}/version/${release}` : page,
          extras: mods
            .filter(({ path }) => !(path in files))
            .map(({ known, path }) => ({ name: known.title ?? known.jar.name ?? basename(path, '.jar'), page: known.page })),
        }
      }
      const built = await builtOf(server)
      return {
        ...base,
        title: stored.settings.name,
        number: built?.number ?? null,
        size: built?.size ?? null,
        mods: mods.length,
        url: null,
        extras: [],
      }
    },
    async file(server: string): Promise<{ path: string; name: string; size: number }> {
      const seen = await look(server)
      if (!seen || (seen.stored.pack?.project && seen.stored.pack.source !== 'file')) throw missing(m`Dieses Paket`)
      const print = await printOf(seen)
      let built = await builtOf(server)
      if (built?.print !== print) {
        const work = building.get(server) ?? build(server, seen, print, built).finally(() => building.delete(server))
        building.set(server, work)
        built = await work
      }
      return { path: fileOf(server), name: `${seen.page.slug}.mrpack`, size: built.size }
    },
    async forget(server: string) {
      await Promise.all([fileOf(server), noteOf(server)].map((path) => rm(path, { force: true })))
    },
  }
}
