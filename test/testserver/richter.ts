import tree from './befehle.json' with { type: 'json' }

interface Node {
  p?: string
  q?: { min?: number; max?: number; registry?: string }
  x?: number
  r?: string[]
  c?: Record<string, Node>
}

const COMMANDS = tree.commands as unknown as Record<string, Node>
const REGISTRIES = Object.fromEntries(Object.entries(tree.registries).map(([name, ids]) => [name, new Set(ids.split(' '))]))
const STATS: Record<string, string> = {
  mined: 'block',
  crafted: 'item',
  used: 'item',
  broken: 'item',
  picked_up: 'item',
  dropped: 'item',
  killed: 'entity_type',
  killed_by: 'entity_type',
  custom: 'custom_stat',
}
const COORDINATE = String.raw`(?:[~^](?:-?\d+(?:\.\d+)?)?|-?\d+(?:\.\d+)?)`
const SLOT =
  /^(?:hotbar\.[0-8]|(?:inventory|enderchest)\.(?:1?\d|2[0-6])|container\.[1-5]?\d|armor\.(?:head|chest|legs|feet|body)|weapon(?:\.(?:main|off)hand)?)(?= |$)/
const NUMBER = /^-?\d+(?:\.\d+)?/
const spots = (count: number) => new RegExp(`^${Array.from({ length: count }, () => COORDINATE).join(' ')}(?= |$)`)
const lengthOf = (pattern: RegExp, text: string) => pattern.exec(text)?.[0].length ?? -1

function closing(text: string, from: number): number {
  const ends: Record<string, string> = { '[': ']', '{': '}' }
  const open: string[] = []
  for (let at = from, quote = ''; at < text.length; at++) {
    const letter = text[at]!
    if (quote) {
      if (letter === '\\') at++
      else if (letter === quote) quote = ''
    } else if (letter === '"' || letter === "'") quote = letter
    else if (ends[letter]) open.push(ends[letter])
    else if (letter === open.at(-1)) {
      open.pop()
      if (open.length === 0) return at + 1
    }
  }
  return -1
}

const people = (text: string) => {
  const base = lengthOf(/^@[aenprs](?=[ [])|^@[aenprs]$/, text)
  if (base < 0) return lengthOf(/^[\w.*-]{1,40}(?= |$)/, text)
  return text[base] === '[' ? closing(text, base) : base
}
const known = (text: string, registry: string | undefined) => {
  const [, tag, id, end] = /^(#?)(?:minecraft:)?([a-z0-9_./-]+|[a-z0-9_.-]+:[a-z0-9_./-]+)((?=[ [])|$)/.exec(text) ?? []
  if (id === undefined || end === undefined) return -1
  const group = registry?.replace('minecraft:', '')
  const list = group && REGISTRIES[`${tag ? 'tag/' : ''}${group}`]
  if (list && !list.has(id)) return -1
  return lengthOf(/^#?[a-z0-9_.:/-]+/, text)
}
const json = (text: string) => {
  try {
    JSON.parse(text)
    return text.length
  } catch {
    return -1
  }
}

function read(node: Node, text: string): number {
  const { p: kind, q: limits = {} } = node
  switch (kind) {
    case 'integer':
    case 'float':
    case 'double': {
      const found = (kind === 'integer' ? /^-?\d+(?= |$)/ : NUMBER).exec(text)?.[0]
      return found === undefined || Number(found) < (limits.min ?? -Infinity) || Number(found) > (limits.max ?? Infinity)
        ? -1
        : found.length
    }
    case 'bool':
      return lengthOf(/^(?:true|false)(?= |$)/, text)
    case 'time':
      return lengthOf(/^\d+(?:\.\d+)?[dst]?(?= |$)/, text)
    case 'entity':
    case 'game_profile':
    case 'score_holder':
      return text.startsWith('@') ? people(text) : lengthOf(/^\S+/, text)
    case 'vec3':
    case 'block_pos':
      return lengthOf(spots(3), text)
    case 'vec2':
    case 'column_pos':
    case 'rotation':
      return lengthOf(spots(2), text)
    case 'resource':
    case 'resource_or_tag':
      return known(text, limits.registry)
    case 'dimension':
    case 'resource_location':
      return known(text, undefined)
    case 'item_stack': {
      const id = known(text, 'item')
      return id > 0 && text[id] === '[' ? closing(text, id) : id
    }
    case 'component':
    case 'style':
      return json(text) > 0
        ? text.length
        : text.startsWith('{') || text.startsWith('[')
          ? closing(text, 0)
          : lengthOf(/^"(?:[^"\\]|\\.)*"(?= |$)/, text)
    case 'nbt_compound_tag':
      return text.startsWith('{') ? closing(text, 0) : -1
    case 'slot_source':
    case 'item_slot':
      return lengthOf(SLOT, text)
    case 'gamemode':
      return lengthOf(/^(?:survival|creative|adventure|spectator)(?= |$)/, text)
    case 'scoreboard_slot':
      return lengthOf(/^(?:list|sidebar|below_name|sidebar\.team\.[a-z_]+)(?= |$)/, text)
    case 'objective_criteria': {
      const [all = '', kind = '', id = ''] = /^(?:minecraft\.)?(\w+):(?:minecraft\.)?([\w./-]+)(?= |$)/.exec(text) ?? []
      if (all)
        return REGISTRIES[STATS[kind] ?? '']?.has(id.replaceAll('.', '/')) || REGISTRIES[STATS[kind] ?? '']?.has(id) ? all.length : -1
      return lengthOf(/^(?:dummy|trigger|deathCount|playerKillCount|totalKillCount|health|food|air|armor|xp|level)(?= |$)/, text)
    }
    case 'objective':
    case 'word':
    case 'team':
      return lengthOf(/^[\w.+-]+(?= |$)/, text)
    case 'greedy_string':
    case 'message':
      return text.length || -1
    default:
      return lengthOf(/^\S+/, text)
  }
}

function walk(node: Node, text: string): boolean {
  if (text === '') return node.x === 1
  const rest = text.startsWith(' ') ? text.slice(1) : null
  if (rest === null) return false
  if (node.r) return walk({ c: { ...(node.r.length === 0 ? COMMANDS : COMMANDS[node.r[0]!]!.c) } }, text)
  if (!node.c) return false
  const [word = ''] = rest.split(' ')
  const literal = node.c[word]
  if (literal && !literal.p) return word === 'run' && !literal.c ? accepts(rest.slice(4)) : walk(literal, rest.slice(word.length))
  return Object.values(node.c).some((child) => {
    if (!child.p) return false
    const size = read(child, rest)
    return size > 0 && walk(child, rest.slice(size))
  })
}

export const accepts = (line: string): boolean => walk({ c: COMMANDS }, ` ${line.replace(/^\//, '').replace(/^minecraft:/, '')}`)
