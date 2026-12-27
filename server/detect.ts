import { existsSync } from 'node:fs'
import { readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { atLeast, compareVersions, type Software } from '../shared/software.ts'
import { dig, readNbt, textIn } from './nbt.ts'
import { readProperties } from './properties.ts'
import { javaFor, neoForgeGame, type Launch } from './software.ts'
import { openZip } from './zip.ts'

export interface Detected {
  software: Software
  version: string
  loader: string | null
  java: number
  launch: Launch
}

export const guessJava = (version: string) =>
  atLeast(version, '26.1') ? 25 : atLeast(version, '1.20.5') ? 21 : atLeast(version, '1.17') ? 17 : 8

const byAge = (a: string, b: string) => compareVersions(a, b) || compareVersions(a.split('-')[1] ?? '', b.split('-')[1] ?? '')

export async function flatten(folder: string) {
  const entries = await readdir(folder, { withFileTypes: true })
  const [only] = entries
  if (entries.length !== 1 || !only?.isDirectory() || existsSync(join(folder, only.name, 'level.dat'))) return
  const inner = join(folder, `${only.name}.headland`)
  await rename(join(folder, only.name), inner)
  for (const name of await readdir(inner)) await rename(join(inner, name), join(folder, name))
  await rm(inner, { recursive: true })
}

async function jarFacts(path: string) {
  const zip = await openZip(path).catch(() => null)
  if (!zip) return null
  try {
    const text = async (name: string) => {
      const entry = zip.find(name)
      return entry ? (await zip.read(entry)).toString('utf8') : null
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
  const names = await readdir(folder)
  const newestBelow = async (path: string) =>
    (await readdir(join(folder, path)).catch(() => [] as string[]))
      .filter((name) => /^\d/.test(name))
      .sort(compareVersions)
      .at(-1)
  const world = (await readProperties(folder))['level-name'] || 'world'
  const saved = await readFile(join(folder, world, 'level.dat'))
    .then((raw) => textIn(dig(readNbt(raw), 'Data', 'Version', 'Name')))
    .catch(() => null)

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
    if (existsSync(join(folder, args)) || jar)
      return {
        software: 'forge',
        version: forgeGame,
        loader: forgeNumber ?? null,
        java: guessJava(forgeGame),
        launch: existsSync(join(folder, args)) ? { kind: 'args', file: args } : { kind: 'jar', file: jar! },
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
  const facts = await jarFacts(join(folder, jar))
  const history = await readFile(join(folder, 'version_history.json'), 'utf8').catch(() => '')
  const version = facts?.version ?? /MC: ([\d.]+)/.exec(history)?.[1] ?? /(\d+\.\d+(?:\.\d+)?)/.exec(jar)?.[1] ?? saved ?? ''
  const software: Software =
    names.includes('velocity.toml') || /velocity/i.test(facts?.main ?? '')
      ? 'velocity'
      : names.includes('purpur.yml')
        ? 'purpur'
        : names.includes('paper.yml') || existsSync(join(folder, 'config', 'paper-global.yml')) || /paperclip/i.test(facts?.main ?? '')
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
