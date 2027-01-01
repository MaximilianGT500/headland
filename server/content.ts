import { basename, join } from 'node:path'
import { SOFTWARE_INFO, type ContentKind } from '../shared/software.ts'
import { inner, m } from '../shared/speech.ts'
import type { ConfigFile, ContentFile, ContentState, ReadyFile, Side, Source } from '../shared/types.ts'
import type { Backups } from './backups.ts'
import type { Database } from './db.ts'
import type { Swap } from './detective.ts'
import { missing, reasonOf, Refusal } from './errors.ts'
import { listIn, makeIn, removeIn, renameIn, statIn } from './fence.ts'
import type { Files } from './files.ts'
import { missingOf, readJar, type JarInfo } from './jars.ts'
import type { JobControl, Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import type { FullRelease, Market, ProjectInfo } from './market.ts'
import type { Pool } from './pool.ts'
import type { Servers, Unit } from './servers.ts'
import { configsOf } from './tuning.ts'
import { inParallel, type Web } from './web.ts'
import { activeWorld, type Worlds } from './worlds.ts'

const OFF = '.disabled'
const ASK_AGAIN = 10 * 60 * 1000
const GEYSER = 'https://download.geysermc.org/v2/projects'

interface Known {
  jar: JarInfo
  sha1: string
  source: Source | null
  project: string | null
  release: string | null
  number: string | null
  title: string | null
  side: Side
  page: string | null
  icon: boolean
  askedAt: number
}

export type Content = ReturnType<typeof createContent>

export function createContent(tools: {
  db: Database
  servers: Servers
  files: Files
  worlds: Worlds
  market: Market
  pool: Pool
  jobs: Jobs
  live: Live
  backups: Backups
  web: Web
}) {
  const { db, servers, worlds, market, pool, jobs, live, backups, web } = tools
  const updates = new Map<string, { at: number; found: Map<string, FullRelease> }>()
  let sieve: ((server: string, swaps: Swap[], job: JobControl) => Promise<FullRelease[]>) | null = null

  const placeOf = (server: string): { unit: Unit; root: string; folder: string; kind: ContentKind; loaders: string[] } => {
    const unit = servers.need(server)
    const { folder, content, loaders } = SOFTWARE_INFO[unit.stored.software]
    if (!folder || !content) throw new Refusal(400, m`Vanilla lädt keine Mods oder Plugins. Wechsle zu Paper oder Fabric.`)
    return { unit, root: servers.folderOf(server), folder, kind: content, loaders }
  }
  const changed = (server: string) => live.changed(`servers/${server}/content`)

  const remember = (server: string, path: string, stamp: string, known: Known) =>
    void db.run(
      `INSERT INTO content (server_id, path, stamp, record) VALUES (?, ?, ?, ?)
       ON CONFLICT (server_id, path) DO UPDATE SET stamp = excluded.stamp, record = excluded.record`,
      server,
      path,
      stamp,
      JSON.stringify(known),
    )

  const scan = async (server: string) => {
    const { root, folder, kind } = placeOf(server)
    const present = new Set((await listIn(root, folder).catch(() => [])).map(({ name }) => name))
    const names = [...present].filter(
      (name) => /\.jar$/i.test(name) || (/\.jar\.disabled$/i.test(name) && !present.has(name.slice(0, -OFF.length))),
    )
    const rows = new Map(
      db
        .all<{ path: string; stamp: string; record: string }>('SELECT path, stamp, record FROM content WHERE server_id = ?', server)
        .map((row) => [row.path, row]),
    )
    const found: { path: string; name: string; size: number; stamp: string; known: Known }[] = []
    await inParallel(names, 8, async (name) => {
      const path = `${folder}/${name.replace(/\.disabled$/, '')}`
      const file = join(folder, name)
      const info = await statIn(root, file).catch(() => null)
      if (!info?.isFile()) return
      const stamp = `${info.size}:${Math.round(info.mtimeMs)}`
      const row = rows.get(path)
      if (row?.stamp === stamp) {
        found.push({ path, name, size: info.size, stamp, known: JSON.parse(row.record) as Known })
        return
      }
      const sha1 = await pool.run('hashFile', file, 'sha1', root).catch(() => null)
      if (!sha1) return
      const jar = await readJar(root, file, kind)
      const known: Known = {
        jar,
        sha1,
        source: null,
        project: null,
        release: null,
        number: null,
        title: null,
        side: jar.side,
        page: null,
        icon: false,
        askedAt: 0,
      }
      remember(server, path, stamp, known)
      found.push({ path, name, size: info.size, stamp, known })
    })
    const listed = new Set(found.map(({ path }) => path))
    for (const path of rows.keys()) if (!listed.has(path)) db.run('DELETE FROM content WHERE server_id = ? AND path = ?', server, path)
    return found
  }

  const titlesOf = async (releases: FullRelease[]) => {
    const found = new Map<string, ProjectInfo>()
    for (const source of ['modrinth', 'curseforge'] as const) {
      const ids = releases.filter((release) => release.source === source).map(({ project }) => project)
      if (ids.length === 0) continue
      for (const [id, info] of await market.projects(source, ids).catch(() => new Map<string, ProjectInfo>()))
        found.set(`${source}:${id}`, info)
    }
    return found
  }

  const identify = async (server: string, found: Awaited<ReturnType<typeof scan>>) => {
    const unknown = found.filter(({ known }) => !known.source && Date.now() - known.askedAt > ASK_AGAIN)
    if (unknown.length === 0) return
    const { root, folder } = placeOf(server)
    try {
      const byHash = await market.byHashes(unknown.map(({ known }) => known.sha1))
      const rest = unknown.filter(({ known }) => !byHash.has(known.sha1))
      const prints = new Map<number, FullRelease>()
      const printOf = new Map<string, number>()
      if (rest.length > 0 && market.hasCurse()) {
        await inParallel(rest, pool.width, async (file) => {
          const print = await pool.run('fingerprint', root, join(folder, file.name)).catch(() => null)
          if (print !== null) printOf.set(file.path, print)
        })
        for (const [print, release] of await market.byPrints([...printOf.values()]).catch(() => new Map<number, FullRelease>()))
          prints.set(print, release)
      }
      const releaseOf = (file: (typeof unknown)[number]) => byHash.get(file.known.sha1) ?? prints.get(printOf.get(file.path) ?? -1)
      const projects = await titlesOf(unknown.flatMap((file) => releaseOf(file) ?? []))
      for (const file of unknown) {
        const release = releaseOf(file)
        const project = release && projects.get(`${release.source}:${release.project}`)
        Object.assign(file.known, {
          askedAt: Date.now(),
          ...(release
            ? {
                source: release.source,
                project: release.project,
                release: release.id,
                number: release.number,
                title: project?.title ?? null,
                side: release.side !== 'unknown' ? release.side : project && project.side !== 'unknown' ? project.side : file.known.side,
                page: project?.page ?? null,
                icon: Boolean(project?.icon),
              }
            : {}),
        } satisfies Partial<Known>)
        remember(server, file.path, file.stamp, file.known)
      }
    } catch (error) {
      for (const file of unknown) file.known.askedAt = Date.now() - ASK_AGAIN + 60_000
      console.error('Mods zuordnen:', reasonOf(error))
    }
  }

  const list = async (server: string): Promise<ContentState> => {
    const { kind } = placeOf(server)
    const found = await scan(server)
    await identify(server, found)
    const fresh = updates.get(server)
    const listed = found
      .map(({ path, name, size, known }): ContentFile => {
        const update = fresh?.found.get(known.sha1)
        return {
          path,
          file: name,
          name: known.title ?? known.jar.name ?? basename(path, '.jar'),
          id: known.jar.id,
          version: known.jar.version ?? known.number,
          text: known.jar.text,
          enabled: !name.endsWith(OFF),
          size,
          kind,
          source: known.source,
          project: known.project,
          side: known.side,
          page: known.page,
          icon: known.icon,
          update: update && update.id !== known.release ? { release: update.id, number: update.number } : null,
          needs: known.jar.needs,
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'de'))
    const active = found.filter(({ name }) => !name.endsWith(OFF))
    const byId = Map.groupBy(
      active.filter(({ known }) => known.jar.id),
      ({ known }) => known.jar.id!,
    )
    return {
      files: listed,
      missing: missingOf(
        active.map(({ known, path }) => ({
          id: known.jar.id,
          needs: known.jar.needs,
          brings: known.jar.brings,
          name: known.title ?? known.jar.name ?? basename(path),
        })),
      ),
      doubles: [...byId.values()].filter((group) => group.length > 1).map((group) => group.map(({ path }) => path)),
      checkedAt: fresh?.at ?? null,
    }
  }

  const nameFor = (release: FullRelease) => {
    const name = release.file.name.replace(/[/\\\0]/g, '_')
    return /\.jar$/i.test(name) ? name : `${name}.jar`
  }

  const pick = async (server: string, source: Source, project: string): Promise<FullRelease | null> => {
    const { unit } = placeOf(server)
    const { software, version } = unit.stored
    const list = await market.releases(source, project, { software, version: SOFTWARE_INFO[software].proxy ? null : version })
    return list.find(({ channel }) => channel === 'release') ?? list[0] ?? null
  }

  const plan = async (server: string, first: FullRelease) => {
    const present = await scan(server)
    await identify(server, present)
    const installed = new Set(present.flatMap(({ known }) => (known.project ? [`${known.source}:${known.project}`] : [])))
    const chosen = new Map([[`${first.source}:${first.project}`, first]])
    const unsolved: string[] = []
    const queue = [first]
    while (queue.length > 0) {
      const release = queue.shift()!
      for (const need of release.needs) {
        if (need.kind !== 'required') continue
        const project = need.project ?? (need.release ? (await market.release(release.source, '', need.release)).project : null)
        if (!project) continue
        const key = `${release.source}:${project}`
        if (installed.has(key) || chosen.has(key)) continue
        const found = await pick(server, release.source, project).catch(() => null)
        if (!found) {
          unsolved.push(project)
          continue
        }
        chosen.set(key, found)
        queue.push(found)
      }
    }
    return { releases: [...chosen.values()], unsolved }
  }

  const learn = async (server: string, path: string, file: string, release: FullRelease, project: ProjectInfo | undefined) => {
    const { root, kind } = placeOf(server)
    const [info, jar, sha1] = await Promise.all([
      statIn(root, file),
      readJar(root, file, kind),
      release.file.sha1 ?? pool.run('hashFile', file, 'sha1', root),
    ])
    if (!info) throw missing(m`Diese Datei`)
    remember(server, path, `${info.size}:${Math.round(info.mtimeMs)}`, {
      jar,
      sha1,
      source: release.source,
      project: release.project,
      release: release.id,
      number: release.number,
      title: project?.title ?? null,
      side: release.side !== 'unknown' ? release.side : project && project.side !== 'unknown' ? project.side : jar.side,
      page: project?.page ?? null,
      icon: Boolean(project?.icon),
      askedAt: Date.now(),
    })
  }

  const put = async (server: string, releases: FullRelease[], job: JobControl) => {
    const { root, folder } = placeOf(server)
    await makeIn(root, folder)
    const before = await scan(server)
    await identify(server, before)
    const projects = await titlesOf(releases)
    const blocked = releases.filter((release) => release.blocked)
    if (blocked.length > 0)
      throw new Refusal(
        409,
        m`${blocked.map((release) => release.file.name).join(', ')} darf nur auf CurseForge selbst heruntergeladen werden. Lad die Datei dort und zieh sie hier hinein.`,
      )
    const total = releases.reduce((sum, { size }) => sum + size, 0)
    let done = 0
    await inParallel(releases, 6, async (release) => {
      const old = before.find(({ known }) => known.source === release.source && known.project === release.project)
      const off = old?.name.endsWith(OFF) ?? false
      const file = join(folder, nameFor(release) + (off ? OFF : ''))
      await web.download(
        release.file,
        join(root, file),
        (count) => {
          done += count
          job.step(release.name, total > 0 ? done / total : null)
        },
        job.signal,
      )
      if (old && join(folder, old.name) !== file) await removeIn(root, join(folder, old.name))
      await learn(server, `${folder}/${nameFor(release)}`, file, release, projects.get(`${release.source}:${release.project}`))
    })
    updates.delete(server)
    changed(server)
  }

  const located = async (server: string, path: string) => {
    const { root, folder } = placeOf(server)
    const name = basename(path).replace(/\.disabled$/, '')
    const on = join(folder, name)
    const isThere = (file: string) =>
      statIn(root, file).then(
        (info) => info?.isFile() ?? false,
        () => false,
      )
    if (/\.jar$/i.test(name)) {
      if (await isThere(on)) return { root, on, off: on + OFF, enabled: true }
      if (await isThere(on + OFF)) return { root, on, off: on + OFF, enabled: false }
    }
    throw missing(m`Diese Datei`)
  }

  const configs = async (server: string, path: string): Promise<ConfigFile[]> => {
    const { root, kind } = placeOf(server)
    const file = (await scan(server)).find((entry) => entry.path === path)
    if (!file) throw missing(m`Diese Datei`)
    const { id, name } = file.known.jar
    return configsOf(root, kind, [...new Set([id, name].filter((entry) => entry !== null))])
  }

  return {
    configs,
    list,
    async checkUpdates(server: string) {
      const { unit, loaders } = placeOf(server)
      const found = await scan(server)
      await identify(server, found)
      const hashes = found.filter(({ known }) => known.source === 'modrinth').map(({ known }) => known.sha1)
      const fresh = await market.updates(hashes, loaders, unit.stored.version)
      const curse = found.filter(({ known }) => known.source === 'curseforge')
      if (market.hasCurse())
        await inParallel(curse, 4, async ({ known }) => {
          const latest = await pick(server, 'curseforge', known.project!).catch(() => null)
          if (latest && !latest.blocked) fresh.set(known.sha1, latest)
        })
      updates.set(server, { at: Date.now(), found: fresh })
      changed(server)
      return [...fresh].filter(([hash, release]) => found.some(({ known }) => known.sha1 === hash && known.release !== release.id)).length
    },

    async ready(server: string, version: string): Promise<ReadyFile[]> {
      const { unit, loaders } = placeOf(server)
      const { software } = unit.stored
      const found = await scan(server)
      await identify(server, found)
      const hashes = found.filter(({ known }) => known.source === 'modrinth').map(({ known }) => known.sha1)
      const fitting = await market.updates(hashes, loaders, version)
      const answers = new Map<string, { state: ReadyFile['state']; number: string | null }>()
      await inParallel(found, 4, async ({ path, known }) => {
        if (known.source === 'modrinth') {
          const release = fitting.get(known.sha1)
          answers.set(path, release ? { state: 'ready', number: release.number } : { state: 'missing', number: null })
        } else if (known.source === 'curseforge' && market.hasCurse()) {
          const list = await market.releases('curseforge', known.project!, { software, version }).catch(() => null)
          answers.set(
            path,
            list === null
              ? { state: 'unknown', number: null }
              : list[0]
                ? { state: 'ready', number: list[0].number }
                : { state: 'missing', number: null },
          )
        }
      })
      return found
        .map(({ path, name, known }) => ({
          path,
          name: known.title ?? known.jar.name ?? basename(name, '.jar'),
          page: known.page,
          ...(answers.get(path) ?? { state: 'unknown' as const, number: null }),
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'de'))
    },

    async preview(server: string, source: Source, project: string, release: string | null) {
      const first = release ? await market.release(source, project, release) : await pick(server, source, project)
      if (!first) throw new Refusal(404, m`Davon gibt es keine Version, die zu diesem Server passt`)
      const { releases, unsolved } = await plan(server, first)
      const projects = await market.projects(source, [...releases.map((entry) => entry.project), ...unsolved])
      return {
        files: releases.map((entry) => ({
          title: projects.get(entry.project)?.title ?? entry.name,
          number: entry.number,
          size: entry.size,
          channel: entry.channel,
          blocked: entry.blocked,
          side: projects.get(entry.project)?.side ?? entry.side,
          page: projects.get(entry.project)?.page ?? null,
        })),
        unsolved: unsolved.map((id) => projects.get(id)?.title ?? id),
      }
    },

    async fill(server: string, wanted: { source: Source; project: string; title: string }[], job: JobControl): Promise<string[]> {
      const releases = new Map<string, FullRelease>()
      const lacking: string[] = []
      for (const { source, project, title } of wanted) {
        const found = await pick(server, source, project).catch(() => null)
        if (!found || found.blocked) lacking.push(title)
        else for (const release of (await plan(server, found)).releases) releases.set(`${release.source}:${release.project}`, release)
      }
      if (releases.size > 0) await put(server, [...releases.values()], job)
      return lacking
    },
    install(server: string, source: Source, project: string, release: string | null) {
      placeOf(server)
      return jobs.start(
        server,
        SOFTWARE_INFO[servers.need(server).stored.software].content === 'mod' ? m`Mod installieren` : m`Plugin installieren`,
        async (job) => {
          job.step(m`Abhängigkeiten werden gesucht`)
          const first = release ? await market.release(source, project, release) : await pick(server, source, project)
          if (!first) throw new Refusal(404, m`Davon gibt es keine Version, die zu diesem Server passt`)
          const { releases } = await plan(server, first)
          await put(server, releases, job)
        },
      )
    },

    useSieve(work: typeof sieve) {
      sieve = work
    },
    update(server: string, paths: string[], careful = false) {
      const { unit } = placeOf(server)
      const fresh = updates.get(server)
      if (!fresh) throw new Refusal(409, m`Such zuerst nach Updates`)
      return jobs.start(server, m`Updates installieren`, async (job) => {
        const found = await scan(server)
        const wanted = found.filter(({ path }) => paths.length === 0 || paths.includes(path))
        const releases = wanted.flatMap(({ known }) => {
          const release = fresh.found.get(known.sha1)
          return release && release.id !== known.release ? [release] : []
        })
        if (releases.length === 0) throw new Refusal(409, m`Dafür gibt es keine Updates`)
        const all = new Map<string, FullRelease>()
        for (const release of releases)
          for (const entry of (await plan(server, release)).releases) all.set(`${entry.source}:${entry.project}`, entry)
        let chosen = [...all.values()]
        if (careful && sieve) {
          const titles = await titlesOf(chosen)
          const swaps = chosen
            .filter(({ blocked }) => !blocked)
            .map((release): Swap => {
              const old = found.find(({ known }) => known.source === release.source && known.project === release.project)
              return {
                release,
                title: titles.get(`${release.source}:${release.project}`)?.title ?? release.name,
                path: old?.path ?? '',
                old: old?.name ?? null,
                fresh: nameFor(release),
              }
            })
          const [off, active] = [swaps.filter(({ old }) => old?.endsWith(OFF)), swaps.filter(({ old }) => !old?.endsWith(OFF))]
          chosen = [...off.map(({ release }) => release), ...(active.length > 0 ? await sieve(server, active, job) : [])]
          if (chosen.length === 0) throw new Refusal(409, m`Kein Update hat den Probelauf bestanden. Es wurde nichts geändert.`)
        }
        await backups.make(unit, 'update', chosen.length === 1 ? m`Vor einem Update` : m`Vor ${chosen.length} Updates`, job)
        await put(server, chosen, job)
      })
    },

    async toggle(server: string, paths: string[], on: boolean) {
      for (const path of paths) {
        const place = await located(server, path)
        if (place.enabled !== on) await renameIn(place.root, on ? place.off : place.on, on ? place.on : place.off)
      }
      changed(server)
    },

    async remove(server: string, paths: string[]) {
      for (const path of paths) {
        const place = await located(server, path)
        await removeIn(place.root, place.enabled ? place.on : place.off)
      }
      changed(server)
    },

    datapack(server: string, source: Source, project: string, release: string | null) {
      const unit = servers.need(server)
      return jobs.start(server, m`Datenpaket installieren`, async (job) => {
        const list = release
          ? [await market.release(source, project, release)]
          : await market.releases(source, project, { software: null, version: unit.stored.version })
        const chosen = list.find((entry) => source === 'curseforge' || entry.loaders.includes('datapack') || release) ?? null
        if (!chosen) throw new Refusal(404, m`Davon gibt es kein Datenpaket für diese Version`)
        const root = servers.folderOf(server)
        const world = await activeWorld(root)
        const info = (await titlesOf([chosen])).get(`${chosen.source}:${chosen.project}`)
        const name = info ? `${info.slug}.zip` : chosen.file.name
        await web.download(
          chosen.file,
          join(root, world, 'datapacks', name.replace(/[/\\\0]/g, '_')),
          () => job.step(chosen.name),
          job.signal,
        )
        if (unit.state === 'running') servers.send(server, 'reload')
        live.changed(`servers/${server}/worlds`)
      })
    },

    bedrock(server: string) {
      const { unit, root, folder } = placeOf(server)
      const { software } = unit.stored
      const platform =
        software === 'velocity' ? 'velocity' : software === 'fabric' ? 'fabric' : software === 'neoforge' ? 'neoforge' : 'spigot'
      if (software === 'forge' || software === 'quilt')
        throw new Refusal(409, m`Geyser gibt es nicht für ${inner(SOFTWARE_INFO[software].title)}`)
      return jobs.start(server, m`Geyser und Floodgate installieren`, async (job) => {
        for (const project of ['geyser', 'floodgate']) {
          job.step(project === 'geyser' ? 'Geyser' : 'Floodgate')
          const build = await web.json<{ downloads: Record<string, { name: string; sha256?: string }> }>(
            `${GEYSER}/${project}/versions/latest/builds/latest`,
          )
          const file = build.downloads[platform]
          if (!file) throw new Refusal(404, m`Für ${inner(SOFTWARE_INFO[software].title)} gibt es gerade keine Datei von ${project}`)
          await web.download(
            { url: `${GEYSER}/${project}/versions/latest/builds/latest/downloads/${platform}`, sha256: file.sha256 },
            join(root, folder, file.name.replace(/[/\\\0]/g, '_')),
            () => undefined,
            job.signal,
          )
        }
        const { settings } = unit.stored
        if (
          !settings.extraPorts.some(({ port, protocol }) => port === 19132 && protocol === 'udp') &&
          !servers.portTaken(19132, 'udp', server)
        )
          settings.extraPorts.push({ port: 19132, protocol: 'udp', note: 'Bedrock' })
        servers.save(unit)
        changed(server)
        live.changed(`servers/${server}`)
      })
    },

    known: scan,
    identify,
    worlds,
  }
}
