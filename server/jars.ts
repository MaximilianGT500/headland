import type { ContentKind } from '../shared/software.ts'
import type { Side } from '../shared/types.ts'
import { openZipIn, type Zip } from './zip.ts'

export interface JarInfo {
  id: string | null
  name: string | null
  version: string | null
  text: string | null
  side: Side
  kind: ContentKind
  needs: string[]
  brings: string[]
}

const BUILT_IN = new Set([
  'minecraft',
  'java',
  'fabricloader',
  'fabric-loader',
  'quilt_loader',
  'forge',
  'neoforge',
  'fml',
  'javafml',
  'mixinextras',
  'velocity',
])
const MOST_ENTRIES = 200_000
const MOST_NEEDS = 200
const MOST_BRINGS = 2000
const empty = (kind: ContentKind): JarInfo => ({
  id: null,
  name: null,
  version: null,
  text: null,
  side: 'unknown',
  kind,
  needs: [],
  brings: [],
})
const short = (text: unknown) =>
  typeof text === 'string' && text.trim() ? text.replace(/§./g, '').replace(/\s+/g, ' ').trim().slice(0, 240) : null
const wanted = (names: string[]) => [...new Set(names.filter((name) => !BUILT_IN.has(name.toLowerCase())))]

export function parseLoose(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    return JSON.parse(text.replace(/^\uFEFF/, '').replace(/[\u0000-\u001f]+/g, ' ')) as Record<string, unknown>
  }
}

function fabric(text: string): JarInfo {
  const mod = parseLoose(text)
  const depends = (mod.depends ?? {}) as Record<string, unknown>
  return {
    ...empty('mod'),
    id: String(mod.id ?? '') || null,
    name: short(mod.name),
    version: short(mod.version),
    text: short(mod.description),
    side: mod.environment === 'client' ? 'client' : mod.environment === 'server' ? 'server' : 'both',
    needs: wanted(Object.keys(depends)),
    brings: Array.isArray(mod.provides) ? mod.provides.map(String) : [],
  }
}

function quilt(text: string): JarInfo {
  const mod = parseLoose(text)
  const loader = (mod.quilt_loader ?? {}) as Record<string, unknown>
  const about = (loader.metadata ?? {}) as Record<string, unknown>
  const depends = Array.isArray(loader.depends) ? loader.depends : []
  return {
    ...empty('mod'),
    id: String(loader.id ?? '') || null,
    name: short(about.name),
    version: short(loader.version),
    text: short(about.description),
    side: 'unknown',
    needs: wanted(
      depends.flatMap((entry: unknown) =>
        typeof entry === 'string'
          ? [entry]
          : entry && typeof entry === 'object' && !(entry as { optional?: boolean }).optional
            ? [String((entry as { id?: string }).id ?? '')]
            : [],
      ),
    ).filter(Boolean),
  }
}

function tomlValue(block: string, key: string): string | null {
  const start = new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*`, 'm').exec(block)
  if (!start) return null
  const rest = block.slice(start.index + start[0].length)
  for (const mark of ["'''", '"""'])
    if (rest.startsWith(mark)) {
      const end = rest.indexOf(mark, 3)
      return end < 0 ? null : rest.slice(3, end)
    }
  return (
    /^(?:"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+))/
      .exec(rest)
      ?.slice(1)
      .find((part) => part !== undefined) ?? null
  )
}

function forge(text: string, manifest: string): JarInfo {
  const clean = text.replace(/^[ \t]*#.*$/gm, '')
  const parts = clean.split(/^[ \t]*\[\[/m)
  const mod = parts.find((part) => part.startsWith('mods]]')) ?? ''
  const id = tomlValue(mod, 'modId')
  const version = tomlValue(mod, 'version')
  const needs = parts
    .filter((part) => /^dependencies\./.test(part))
    .flatMap((part) => {
      const needed = tomlValue(part, 'mandatory') === 'true' || /^required$/i.test(tomlValue(part, 'type') ?? '')
      const side = tomlValue(part, 'side')?.toUpperCase() ?? 'BOTH'
      const target = tomlValue(part, 'modId')
      return needed && side !== 'CLIENT' && target ? [target] : []
    })
  return {
    ...empty('mod'),
    id,
    name: short(tomlValue(mod, 'displayName')),
    version: version?.includes('${') ? (/^Implementation-Version:\s*(.+)$/m.exec(manifest)?.[1]?.trim() ?? null) : version,
    text: short(tomlValue(mod, 'description')),
    side: /^clientSideOnly\s*=\s*true/m.test(clean) ? 'client' : 'unknown',
    needs: wanted(needs),
  }
}

const yamlValue = (text: string, key: string) => {
  const line = new RegExp(`^${key}:(.*)$`, 'm').exec(text)?.[1]?.trim() ?? ''
  if (line.startsWith('#')) return null
  const mark = line[0]
  const end = mark === '"' || mark === "'" ? line.indexOf(mark, 1) : -1
  return (end > 0 ? line.slice(1, end) : line.split(/\s#/, 1)[0]!.trimEnd()) || null
}

export function yamlList(text: string, key: string): string[] {
  const start = new RegExp(`^${key}:(.*)$`, 'm').exec(text)
  if (!start) return []
  const rest = text.slice(start.index + start[0].length)
  const line = start[1]!.trim()
  const found: string[] = []
  if (line.startsWith('[')) {
    const all = line + rest
    const end = all.indexOf(']')
    if (end > 0) found.push(...all.slice(1, end).split(','))
  } else if (line === '')
    for (const entry of rest.split(/\r?\n/).slice(1)) {
      if (!entry.trim()) continue
      const item = /^\s*-(.*)$/.exec(entry)
      if (!item) break
      found.push(item[1]!)
    }
  return found.map((entry) => entry.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
}

function bukkit(text: string): JarInfo {
  const name = yamlValue(text, 'name')
  return {
    ...empty('plugin'),
    id: name,
    name,
    version: short(yamlValue(text, 'version')),
    text: short(yamlValue(text, 'description')),
    side: 'server',
    needs: yamlList(text, 'depend'),
    brings: yamlList(text, 'provides'),
  }
}

function velocity(text: string): JarInfo {
  const plugin = parseLoose(text)
  const depends = Array.isArray(plugin.dependencies) ? (plugin.dependencies as { id: string; optional?: boolean }[]) : []
  return {
    ...empty('plugin'),
    id: String(plugin.id ?? '') || null,
    name: short(plugin.name) ?? short(plugin.id),
    version: short(plugin.version),
    text: short(plugin.description),
    side: 'server',
    needs: depends.filter(({ optional }) => !optional).map(({ id }) => id),
  }
}

function legacy(text: string): JarInfo {
  const raw = parseLoose(text) as unknown
  const list = Array.isArray(raw) ? raw : ((raw as { modList?: unknown[] }).modList ?? [])
  const mod = (list[0] ?? {}) as Record<string, unknown>
  return { ...empty('mod'), id: short(mod.modid), name: short(mod.name), version: short(mod.version), text: short(mod.description) }
}

const READERS: [file: string, read: (text: string, manifest: string) => JarInfo][] = [
  ['quilt.mod.json', quilt],
  ['fabric.mod.json', fabric],
  ['META-INF/neoforge.mods.toml', forge],
  ['META-INF/mods.toml', forge],
  ['velocity-plugin.json', velocity],
  ['paper-plugin.yml', bukkit],
  ['plugin.yml', bukkit],
  ['mcmod.info', legacy],
]

export async function readJar(root: string, path: string, kind: ContentKind): Promise<JarInfo> {
  let zip: Zip
  try {
    zip = await openZipIn(root, path, MOST_ENTRIES)
  } catch {
    return empty(kind)
  }
  try {
    const text = async (name: string) => {
      const entry = zip.find(name)
      return entry ? (await zip.read(entry, 2 * 1024 * 1024)).toString('utf8') : null
    }
    const readers = kind === 'plugin' ? READERS.toReversed().filter(([name]) => name !== 'mcmod.info') : READERS
    for (const [name, read] of readers) {
      const content = await text(name)
      if (content === null) continue
      const info = read(content, (await text('META-INF/MANIFEST.MF')) ?? '')
      const nested = zip.entries.filter((entry) => /\.jar$/.test(entry.name)).map((entry) => entry.name.split('/').at(-1)!)
      return { ...info, needs: info.needs.slice(0, MOST_NEEDS), brings: [...info.brings, ...nested].slice(0, MOST_BRINGS) }
    }
    return empty(kind)
  } catch {
    return empty(kind)
  } finally {
    await zip.close()
  }
}

const simple = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')

export function missingOf(files: { id: string | null; needs: string[]; brings: string[]; name: string }[]): { id: string; by: string }[] {
  const ids = new Set(files.flatMap((file) => (file.id ? [simple(file.id)] : [])))
  const brought = files.flatMap((file) => file.brings.map(simple))
  const has = (id: string) => {
    const name = simple(id)
    if (ids.has(name) || brought.some((entry) => entry.startsWith(name))) return true
    if (/^fabric-.+-v\d+$|^fabric(?:-api(?:-base)?)?$/.test(id))
      return ids.has('fabricapi') || ids.has('fabric') || ids.has('qsl') || ids.has('quiltedfabricapi')
    return false
  }
  return files.flatMap((file) => file.needs.filter((id) => !has(id)).map((id) => ({ id, by: file.name })))
}
