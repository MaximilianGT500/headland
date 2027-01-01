import { join } from 'node:path'
import { compareVersions, JAVA_VERSIONS, SOFTWARE_INFO, type Software } from '../shared/software.ts'
import { inner, m } from '../shared/speech.ts'
import type { GameVersion, LoaderVersion } from '../shared/types.ts'
import { Refusal } from './errors.ts'
import { listIn, makeIn, removeIn, renameIn, statIn } from './fence.ts'
import type { JobControl } from './jobs.ts'
import type { Download, Web } from './web.ts'

const HOUR = 60

const MOJANG = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const PAPER = 'https://fill.papermc.io/v3/projects'
const PURPUR = 'https://api.purpurmc.org/v2/purpur'
const FABRIC = 'https://meta.fabricmc.net/v2/versions'
const QUILT = 'https://meta.quiltmc.org/v3/versions'
const FORGE = 'https://maven.minecraftforge.net/net/minecraftforge/forge'
const FORGE_PROMOTIONS = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'
const NEOFORGE = 'https://maven.neoforged.net/releases/net/neoforged'

export interface Launch {
  kind: 'jar' | 'args'
  file: string
}

export interface Installation {
  version: string
  loader: string | null
  build: string | null
  java: number
  launch: Launch
}

export interface Wish {
  software: Software
  version: string
  loader?: string | null | undefined
}

export type RunOnce = (java: number, command: string[], onLine: (line: string) => void) => Promise<void>

interface MojangList {
  latest: { release: string; snapshot: string }
  versions: { id: string; type: string; url: string; releaseTime: string }[]
}

interface MojangVersion {
  downloads: { server?: { sha1: string; size: number; url: string } }
  javaVersion?: { majorVersion: number }
}

interface PaperBuild {
  id: number
  channel: 'ALPHA' | 'BETA' | 'STABLE' | 'RECOMMENDED'
  downloads: Record<string, { name: string; checksums: { sha256: string }; size: number; url: string }>
}

const LEFTOVERS = new Set([
  'libraries',
  'versions',
  'cache',
  '.fabric',
  '.quilt',
  'server.jar',
  'quilt-server-launch.jar',
  'run.sh',
  'run.bat',
])
const OLD_LOADER = /^(?:neo)?forge-.*\.jar$|^minecraft_server\..*\.jar$/
const ASIDE = '.headland-vorher'

const isProgram = (name: string) => LEFTOVERS.has(name) || OLD_LOADER.test(name)

const isFile = async (folder: string, path: string) => (await statIn(folder, path).catch(() => null))?.isFile() ?? false

async function setAside(folder: string) {
  await removeIn(folder, ASIDE)
  await makeIn(folder, ASIDE)
  for (const { name } of await listIn(folder, '')) if (isProgram(name)) await renameIn(folder, name, `${ASIDE}/${name}`)
  return {
    drop: () => removeIn(folder, ASIDE),
    async bringBack() {
      for (const { name } of await listIn(folder, '')) if (isProgram(name)) await removeIn(folder, name)
      for (const { name } of await listIn(folder, ASIDE)) await renameIn(folder, `${ASIDE}/${name}`, name)
      await removeIn(folder, ASIDE)
    },
  }
}

export const javaFor = (major: number): number => JAVA_VERSIONS.find((entry) => entry >= major) ?? major

export function neoForgeGame(version: string): string | null {
  const [numbers = '', tag] = version.split(/-(.*)/s)
  if (tag && tag !== 'beta') return null
  const parts = numbers.split('.')
  if (!parts.every((part) => /^\d+$/.test(part))) return null
  if (parts.length === 4) return parts[2] === '0' ? `${parts[0]}.${parts[1]}` : `${parts[0]}.${parts[1]}.${parts[2]}`
  if (parts.length === 3 && Number(parts[0]) >= 20) return parts[1] === '0' ? `1.${parts[0]}` : `1.${parts[0]}.${parts[1]}`
  return null
}

export const mavenVersions = (xml: string) => [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((match) => match[1]!)

export type SoftwareCatalog = ReturnType<typeof createSoftware>

export function createSoftware(web: Web) {
  const mojang = () => web.cached<MojangList>(MOJANG, HOUR)
  const mojangVersion = async (id: string) => {
    const entry = (await mojang()).versions.find((version) => version.id === id)
    if (!entry) throw new Refusal(404, m`Minecraft ${id} kennt Mojang nicht`)
    return web.cached<MojangVersion>(entry.url, 24 * HOUR)
  }
  const javaOfGame = async (id: string) => javaFor((await mojangVersion(id)).javaVersion?.majorVersion ?? 8)

  const inOrder = async (available: Set<string>): Promise<GameVersion[]> =>
    (await mojang()).versions
      .filter((version) => available.has(version.id))
      .map((version) => ({ id: version.id, stable: version.type === 'release', java: null }))

  const forgeList = async () => mavenVersions(await web.cachedText(`${FORGE}/maven-metadata.xml`, HOUR))
  const neoList = async () => mavenVersions(await web.cachedText(`${NEOFORGE}/neoforge/maven-metadata.xml`, HOUR))
  const neoOldList = async () => mavenVersions(await web.cachedText(`${NEOFORGE}/forge/maven-metadata.xml`, 24 * HOUR))
  const isPaper = (software: Software) => software === 'paper' || software === 'folia' || software === 'velocity'

  const versions = async (software: Software): Promise<GameVersion[]> => {
    if (isPaper(software)) {
      const project = await web.cached<{ versions: Record<string, string[]> }>(`${PAPER}/${software}`, HOUR)
      return Object.values(project.versions)
        .flat()
        .map((id) => ({ id, stable: software === 'velocity' || !/-(?:pre|rc|snapshot)/i.test(id), java: null }))
    }
    if (software === 'purpur') {
      const project = await web.cached<{ versions: string[] }>(PURPUR, HOUR)
      return project.versions.toReversed().map((id) => ({ id, stable: true, java: null }))
    }
    if (software === 'fabric' || software === 'quilt') {
      const games = await web.cached<{ version: string; stable: boolean }[]>(`${software === 'fabric' ? FABRIC : QUILT}/game`, HOUR)
      return games.map(({ version, stable }) => ({ id: version, stable, java: null }))
    }
    if (software === 'forge') return inOrder(new Set((await forgeList()).map((entry) => entry.split('-')[0]!)))
    if (software === 'neoforge') return inOrder(new Set([...(await neoList()).flatMap((entry) => neoForgeGame(entry) ?? []), '1.20.1']))
    return (await mojang()).versions
      .filter((version) => version.type === 'release' || version.type === 'snapshot')
      .filter((version) => compareVersions(version.id, '1.7.10') >= 0 || version.type === 'snapshot')
      .map((version) => ({ id: version.id, stable: version.type === 'release', java: null }))
  }

  const loaders = async (software: Software, version: string): Promise<LoaderVersion[]> => {
    if (software === 'fabric' || software === 'quilt') {
      const list = await web.cached<{ loader: { version: string; stable?: boolean } }[]>(
        `${software === 'fabric' ? FABRIC : QUILT}/loader/${encodeURIComponent(version)}`,
        HOUR,
      )
      return list.map(({ loader }) => ({ id: loader.version, stable: loader.stable ?? !/beta|pre/i.test(loader.version), note: null }))
    }
    if (software === 'forge') {
      const promotions = await web.cached<{ promos: Record<string, string> }>(FORGE_PROMOTIONS, HOUR)
      const recommended = promotions.promos[`${version}-recommended`]
      return (await forgeList())
        .filter((entry) => entry.startsWith(`${version}-`))
        .map((entry) => entry.slice(version.length + 1))
        .sort((a, b) => compareVersions(b, a))
        .map((id) => ({ id, stable: true, note: id.split('-')[0] === recommended ? m`Empfohlen` : null }))
    }
    if (software === 'neoforge') {
      const list =
        version === '1.20.1'
          ? (await neoOldList()).filter((entry) => entry.startsWith('1.20.1-')).map((entry) => entry.slice(7))
          : (await neoList()).filter((entry) => neoForgeGame(entry) === version)
      return list.sort((a, b) => compareVersions(b, a)).map((id) => ({ id, stable: !id.includes('beta'), note: null }))
    }
    return []
  }

  const pickLoader = async (software: Software, version: string, wanted: string | null | undefined): Promise<string> => {
    const list = await loaders(software, version)
    if (list.length === 0) throw new Refusal(404, m`${inner(SOFTWARE_INFO[software].title)} gibt es nicht für Minecraft ${version}`)
    if (!wanted) return (list.find((entry) => entry.note === 'Empfohlen') ?? list.find((entry) => entry.stable) ?? list[0]!).id
    const found = list.find((entry) => entry.id === wanted || entry.id.startsWith(`${wanted}-`))
    if (!found) throw new Refusal(404, m`${inner(SOFTWARE_INFO[software].title)} ${wanted} gibt es nicht für Minecraft ${version}`)
    return found.id
  }

  const paperBuild = async (software: Software, version: string) => {
    const builds = await web.cached<PaperBuild[]>(`${PAPER}/${software}/versions/${encodeURIComponent(version)}/builds`, 10)
    const build = builds.find(({ channel }) => channel === 'STABLE' || channel === 'RECOMMENDED') ?? builds[0]
    const file = build?.downloads['server:default']
    if (!build || !file) throw new Refusal(404, m`Für ${inner(SOFTWARE_INFO[software].title)} ${version} gibt es noch keinen Build`)
    return { id: String(build.id), file: { url: file.url, size: file.size, sha256: file.checksums.sha256 } satisfies Download }
  }
  const purpurBuild = async (version: string) =>
    (await web.cached<{ builds: { latest: string } }>(`${PURPUR}/${encodeURIComponent(version)}`, 10)).builds.latest

  const latestBuild = async (software: Software, version: string): Promise<string | null> => {
    if (isPaper(software)) return (await paperBuild(software, version)).id
    if (software === 'purpur') return purpurBuild(version)
    return null
  }

  const getJar = async (file: Download, target: string, job: JobControl) => {
    let got = 0
    await web.download(
      file,
      target,
      (count) => {
        got += count
        job.step(m`Server wird heruntergeladen`, file.size ? got / file.size : null)
      },
      job.signal,
    )
  }

  const forgeLaunch = async (folder: string, group: string, artifact: string, full: string): Promise<Launch> => {
    const args = `libraries/${group}/${artifact}/${full}/unix_args.txt`
    if (await isFile(folder, args)) return { kind: 'args', file: args }
    const names = (await listIn(folder, '')).map(({ name }) => name)
    const jar =
      names.find((name) => name === `${artifact}-${full}-shim.jar`) ??
      names.find((name) => name === `${artifact}-${full}.jar`) ??
      names.find((name) => name.startsWith(`${artifact}-`) && /\.jar$/.test(name) && !name.includes('installer'))
    if (!jar) throw new Refusal(502, m`Die Installation ist durchgelaufen, hat aber keinen startbaren Server hinterlassen`)
    return { kind: 'jar', file: jar }
  }

  const put = async (folder: string, wish: Wish, job: JobControl, runOnce: RunOnce): Promise<Installation> => {
    const { software, version } = wish
    const jar = join(folder, 'server.jar')
    const plain = { version, loader: null, build: null, launch: { kind: 'jar', file: 'server.jar' } as Launch }

    if (software === 'custom') {
      if (!(await isFile(folder, 'server.jar'))) throw new Refusal(400, m`Lad zuerst eine server.jar hoch`)
      return { ...plain, java: 0 }
    }
    if (software === 'vanilla') {
      const info = await mojangVersion(version)
      if (!info.downloads.server) throw new Refusal(404, m`Für Minecraft ${version} gibt es keinen Server von Mojang`)
      await getJar(info.downloads.server, jar, job)
      return { ...plain, java: javaFor(info.javaVersion?.majorVersion ?? 8) }
    }
    if ((isPaper(software) || software === 'purpur') && !(await versions(software)).some(({ id }) => id === version))
      throw new Refusal(404, m`${inner(SOFTWARE_INFO[software].title)} ${version} gibt es nicht`)
    if (isPaper(software)) {
      const { version: info } = await web.cached<{ version: { java: { version: { minimum: number } } } }>(
        `${PAPER}/${software}/versions/${encodeURIComponent(version)}`,
        HOUR,
      )
      const build = await paperBuild(software, version)
      await getJar(build.file, jar, job)
      return { ...plain, build: build.id, java: javaFor(info.java.version.minimum) }
    }
    if (software === 'purpur') {
      const build = await purpurBuild(version)
      const { md5 } = await web.json<{ md5: string }>(`${PURPUR}/${encodeURIComponent(version)}/${build}`)
      await getJar({ url: `${PURPUR}/${encodeURIComponent(version)}/${build}/download`, md5 }, jar, job)
      return { ...plain, build, java: await javaOfGame(version) }
    }

    const loader = await pickLoader(software, version, wish.loader)
    const java = await javaOfGame(version)
    if (software === 'fabric') {
      const installers = await web.cached<{ version: string; stable: boolean }[]>(`${FABRIC}/installer`, HOUR)
      const installer = (installers.find((entry) => entry.stable) ?? installers[0])?.version
      if (!installer) throw new Refusal(502, m`Fabric nennt gerade keinen Installer`)
      await getJar({ url: `${FABRIC}/loader/${encodeURIComponent(version)}/${loader}/${installer}/server/jar` }, jar, job)
      return { ...plain, loader, java }
    }

    const installer = join(folder, 'installer.jar')
    const say = (line: string) => job.step(line.replace(/\s+/g, ' ').slice(0, 120) || m`Wird installiert`)
    try {
      if (software === 'quilt') {
        const [latest] = await web.cached<{ url: string; version: string }[]>(`${QUILT}/installer`, HOUR)
        if (!latest) throw new Refusal(502, m`Quilt nennt gerade keinen Installer`)
        await getJar({ url: latest.url }, installer, job)
        await runOnce(
          Math.max(java, 17),
          ['java', '-jar', 'installer.jar', 'install', 'server', version, loader, '--install-dir=./', '--download-server'],
          say,
        )
        return { ...plain, loader, java, launch: { kind: 'jar', file: 'quilt-server-launch.jar' } }
      }
      const old = software === 'neoforge' && version === '1.20.1'
      const full = software === 'forge' || old ? `${version}-${loader}` : loader
      const artifact = software === 'forge' || old ? 'forge' : 'neoforge'
      const base = software === 'forge' ? FORGE : `${NEOFORGE}/${artifact}`
      await getJar({ url: `${base}/${full}/${artifact}-${full}-installer.jar` }, installer, job)
      await runOnce(java, ['java', '-jar', 'installer.jar', '--installServer'], say)
      const group = software === 'forge' ? 'net/minecraftforge' : 'net/neoforged'
      return { ...plain, loader, java, launch: await forgeLaunch(folder, group, artifact, full) }
    } finally {
      await removeIn(folder, 'installer.jar')
      await removeIn(folder, 'installer.jar.log')
    }
  }

  const install = async (folder: string, wish: Wish, job: JobControl, runOnce: RunOnce): Promise<Installation> => {
    job.step(m`Dateien werden gesucht`)
    if (wish.software === 'custom') return put(folder, wish, job, runOnce)
    const before = await setAside(folder)
    try {
      const done = await put(folder, wish, job, runOnce)
      await before.drop()
      return done
    } catch (error) {
      await before.bringBack()
      throw error
    }
  }

  return { versions, loaders, install, latestBuild, pickLoader, javaOfGame, newest: async () => (await mojang()).latest.release }
}
