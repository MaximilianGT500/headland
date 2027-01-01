import { mkdir, rename, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { compareVersions, SOFTWARE_INFO, type Software } from '../shared/software.ts'
import { inner, m } from '../shared/speech.ts'
import type { PackChoice, PackInfo, PackUpdate, Side } from '../shared/types.ts'
import { filesBelow, type Backups } from './backups.ts'
import type { Config } from './config.ts'
import type { Content } from './content.ts'
import { Refusal } from './errors.ts'
import { listIn, removeIn, streamIn, writeIn } from './fence.ts'
import type { JobControl, Jobs } from './jobs.ts'
import type { FullRelease, Market } from './market.ts'
import type { Runtime } from './runtime.ts'
import { isUp, type Servers, type Unit } from './servers.ts'
import type { SoftwareCatalog } from './software.ts'
import { inParallel, type Download, type Web } from './web.ts'
import { openZip, safeName, zipParts, type Packing, type Zip, type ZipEntry } from './zip.ts'

const HOSTS = new Set([
  'cdn.modrinth.com',
  'github.com',
  'raw.githubusercontent.com',
  'gitlab.com',
  'edge.forgecdn.net',
  'mediafilez.forgecdn.net',
])
const LOADERS: Record<string, Software> = {
  'fabric-loader': 'fabric',
  'quilt-loader': 'quilt',
  forge: 'forge',
  neoforge: 'neoforge',
  'neo-forge': 'neoforge',
}
export const PACK_LOADER: Partial<Record<Software, string>> = {
  fabric: 'fabric-loader',
  quilt: 'quilt-loader',
  forge: 'forge',
  neoforge: 'neoforge',
}
const SMALL = 8 * 1024 * 1024
const CLIENT_FOLDERS = /^(?:resourcepacks|shaderpacks|screenshots)\//

interface PackFile {
  path: string
  file: Download
  size: number
}

export interface ResolvedPack {
  info: Omit<PackInfo, 'installedAt' | 'mods'>
  software: Software
  version: string
  loader: string | null
  files: PackFile[]
  overrides: string[]
  archive: string
  skipped: string[]
  blocked: { name: string; page: string | null }[]
}

interface ModrinthIndex {
  formatVersion: number
  game: string
  versionId: string
  name: string
  files: {
    path: string
    hashes: { sha1: string; sha512: string }
    env?: { client: string; server: string }
    downloads: string[]
    fileSize: number
  }[]
  dependencies: Record<string, string>
}

interface CurseManifest {
  minecraft: { version: string; modLoaders: { id: string; primary: boolean }[] }
  name: string
  version: string
  files: { projectID: number; fileID: number; required: boolean }[]
  overrides: string
}

export type Packs = ReturnType<typeof createPacks>

const modName = (path: string) =>
  path
    .split('/')
    .at(-1)!
    .replace(/\.jar$/, '')
    .replace(/[-_+ ]?(?:v|mc)?\d+(?:\.\d+)+.*$/i, '')

const OFF = '.disabled'
const plain = (name: string) => name.replace(/\.disabled$/, '')
const keyOf = (path: string) => modName(path).toLowerCase()
const versionIn = (path: string) => /\d+(?:\.\d+)+/.exec(path)?.[0] ?? '0'

export function diffOf(before: string[], after: string[]): Pick<PackUpdate, 'added' | 'removed' | 'changed'> {
  const mods = (paths: string[]) => new Map(paths.filter((path) => path.startsWith('mods/')).map((path) => [keyOf(path), path]))
  const old = mods(before)
  const now = mods(after)
  const sorted = (paths: string[]) => paths.map((path) => path.slice(5)).sort((a, b) => a.localeCompare(b, 'de'))
  return {
    added: sorted([...now].filter(([name]) => !old.has(name)).map(([, path]) => path)),
    removed: sorted([...old].filter(([name]) => !now.has(name)).map(([, path]) => path)),
    changed: sorted([...now].filter(([name, path]) => old.has(name) && old.get(name) !== path).map(([, path]) => path)),
  }
}

export function createPacks(tools: {
  config: Config
  servers: Servers
  market: Market
  web: Web
  jobs: Jobs
  runtime: Runtime
  software: SoftwareCatalog
  backups: Backups
  content: Content
}) {
  const { config, servers, market, web, jobs, runtime, software, backups, content } = tools

  const readModrinth = async (zip: Zip, archive: string): Promise<ResolvedPack> => {
    const index = JSON.parse((await zip.read(zip.find('modrinth.index.json')!)).toString('utf8')) as ModrinthIndex
    if (index.game !== 'minecraft' || index.formatVersion !== 1) throw new Refusal(400, m`Dieses Format von Modpack kennt Headland nicht`)
    const loader = Object.entries(index.dependencies).find(([name]) => LOADERS[name])
    const files: PackFile[] = []
    const skipped: string[] = []
    for (const entry of index.files) {
      const path = safeName(entry.path)
      const url = entry.downloads.find(
        (address) => URL.canParse(address) && address.startsWith('https://') && HOSTS.has(new URL(address).hostname),
      )
      if (!path || !url) throw new Refusal(400, m`Das Modpack will ${entry.path} von einer unerlaubten Adresse laden`)
      if (entry.env?.server === 'unsupported' || CLIENT_FOLDERS.test(path)) skipped.push(path)
      else
        files.push({
          path,
          size: entry.fileSize,
          file: { url, size: entry.fileSize, sha1: entry.hashes.sha1, sha512: entry.hashes.sha512 },
        })
    }
    return {
      info: { source: 'file', project: null, release: null, title: index.name, number: index.versionId },
      software: loader ? LOADERS[loader[0]]! : 'vanilla',
      version: index.dependencies.minecraft ?? '',
      loader: loader?.[1] ?? null,
      files,
      overrides: ['overrides/', 'server-overrides/'],
      archive,
      skipped,
      blocked: [],
    }
  }

  const readCurse = async (zip: Zip, archive: string): Promise<ResolvedPack> => {
    const manifest = JSON.parse((await zip.read(zip.find('manifest.json')!)).toString('utf8')) as CurseManifest
    const loader = (manifest.minecraft.modLoaders.find(({ primary }) => primary) ?? manifest.minecraft.modLoaders[0])?.id ?? ''
    const [, kind = '', number = ''] = /^(forge|neoforge|fabric|quilt)-(.+)$/.exec(loader) ?? []
    const wanted = manifest.files.filter(({ required }) => required !== false)
    const releases: FullRelease[] = []
    for (let start = 0; start < wanted.length; start += 200)
      releases.push(...(await market.curseFiles(wanted.slice(start, start + 200).map(({ fileID }) => fileID))))
    const projects = await market.projects(
      'curseforge',
      wanted.map(({ projectID }) => String(projectID)),
    )
    const sides = await market
      .byHashes(releases.flatMap(({ file }) => (file.sha1 ? [file.sha1] : [])))
      .catch(() => new Map<string, FullRelease>())
    const files: PackFile[] = []
    const skipped: string[] = []
    const blocked: ResolvedPack['blocked'] = []
    for (const release of releases) {
      const project = projects.get(release.project)
      const isMod = release.file.name.endsWith('.jar')
      const twin = release.file.sha1 ? sides.get(release.file.sha1) : undefined
      const path = `mods/${release.file.name.replace(/[/\\\0]/g, '_')}`
      if (!isMod || release.side === 'client' || twin?.side === 'client') skipped.push(path)
      else if (release.blocked && !twin)
        blocked.push({ name: project?.title ?? release.file.name, page: project ? `${project.page}/files/${release.id}` : null })
      else files.push({ path, size: release.size, file: twin && release.blocked ? twin.file : release.file })
    }
    return {
      info: { source: 'file', project: null, release: null, title: manifest.name, number: manifest.version },
      software: (kind || 'vanilla') as Software,
      version: manifest.minecraft.version,
      loader: number.replace(`${manifest.minecraft.version}-`, '') || null,
      files,
      overrides: [`${(manifest.overrides || 'overrides').replace(/\/+$/, '')}/`],
      archive,
      skipped,
      blocked,
    }
  }

  const read = async (archive: string): Promise<ResolvedPack> => {
    const zip = await openZip(archive)
    try {
      if (zip.find('modrinth.index.json')) return await readModrinth(zip, archive)
      if (zip.find('manifest.json')) return await readCurse(zip, archive)
      throw new Refusal(400, m`Das ist kein Modpack. Es fehlt modrinth.index.json oder manifest.json.`)
    } finally {
      await zip.close()
    }
  }

  const fetchPack = async (choice: PackChoice, job: JobControl | null): Promise<ResolvedPack> => {
    const release = await market.release(choice.source, choice.project, choice.release)
    if (release.blocked)
      throw new Refusal(409, m`Dieses Modpack darf nur auf CurseForge selbst heruntergeladen werden. Lad es dort und dann hier hoch.`)
    const archive = join(config.folders.cache, 'packs', `${choice.source}-${release.id.replace(/\W/g, '_')}.zip`)
    if (!(await stat(archive).catch(() => null))) {
      let got = 0
      await web.download(
        release.file,
        archive,
        (count) => job?.step(m`Modpack wird heruntergeladen`, release.size > 0 ? (got += count) / release.size : null),
        job?.signal,
      )
    }
    const pack = await read(archive)
    const title = (await market.projects(choice.source, [choice.project])).get(choice.project)?.title
    return {
      ...pack,
      info: {
        source: choice.source,
        project: choice.project,
        release: release.id,
        title: title ?? pack.info.title,
        number: release.number,
      },
    }
  }

  const sha1 = async (parts: AsyncIterable<Buffer> | Iterable<Buffer>) => {
    const sum = createHash('sha1')
    for await (const part of parts) sum.update(part)
    return sum.digest('hex')
  }

  const changedMods = async (root: string, before: string[]) => {
    const present = new Set((await listIn(root, 'mods').catch(() => [])).map(({ name }) => name))
    const fromPack = new Set(before)
    const own = new Map([...present].filter((name) => !fromPack.has(`mods/${plain(name)}`)).map((name) => [keyOf(plain(name)), name]))
    return new Map(
      before
        .filter((path) => /^mods\/[^/]+\.jar$/.test(path) && !present.has(path.slice(5)))
        .map((path) => {
          const off = `${path.slice(5)}${OFF}`
          return [keyOf(path), present.has(off) ? off : (own.get(keyOf(path)) ?? null)]
        }),
    )
  }

  const apply = async (unit: Unit, pack: ResolvedPack, job: JobControl) => {
    const root = servers.folderOf(unit.stored.id)
    const before = unit.stored.pack?.files ?? {}
    const byHand = await changedMods(root, Object.keys(before))
    const after: Record<string, string> = {}
    const kept: string[] = []
    const total = pack.files.reduce((sum, { size }) => sum + size, 0)
    let done = 0
    let count = 0
    await inParallel(pack.files, 8, async ({ path, file }) => {
      job.signal.throwIfAborted()
      after[path] = file.sha1 ?? ''
      const theirs = byHand.get(keyOf(path))
      const newer = theirs && compareVersions(versionIn(plain(theirs)), versionIn(path)) > 0
      if (theirs === null || newer) return void kept.push(theirs ? `mods/${theirs}` : path)
      const target = theirs?.endsWith(OFF) ? path + OFF : path
      await web.download(
        file,
        join(root, target),
        (bytes) => {
          done += bytes
          job.step(m`Mods werden geladen, ${count} von ${pack.files.length}`, total > 0 ? done / total : null)
        },
        job.signal,
      )
      count++
      if (!theirs) return
      if (theirs.endsWith(OFF)) kept.push(path)
      if (join('mods', theirs) !== target) await removeIn(root, join('mods', theirs))
    })

    job.step(m`Einstellungen werden übernommen`)
    const zip = await openZip(pack.archive)
    try {
      const chosen = new Map<string, ZipEntry>()
      for (const prefix of pack.overrides)
        for (const entry of zip.entries) {
          const path = !entry.folder && entry.name.startsWith(prefix) ? safeName(entry.name.slice(prefix.length)) : null
          if (path && !CLIENT_FOLDERS.test(path)) chosen.set(path, entry)
        }
      await inParallel([...chosen], 6, async ([path, entry]) => {
        const small = entry.size <= SMALL ? await zip.read(entry) : null
        const hash = await sha1(small ? [small] : ((await zip.stream(entry)) as AsyncIterable<Buffer>))
        const now = before[path]
          ? await streamIn(root, path).then(
              ({ body }) => sha1(body as AsyncIterable<Buffer>),
              () => null,
            )
          : null
        after[path] = hash
        if (now && now !== before[path] && now !== hash) return void kept.push(path)
        await writeIn(root, path, small ?? (await zip.stream(entry)))
      })
    } finally {
      await zip.close()
    }
    for (const path of Object.keys(before))
      if (!(path in after) && path.startsWith('mods/')) for (const name of [path, path + OFF]) await removeIn(root, name)
    unit.stored.pack = {
      ...pack.info,
      installedAt: Date.now(),
      mods: Object.keys(after).filter((path) => /^mods\/.*\.jar$/.test(path) && byHand.get(keyOf(path)) !== null).length,
      files: after,
    }
    servers.save(unit)
    return kept
  }

  const setUp = async (unit: Unit, wish: { software: Software; version: string; loader: string | null }, job: JobControl) => {
    const { id } = unit.stored
    const folder = servers.folderOf(id)
    await mkdir(folder, { recursive: true })
    const made = await software.install(folder, wish, job, (java, command, onLine) => runtime.once(id, java, command, onLine, job))
    Object.assign(unit.stored, {
      software: wish.software,
      version: made.version,
      loader: made.loader,
      build: made.build,
      java: made.java || unit.stored.java,
      launch: made.launch,
      ready: true,
    })
    servers.save(unit)
  }

  return {
    read,
    fetchPack,
    apply,
    setUp,

    async preview(choice: PackChoice) {
      const pack = await fetchPack(choice, null)
      return {
        title: pack.info.title,
        number: pack.info.number,
        software: pack.software,
        version: pack.version,
        loader: pack.loader,
        mods: pack.files.filter(({ path }) => path.startsWith('mods/')).length,
        size: pack.files.reduce((sum, { size }) => sum + size, 0),
        skipped: pack.skipped.filter((path) => path.startsWith('mods/')).length,
        blocked: pack.blocked,
      }
    },

    async updates(server: string): Promise<PackUpdate | null> {
      const { stored } = servers.need(server)
      const { pack } = stored
      if (!pack?.project || pack.source === 'file') return null
      const list = await market.releases(pack.source, pack.project, { software: null, version: null })
      const current = list.find(({ id }) => id === pack.release)
      const [latest] = list.filter(({ channel }) => channel === 'release' || channel === (current?.channel ?? 'release'))
      if (!latest || latest.id === pack.release || (current && latest.publishedAt <= current.publishedAt)) return null
      const next = await fetchPack({ source: pack.source, project: pack.project, release: latest.id }, null)
      const { file: _file, needs: _needs, project: _project, source: _source, side: _side, serverPack: _serverPack, ...release } = latest
      return {
        release,
        ...diffOf(
          Object.keys(pack.files),
          next.files.map(({ path }) => path),
        ),
      }
    },

    change(server: string, release: string) {
      const unit = servers.need(server)
      const { pack } = unit.stored
      if (!pack?.project || pack.source === 'file') throw new Refusal(409, m`Dieser Server läuft nicht mit einem Modpack aus dem Katalog`)
      if (isUp(unit.state)) throw new Refusal(409, m`Stopp den Server, bevor du das Modpack aktualisierst`)
      const choice: PackChoice = { source: pack.source, project: pack.project, release }
      return jobs.start(server, m`Modpack aktualisieren`, async (job) => {
        const next = await fetchPack(choice, job)
        await backups.make(unit, 'update', m`Vor ${next.info.title} ${next.info.number}`, job)
        const kept = await apply(unit, next, job)
        const { software: now, version, loader } = unit.stored
        if (now !== next.software || version !== next.version || (next.loader && !loader?.startsWith(next.loader)))
          await setUp(unit, { software: next.software, version: next.version, loader: next.loader }, job)
        servers.tell(unit)
        if (kept.length > 0)
          unit.console.note(
            kept.length === 1
              ? m`Deine Änderungen an einer Datei blieben erhalten: ${kept[0]}`
              : m`Deine Änderungen an ${kept.length} Dateien blieben erhalten: ${kept.slice(0, 5).join(', ')}`,
          )
        return kept
      })
    },

    async export(server: string, input: { name: string; number: string; folders: string[] }, players = false) {
      const { stored } = servers.need(server)
      const loaderName = PACK_LOADER[stored.software]
      if (!loaderName)
        throw new Refusal(
          409,
          m`Aus einem Server mit ${inner(SOFTWARE_INFO[stored.software].title)} entsteht kein Modpack. Das geht mit Fabric, Quilt, Forge und NeoForge.`,
        )
      const root = servers.folderOf(server)
      const present = (await content.known(server)).filter(({ name }) => !name.endsWith('.disabled'))
      await content.identify(server, present)
      const found = players ? present.filter(({ known }) => known.side !== 'server') : present
      const asked = await market.byHashes(found.map(({ known }) => known.sha1)).catch(() => null)
      const releases = asked ?? new Map<string, FullRelease>()
      const env = (side: Side) => ({
        client: side === 'server' ? 'unsupported' : 'required',
        server: side === 'client' ? 'unsupported' : 'required',
      })
      const listed = found.filter(({ known }) => releases.has(known.sha1))
      const index: ModrinthIndex = {
        formatVersion: 1,
        game: 'minecraft',
        versionId: input.number,
        name: input.name,
        files: listed.map(({ path, known }) => {
          const { file, size } = releases.get(known.sha1)!
          return { path, hashes: { sha1: file.sha1!, sha512: file.sha512! }, env: env(known.side), downloads: [file.url], fileSize: size }
        }),
        dependencies: { minecraft: stored.version, [loaderName]: stored.loader ?? '' },
      }
      const packings = async function* (): AsyncGenerator<Packing> {
        yield { name: 'modrinth.index.json', from: Buffer.from(JSON.stringify(index, null, 2)) }
        for (const { path, name, known } of found)
          if (!releases.has(known.sha1))
            yield { name: `${known.side === 'server' ? 'server-overrides' : 'overrides'}/${path}`, from: join(dirname(path), name), root }
        for (const folder of input.folders) {
          if (!/^[\w-]+$/.test(folder)) continue
          for (const file of (await filesBelow(root, undefined, folder)).files)
            yield { name: `overrides/${folder}/${file.path}`, from: join(folder, file.path), root }
        }
      }
      return {
        name: `${input.name} ${input.number}.mrpack`,
        body: Readable.from(zipParts(packings())),
        bundled: found.length - listed.length,
        complete: asked !== null,
      }
    },

    async fromUpload(upload: string): Promise<ResolvedPack> {
      const archive = join(config.folders.cache, 'packs', `datei-${randomUUID()}.zip`)
      await mkdir(dirname(archive), { recursive: true })
      await rename(upload, archive)
      return read(archive)
    },
  }
}
