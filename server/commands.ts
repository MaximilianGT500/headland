import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { CommandNode, GameRule, GameRules } from '../shared/types.ts'
import type { Config } from './config.ts'
import { Refusal } from './errors.ts'
import { listIn, readIn, statIn } from './fence.ts'
import { dig, isCompound, readNbt, type Tag } from './nbt.ts'
import { readProperties } from './properties.ts'
import type { Servers } from './servers.ts'
import type { Web } from './web.ts'
import { settingsPlaces } from './worlds.ts'
import { openZipIn } from './zip.ts'

interface RawNode {
  type: 'root' | 'literal' | 'argument'
  executable?: boolean
  parser?: string
  argument?: { type: string }
  redirect?: string[]
  children?: Record<string, RawNode>
}

const USUAL =
  'ban ban-ip banlist deop difficulty effect gamemode gamerule give help kick kill list msg op pardon pardon-ip reload save-all save-off save-on say seed setworldspawn spawnpoint stop summon teleport tellraw time title tp weather whitelist worldborder'
const LARGEST = 1024 * 1024
const LARGEST_WORLD = 64 * 1024 * 1024
const PROXY = 'glist server send velocity shutdown end'
const PLAIN: CommandNode = { x: true }
const literals = (names: string): CommandNode => ({ n: Object.fromEntries(names.split(' ').map((name) => [name, PLAIN])) })

export function slim(node: RawNode, depth = 0): CommandNode {
  const slimmed: CommandNode = {}
  if (node.executable) slimmed.x = true
  if (node.type === 'argument') {
    const kind = node.argument?.type ?? node.parser ?? ''
    slimmed.a = /entity|game_profile|score_holder/.test(kind) ? 'player' : /bool$/.test(kind) ? 'bool' : 'text'
  }
  if (node.children && depth < 6)
    slimmed.n = Object.fromEntries(Object.entries(node.children).map(([name, child]) => [name, slim(child, depth + 1)]))
  return slimmed
}

const plainValue = (tag: Tag): string => (typeof tag === 'object' ? '' : String(tag))

export function createCommands({ config, servers, web }: { config: Config; servers: Servers; web: Web }) {
  const treeOf = async (version: string): Promise<CommandNode | null> => {
    if (!/^[\w.-]+$/.test(version)) return null
    const file = join(config.folders.cache, 'befehle', `${version}.json`)
    const saved = await readFile(file, 'utf8')
      .then((text) => JSON.parse(text) as CommandNode)
      .catch(() => null)
    if (saved) return saved
    const raw = await web
      .cached<RawNode>(`https://raw.githubusercontent.com/misode/mcmeta/${version}-summary/commands/data.min.json`, 60)
      .catch(() => null)
    if (!raw) return null
    const tree = slim(raw)
    await mkdir(join(config.folders.cache, 'befehle'), { recursive: true })
    await writeFile(file, JSON.stringify(tree))
    return tree
  }

  const pluginCommands = async (server: string) => {
    const root = servers.folderOf(server)
    const names: string[] = []
    for (const { name: file } of (await listIn(root, 'plugins').catch(() => [])).filter(({ name }) => name.endsWith('.jar'))) {
      const zip = await openZipIn(root, `plugins/${file}`).catch(() => null)
      if (!zip) continue
      const entry = zip.find('plugin.yml')
      const text = entry ? (await zip.read(entry, LARGEST).catch(() => Buffer.alloc(0))).toString('utf8') : ''
      await zip.close()
      const block = /^commands:\s*\r?\n((?:[ \t]+.*\r?\n?|\s*\r?\n)*)/m.exec(text)?.[1] ?? ''
      const indent = /^([ \t]+)\S/.exec(block)?.[1]
      if (indent) for (const match of block.matchAll(new RegExp(`^${indent}([\\w:-]+):`, 'gm'))) names.push(match[1]!)
    }
    return names
  }

  const rulesFile = async (server: string) => {
    const root = servers.folderOf(server)
    const world = (await readProperties(root))['level-name'] || 'world'
    const known = async (place: string) => (await statIn(root, place).catch(() => null))?.isFile()
    for (const place of settingsPlaces(world, 'game_rules.dat')) if (await known(place)) return { root, place, path: ['data'] }
    return { root, place: join(world, 'level.dat'), path: ['Data', 'GameRules'] }
  }

  return {
    async tree(server: string): Promise<CommandNode> {
      const { stored } = servers.need(server)
      if (SOFTWARE_INFO[stored.software].proxy) return literals(PROXY)
      const [tree, own] = await Promise.all([
        treeOf(stored.version),
        SOFTWARE_INFO[stored.software].content === 'plugin' ? pluginCommands(server) : [],
      ])
      const base = tree ?? literals(USUAL)
      return { ...base, n: { ...Object.fromEntries(own.map((name) => [name, PLAIN])), ...base.n } }
    },

    async rules(server: string): Promise<GameRules> {
      const { stored } = servers.need(server)
      const { root, place, path } = await rulesFile(server)
      const [tree, raw, info] = await Promise.all([
        treeOf(stored.version),
        readIn(root, place, LARGEST_WORLD).catch(() => null),
        statIn(root, place).catch(() => null),
      ])
      const values = new Map<string, string>()
      const found = raw ? dig(readNbt(raw), ...path) : undefined
      const inner = isCompound(found) && isCompound(found.rules) ? found.rules : found
      if (isCompound(inner))
        for (const [name, value] of Object.entries(inner)) values.set(name.replace(/^minecraft:/, ''), plainValue(value))
      const rules = new Map<string, GameRule>()
      for (const [name, node] of Object.entries(tree?.n?.gamerule?.n ?? {})) {
        const argument = Object.values(node.n ?? {})[0]
        rules.set(name.replace(/^minecraft:/, ''), { name, kind: argument?.a === 'bool' ? 'bool' : 'number', value: null })
      }
      for (const [name, value] of values) {
        const rule = rules.get(name) ?? {
          name,
          kind: /^(?:true|false)$/.test(value) ? ('bool' as const) : ('number' as const),
          value: null,
        }
        rules.set(name, { ...rule, value: rule.kind === 'bool' ? (value === '1' ? 'true' : value === '0' ? 'false' : value) : value })
      }
      return { rules: [...rules.values()].sort((a, b) => a.name.localeCompare(b.name)), savedAt: info ? Math.round(info.mtimeMs) : null }
    },

    async setRule(server: string, name: string, value: string) {
      if (!/^[\w:.-]+$/.test(name) || !/^(?:true|false|-?\d+)$/.test(value)) throw new Refusal(400, m`Dieser Wert geht nicht`)
      const unit = servers.need(server)
      if (unit.state !== 'running') throw new Refusal(409, m`Spielregeln lassen sich nur ändern, während der Server läuft`)
      const answer = await servers.ask(
        server,
        `gamerule ${name} ${value}`,
        /^Game ?rule .* is now set to|^Unknown or incomplete|^Incorrect argument|<--\[HERE\]/i,
        /set to|<--\[HERE\]/i,
      )
      if (answer.some((line) => /HERE|Incorrect/.test(line))) throw new Refusal(400, m`Der Server kennt diese Spielregel nicht`)
      await servers.ask(server, 'save-all flush', /^Saving the game|^Saved the game/, /^Saved the game/, 20_000)
    },
  }
}
