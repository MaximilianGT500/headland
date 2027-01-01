import { join } from 'node:path'
import { atLeast, compareVersions, type Software } from '../shared/software.ts'
import { listIn, readTextIn, removeIn, renameIn, statIn } from './fence.ts'
import { dig, textIn } from './nbt.ts'
import { javaFor, neoForgeGame, type Launch } from './software.ts'
import { activeWorld, readFileNbt } from './worlds.ts'
import { openZipIn } from './zip.ts'

const MOST_TEXT = 1024 * 1024
const isThere = (root: string, path: string) =>
  statIn(root, path).then(
    (info) => info !== null,
    () => false,
  )
const namesIn = async (root: string, path: string) => (await listIn(root, path).catch(() => [])).map(({ name }) => name)

export interface Detected {
  software: Software
  version: string
  loader: string | null
  java: number
  launch: Launch
}

export const guessJava = (version: string) =>
  atLeast(version, '26.1') ? 25 : atLeast(version, '1.20.5') ? 21 : atLeast(version, '1.17') ? 17 : 8

export async function flatten(folder: string) {
  const entries = await listIn(folder, '')
  const [only] = entries
  if (entries.length !== 1 || !only?.isDirectory() || (await isThere(folder, join(only.name, 'level.dat')))) return
  const inner = `${only.name}.headland`
  await renameIn(folder, only.name, inner)
  for (const { name } of await listIn(folder, inner)) await renameIn(folder, join(inner, name), name)
  await removeIn(folder, inner)
}

async function jarFacts(folder: string, path: string) {
  const zip = await openZipIn(folder, path).catch(() => null)
  if (!zip) return null
  try {
    const text = async (name: string) => {
      const entry = zip.find(name)
      return entry ? (await zip.read(entry, MOST_TEXT)).toString('utf8') : null
    }
    const version = await text('version.json').then((raw) => (raw ? (JSON.parse(raw) as { id?: string; java_version?: number }) : null))
    const main = /^Main-Class:\s*(\S+)/m.exec((await text('META-INF/MANIFEST.MF')) ?? '')?.[1] ?? null
    const entry = main ? zip.find(`${main.replaceAll('.', '/')}.class`) : null
    const level = entry ? (await zip.read(entry)).readUInt16BE(6) - 44 : null
    return { version: version?.id ?? null, java: version?.java_version ?? level, main }
  } catch {
    return null
  } finally {
    await zip.close()
  }
}

export async function detect(folder: string): Promise<Detected | null> {
  const names = await namesIn(folder, '')
  const newestBelow = async (path: string) =>
    (await namesIn(folder, path))
      .filter((name) => /^\d/.test(name))
      .sort(compareVersions)
      .at(-1)
  const level = await readFileNbt(folder, join(await activeWorld(folder), 'level.dat'))
  const saved = textIn(dig(level ?? undefined, 'Data', 'Version', 'Name'))

  const neo = await newestBelow('libraries/net/neoforged/neoforge')
  if (neo) {
    const version = neoForgeGame(neo) ?? saved ?? '1.21.1'
    return {
      software: 'neoforge',
      version,
      loader: neo,
      java: guessJava(version),
      launch: { kind: 'args', file: `libraries/net/neoforged/neoforge/${neo}/unix_args.txt` },
    }
  }
  const early = await newestBelow('libraries/net/neoforged/forge')
  if (early?.startsWith('1.20.1-'))
    return {
      software: 'neoforge',
      version: '1.20.1',
      loader: early.slice(7),
      java: 17,
      launch: { kind: 'args', file: `libraries/net/neoforged/forge/${early}/unix_args.txt` },
    }
  const forge = await newestBelow('libraries/net/minecraftforge/forge')
  const [, forgeGame, forgeNumber] = /^([\d.]+)-(.+)$/.exec(forge ?? '') ?? []
  if (forge && forgeGame) {
    const args = `libraries/net/minecraftforge/forge/${forge}/unix_args.txt`
    const jar = names.find((name) => /^forge-.*\.jar$/.test(name) && !name.includes('installer'))
    const hasArgs = await isThere(folder, args)
    if (hasArgs || jar)
      return {
        software: 'forge',
        version: forgeGame,
        loader: forgeNumber ?? null,
        java: guessJava(forgeGame),
        launch: hasArgs ? { kind: 'args', file: args } : { kind: 'jar', file: jar! },
      }
  }

  const jars = names.filter((name) => name.endsWith('.jar') && !/installer/i.test(name))
  const order = [
    /^server\.jar$/,
    /quilt-server-launch/,
    /fabric-server-launch/,
    /fabric-server/,
    /^(?:paper|purpur|folia|velocity)/,
    /^minecraft_server/,
    /forge-/,
    /./,
  ]
  const jar = jars.sort((a, b) => order.findIndex((rule) => rule.test(a)) - order.findIndex((rule) => rule.test(b)))[0]
  if (!jar) return null
  const facts = await jarFacts(folder, jar)
  const history = await readTextIn(folder, 'version_history.json', MOST_TEXT).catch(() => '')
  const version = facts?.version ?? /MC: ([\d.]+)/.exec(history)?.[1] ?? /(\d+\.\d+(?:\.\d+)?)/.exec(jar)?.[1] ?? saved ?? ''
  const software: Software =
    names.includes('velocity.toml') || /velocity/i.test(facts?.main ?? '')
      ? 'velocity'
      : names.includes('purpur.yml')
        ? 'purpur'
        : names.includes('paper.yml') || (await isThere(folder, join('config', 'paper-global.yml'))) || /paperclip/i.test(facts?.main ?? '')
          ? 'paper'
          : names.includes('.quilt') || /quilt/i.test(jar)
            ? 'quilt'
            : names.includes('.fabric') || /fabric/i.test(jar + (facts?.main ?? ''))
              ? 'fabric'
              : facts?.main === 'net.minecraft.bundler.Main'
                ? 'vanilla'
                : 'custom'
  return {
    software,
    version,
    loader: null,
    java: facts?.java ? javaFor(facts.java) : guessJava(version || '1.21.1'),
    launch: { kind: 'jar', file: jar },
  }
}
