import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SOFTWARE_INFO, type Software } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { Hit, Hits, MarketKind, Release, Side, Source } from '../shared/types.ts'
import type { Config } from './config.ts'
import type { Database } from './db.ts'
import { Refusal } from './errors.ts'
import type { Download, Web } from './web.ts'

const MODRINTH = 'https://api.modrinth.com/v2'
const CURSEFORGE = 'https://api.curseforge.com'
const MINECRAFT = 432
const PAGE = 20

const CURSE_CLASS: Record<MarketKind, string> = { mod: 'mc-mods', plugin: 'bukkit-plugins', modpack: 'modpacks', datapack: 'data-packs' }
const CURSE_LOADER: Partial<Record<Software, number>> = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 }
const CURSE_SORT = { relevance: 2, downloads: 6, updated: 3 } as const
const ICON_HOSTS = new Set(['cdn.modrinth.com', 'media.forgecdn.net'])
const ON_SERVER = [
  'client_and_server',
  'client_only_server_optional',
  'server_only',
  'server_only_client_optional',
  'dedicated_server_only',
  'client_or_server',
  'client_or_server_prefers_both',
  'unknown',
]

export type Order = keyof typeof CURSE_SORT

export interface Need {
  project: string | null
  release: string | null
  kind: 'required' | 'optional' | 'incompatible'
}

export interface FullRelease extends Release {
  source: Source
  project: string
  file: Download & { name: string }
  needs: Need[]
  side: Side
  serverPack: string | null
}

export interface ProjectInfo {
  source: Source
  id: string
  slug: string
  title: string
  text: string
  side: Side
  page: string
  icon: string | null
  kind: string
}

interface ModrinthVersion {
  id: string
  project_id: string
  name: string
  version_number: string
  version_type: 'release' | 'beta' | 'alpha'
  date_published: string
  game_versions: string[]
  loaders: string[]
  environment?: string
  dependencies: { version_id: string | null; project_id: string | null; dependency_type: string }[]
  files: { url: string; filename: string; primary: boolean; size: number; hashes: { sha1: string; sha512: string } }[]
}

interface ModrinthProject {
  id: string
  slug: string | null
  title: string
  description: string
  icon_url: string | null
  project_type: string
  client_side: string
  server_side: string
}

interface ModrinthHit {
  project_id: string
  slug: string | null
  title: string
  description: string
  author: string
  downloads: number
  date_modified: string
  icon_url: string | null
  environment?: string[]
  client_side: string
  server_side: string
}

interface CurseMod {
  id: number
  slug: string
  name: string
  summary: string
  classId: number
  downloadCount: number
  dateModified: string
  allowModDistribution: boolean | null
  authors: { name: string }[]
  logo: { thumbnailUrl: string; url: string } | null
  links: { websiteUrl: string }
}

export interface CurseFile {
  id: number
  modId: number
  displayName: string
  fileName: string
  releaseType: number
  fileDate: string
  fileLength: number
  downloadUrl: string | null
  gameVersions: string[]
  hashes: { value: string; algo: number }[]
  dependencies: { modId: number; relationType: number }[]
  serverPackFileId?: number | null
}

export type Market = ReturnType<typeof createMarket>

export function sideOf(environments: string[]): Side {
  if (environments.length === 0 || environments.includes('unknown')) return 'unknown'
  if (environments.every((entry) => entry === 'client_only' || entry === 'singleplayer_only')) return 'client'
  if (environments.every((entry) => entry === 'server_only' || entry === 'dedicated_server_only')) return 'server'
  return 'both'
}

const sideByOld = (client: string, server: string): Side =>
  server === 'unsupported'
    ? 'client'
    : client === 'unsupported'
      ? 'server'
      : client === 'unknown' || server === 'unknown'
        ? 'unknown'
        : 'both'

const curseSide = (tags: string[]): Side => {
  const client = tags.includes('Client')
  const server = tags.includes('Server')
  return client && !server ? 'client' : server && !client ? 'server' : client && server ? 'both' : 'unknown'
}

export function createMarket({ config, db, web }: { config: Config; db: Database; web: Web }) {
  const icons = new Map<string, string>()
  const remember = (source: Source, id: string, url: string | null | undefined) => {
    if (!url) return false
    if (icons.size > 20000) icons.clear()
    icons.set(`${source}-${id}`, url)
    return true
  }

  const curseKey = () => db.readSetting<string>('curseforge')
  const curse = async <T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
    const key = curseKey()
    if (!key) throw new Refusal(409, m`Für CurseForge fehlt der API-Schlüssel. Trag ihn unter Einstellungen ein.`)
    const address = `${CURSEFORGE}${path}`
    const work = async () => {
      const response = await web.ask(address, {
        method: init.method ?? 'GET',
        headers: { 'x-api-key': key, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
        ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      })
      if (response.status === 403) throw new Refusal(502, m`CurseForge nimmt den API-Schlüssel nicht an. Prüf ihn unter Einstellungen.`)
      if (response.status === 404) throw new Refusal(404, m`CurseForge kennt das nicht`)
      if (!response.ok) throw new Refusal(502, m`CurseForge antwortet mit ${response.status}`)
      return (await response.json()) as T
    }
    return init.body ? work() : web.remember(address, 10, work)
  }
  const curseClasses = () =>
    web.remember('curse:classes', 24 * 60, async () => {
      const { data } = await curse<{ data: { id: number; slug: string }[] }>(`/v1/categories?gameId=${MINECRAFT}&classesOnly=true`)
      return new Map(data.map(({ id, slug }) => [slug, id]))
    })

  const fromModrinth = (version: ModrinthVersion): FullRelease => {
    const file = version.files.find((entry) => entry.primary) ?? version.files[0]!
    return {
      source: 'modrinth',
      project: version.project_id,
      id: version.id,
      name: version.name,
      number: version.version_number,
      channel: version.version_type,
      publishedAt: Date.parse(version.date_published),
      gameVersions: version.game_versions,
      loaders: version.loaders,
      size: file.size,
      blocked: false,
      file: { name: file.filename, url: file.url, size: file.size, sha1: file.hashes.sha1, sha512: file.hashes.sha512 },
      needs: version.dependencies.flatMap((entry): Need[] =>
        entry.dependency_type === 'required' || entry.dependency_type === 'optional' || entry.dependency_type === 'incompatible'
          ? [{ project: entry.project_id, release: entry.version_id, kind: entry.dependency_type }]
          : [],
      ),
      side: version.environment ? sideOf([version.environment]) : 'unknown',
      serverPack: null,
    }
  }

  const fromCurse = (file: CurseFile): FullRelease => {
    const loaders = file.gameVersions
      .map((entry) => entry.toLowerCase())
      .filter((entry) => ['forge', 'fabric', 'quilt', 'neoforge'].includes(entry))
    return {
      source: 'curseforge',
      project: String(file.modId),
      id: String(file.id),
      name: file.displayName,
      number: file.displayName.replace(/\.(?:jar|zip)$/, ''),
      channel: file.releaseType === 1 ? 'release' : file.releaseType === 2 ? 'beta' : 'alpha',
      publishedAt: Date.parse(file.fileDate),
      gameVersions: file.gameVersions.filter((entry) => /^\d/.test(entry)),
      loaders,
      size: file.fileLength,
      blocked: !file.downloadUrl,
      file: {
        name: file.fileName,
        url: file.downloadUrl ?? '',
        size: file.fileLength,
        sha1: file.hashes.find(({ algo }) => algo === 1)?.value,
        md5: file.hashes.find(({ algo }) => algo === 2)?.value,
      },
      needs: file.dependencies.flatMap((entry): Need[] =>
        entry.relationType === 3 || entry.relationType === 2 || entry.relationType === 5
          ? [
              {
                project: String(entry.modId),
                release: null,
                kind: entry.relationType === 3 ? 'required' : entry.relationType === 2 ? 'optional' : 'incompatible',
              },
            ]
          : [],
      ),
      side: curseSide(file.gameVersions),
      serverPack: file.serverPackFileId ? String(file.serverPackFileId) : null,
    }
  }

  const post = <T>(path: string, body: unknown) =>
    web.json<T>(`${MODRINTH}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  const curseProject = (mod: CurseMod): ProjectInfo => ({
    source: 'curseforge',
    id: String(mod.id),
    slug: mod.slug,
    title: mod.name,
    text: mod.summary,
    side: 'unknown',
    page: mod.links.websiteUrl,
    icon: mod.logo?.thumbnailUrl ?? null,
    kind: String(mod.classId),
  })

  return {
    hasCurse: () => Boolean(curseKey()),
    async acceptsCurse(key: string) {
      const { status } = await web.ask(`${CURSEFORGE}/v1/categories?gameId=${MINECRAFT}&classesOnly=true`, {
        headers: { 'x-api-key': key, accept: 'application/json' },
      })
      return status !== 401 && status !== 403
    },

    async search(input: {
      source: Source
      kind: MarketKind
      q: string
      software: Software | null
      version: string | null
      order: Order
      page: number
    }): Promise<Hits> {
      const { source, kind, q, software, version, order, page } = input
      const loaders = software ? SOFTWARE_INFO[software].loaders : []
      if (source === 'modrinth') {
        const facets = [
          [`all_project_types:${kind}`],
          ...(kind !== 'datapack' && loaders.length > 0 ? [loaders.map((loader) => `categories:${loader}`)] : []),
          ...(version ? [[`versions:${version}`]] : []),
          ...(kind === 'mod' || kind === 'modpack' ? [ON_SERVER.map((entry) => `environment:${entry}`)] : []),
        ]
        const query = new URLSearchParams({
          query: q,
          facets: JSON.stringify(facets),
          index: q && order === 'relevance' ? 'relevance' : order === 'updated' ? 'updated' : 'downloads',
          limit: String(PAGE),
          offset: String(page * PAGE),
        })
        const found = await web.cached<{ hits: ModrinthHit[]; total_hits: number }>(`${MODRINTH}/search?${query}`, 5)
        return {
          total: found.total_hits,
          hits: found.hits.map((hit): Hit => ({
            source,
            id: hit.project_id,
            slug: hit.slug ?? hit.project_id,
            title: hit.title,
            text: hit.description,
            author: hit.author,
            downloads: hit.downloads,
            updatedAt: Date.parse(hit.date_modified),
            icon: remember(source, hit.project_id, hit.icon_url),
            page: `https://modrinth.com/project/${hit.slug ?? hit.project_id}`,
            side: hit.environment ? sideOf(hit.environment) : sideByOld(hit.client_side, hit.server_side),
          })),
        }
      }
      const classes = await curseClasses()
      const query = new URLSearchParams({
        gameId: String(MINECRAFT),
        classId: String(classes.get(CURSE_CLASS[kind]) ?? ''),
        searchFilter: q,
        sortField: String(CURSE_SORT[order]),
        sortOrder: 'desc',
        pageSize: String(PAGE),
        index: String(Math.min(page * PAGE, 10_000 - PAGE)),
        ...(version ? { gameVersion: version } : {}),
        ...(version && software && CURSE_LOADER[software] ? { modLoaderType: String(CURSE_LOADER[software]) } : {}),
      })
      const found = await curse<{ data: CurseMod[]; pagination: { totalCount: number } }>(`/v1/mods/search?${query}`)
      return {
        total: Math.min(found.pagination.totalCount, 10_000),
        hits: found.data.map((mod): Hit => ({
          source,
          id: String(mod.id),
          slug: mod.slug,
          title: mod.name,
          text: mod.summary,
          author: mod.authors.map(({ name }) => name).join(', '),
          downloads: mod.downloadCount,
          updatedAt: Date.parse(mod.dateModified),
          icon: remember(source, String(mod.id), mod.logo?.thumbnailUrl),
          page: mod.links.websiteUrl,
          side: 'unknown',
        })),
      }
    },

    async projects(source: Source, ids: string[]): Promise<Map<string, ProjectInfo>> {
      const wanted = [...new Set(ids)]
      const found = new Map<string, ProjectInfo>()
      for (let start = 0; start < wanted.length; start += 100) {
        const part = wanted.slice(start, start + 100)
        if (source === 'modrinth') {
          const list = await web.cached<ModrinthProject[]>(`${MODRINTH}/projects?ids=${encodeURIComponent(JSON.stringify(part))}`, 60)
          for (const project of list) {
            const info: ProjectInfo = {
              source,
              id: project.id,
              slug: project.slug ?? project.id,
              title: project.title,
              text: project.description,
              side: sideByOld(project.client_side, project.server_side),
              page: `https://modrinth.com/project/${project.slug ?? project.id}`,
              icon: project.icon_url,
              kind: project.project_type,
            }
            remember(source, project.id, project.icon_url)
            found.set(project.id, info)
            if (project.slug) found.set(project.slug, info)
          }
        } else {
          const { data } = await curse<{ data: CurseMod[] }>('/v1/mods', {
            method: 'POST',
            body: { modIds: part.map(Number), filterPcOnly: true },
          })
          for (const mod of data) {
            remember(source, String(mod.id), mod.logo?.thumbnailUrl)
            found.set(String(mod.id), curseProject(mod))
          }
        }
      }
      return found
    },

    async releases(source: Source, project: string, filter: { software: Software | null; version: string | null }): Promise<FullRelease[]> {
      const loaders = filter.software ? SOFTWARE_INFO[filter.software].loaders : []
      if (source === 'modrinth') {
        const query = new URLSearchParams({
          include_changelog: 'false',
          ...(loaders.length > 0 ? { loaders: JSON.stringify(loaders) } : {}),
          ...(filter.version ? { game_versions: JSON.stringify([filter.version]) } : {}),
        })
        const list = await web.cached<ModrinthVersion[]>(`${MODRINTH}/project/${encodeURIComponent(project)}/version?${query}`, 5)
        return list.map(fromModrinth).sort((a, b) => b.publishedAt - a.publishedAt)
      }
      const query = new URLSearchParams({
        pageSize: '50',
        ...(filter.version ? { gameVersion: filter.version } : {}),
        ...(filter.software && CURSE_LOADER[filter.software] ? { modLoaderType: String(CURSE_LOADER[filter.software]) } : {}),
      })
      const { data } = await curse<{ data: CurseFile[] }>(`/v1/mods/${Number(project)}/files?${query}`)
      return data.map(fromCurse).sort((a, b) => b.publishedAt - a.publishedAt)
    },

    async release(source: Source, project: string, id: string): Promise<FullRelease> {
      if (source === 'modrinth') return fromModrinth(await web.cached<ModrinthVersion>(`${MODRINTH}/version/${encodeURIComponent(id)}`, 60))
      return fromCurse((await curse<{ data: CurseFile }>(`/v1/mods/${Number(project)}/files/${Number(id)}`)).data)
    },

    async curseFiles(ids: number[]): Promise<FullRelease[]> {
      const { data } = await curse<{ data: CurseFile[] }>('/v1/mods/files', { method: 'POST', body: { fileIds: ids } })
      return data.map(fromCurse)
    },

    async byHashes(hashes: string[]): Promise<Map<string, FullRelease>> {
      if (hashes.length === 0) return new Map()
      const found = await post<Record<string, ModrinthVersion>>('/version_files', { hashes, algorithm: 'sha1' })
      return new Map(Object.entries(found).map(([hash, version]) => [hash, fromModrinth(version)]))
    },

    async byPrints(prints: number[]): Promise<Map<number, FullRelease>> {
      if (prints.length === 0 || !curseKey()) return new Map()
      const { data } = await curse<{ data: { exactMatches: { file: CurseFile & { fileFingerprint: number } }[] } }>(
        `/v1/fingerprints/${MINECRAFT}`,
        {
          method: 'POST',
          body: { fingerprints: prints },
        },
      )
      return new Map(data.exactMatches.map(({ file }) => [file.fileFingerprint, fromCurse(file)]))
    },

    async updates(hashes: string[], loaders: string[], version: string): Promise<Map<string, FullRelease>> {
      if (hashes.length === 0) return new Map()
      const found = await post<Record<string, ModrinthVersion>>('/version_files/update', {
        hashes,
        algorithm: 'sha1',
        loaders,
        game_versions: [version],
      })
      return new Map(Object.entries(found).map(([hash, entry]) => [hash, fromModrinth(entry)]))
    },

    async icon(source: Source, id: string): Promise<string | null> {
      if (!/^[\w-]{1,64}$/.test(id)) return null
      const file = join(config.folders.cache, 'icons', `${source}-${id}`)
      if (await stat(file).catch(() => null)) return file
      const address = icons.get(`${source}-${id}`) ?? (await this.projects(source, [id]).catch(() => null))?.get(id)?.icon
      if (!address || !URL.canParse(address) || !ICON_HOSTS.has(new URL(address).hostname)) return null
      const response = await web.ask(address).catch(() => null)
      const type = response?.headers.get('content-type') ?? ''
      if (!response?.ok || !/^image\/(?:png|jpeg|webp|gif)/.test(type)) return null
      const body = Buffer.from(await response.arrayBuffer())
      if (body.length > 2 * 1024 * 1024) return null
      await mkdir(join(config.folders.cache, 'icons'), { recursive: true })
      await writeFile(file, body)
      return file
    },
  }
}
