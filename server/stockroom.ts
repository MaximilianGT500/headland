import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { everyItem, type Item } from '../shared/items.ts'
import type { Holder, StockFind, StockLine, StockPlace, StockState } from '../shared/stock.ts'
import { MOST_REGION, openChunk, outsideIn, slotsOf } from './anvil.ts'
import { listInSync, readInSync, statInSync } from './fence.ts'
import { plainOf, readItem } from './items.ts'
import { isCompound, numberIn, readNbt, Reader, textIn, type Compound, type Tag } from './nbt.ts'

const COMPOUND = 10
const LIST = 9
const DEEPEST = 6
const SHOWN = 200
const MOST_LINES = 3000
const MOST_PLAYER = 64 * 1024 * 1024
const CARRIERS = /(?:minecart|boat|raft)$|^(?:item|item_frame|glow_item_frame|armor_stand|donkey|mule|llama|trader_llama|allay)$/
const NOT_HELD = new Set([
  'Offers',
  'Brain',
  'RecipesUsed',
  'components',
  'tag',
  'SpawnData',
  'SpawnPotentials',
  'spawn_data',
  'bees',
  'Bees',
])
const END = '.json.gz'

type Held = Holder & { items: Item[] }

const bare = (id: string) => id.replace(/^minecraft:/, '')
const isItem = (tag: Compound) => typeof tag.id === 'string' && (tag.count !== undefined || tag.Count !== undefined)

function gather(tag: Tag | undefined, into: Item[], depth = 0) {
  if (depth > DEEPEST) return
  if (Array.isArray(tag)) for (const entry of tag) gather(entry, into, depth + 1)
  else if (isCompound(tag)) {
    if (isItem(tag)) {
      const item = readItem(tag, numberIn(tag.Slot) ?? into.length)
      if (item) into.push(item)
      return
    }
    for (const [key, value] of Object.entries(tag)) if (typeof value === 'object' && !NOT_HELD.has(key)) gather(value, into, depth + 1)
  }
}

function holderIn(tag: Tag, kind: 'block' | 'entity', dimension: string): Held | null {
  if (!isCompound(tag)) return null
  const id = bare(textIn(tag.id) ?? '')
  if (!id) return null
  const items: Item[] = []
  if (kind === 'block') gather(Object.fromEntries(Object.entries(tag).filter(([key]) => key !== 'id')), items)
  else if (CARRIERS.test(id) || (Array.isArray(tag.Items) && tag.Items.length > 0))
    for (const key of ['Items', 'Item', 'Inventory', 'equipment', 'HandItems', 'ArmorItems']) gather(tag[key], items)
  if (items.length === 0) return null
  const [x, y, z] =
    kind === 'block'
      ? [numberIn(tag.x), numberIn(tag.y), numberIn(tag.z)]
      : Array.isArray(tag.Pos)
        ? tag.Pos.map((entry) => numberIn(entry))
        : []
  return {
    kind,
    id,
    name: plainOf(tag.CustomName).trim().slice(0, 100) || null,
    dimension,
    x: Math.floor(x ?? 0),
    y: Math.floor(y ?? 0),
    z: Math.floor(z ?? 0),
    items,
  }
}

function holdersIn(data: Buffer, dimension: string): Held[] {
  const reader = new Reader(data)
  const held: Held[] = []
  const take = (kind: 'block' | 'entity') => {
    const list = reader.value(LIST)
    if (Array.isArray(list)) held.push(...list.flatMap((entry) => holderIn(entry, kind, dimension) ?? []))
  }
  const body = () => {
    for (let type = reader.type(); type !== 0; type = reader.type()) {
      const key = reader.text()
      if (key === 'Level' && type === COMPOUND) body()
      else if (type === LIST && (key === 'block_entities' || key === 'TileEntities')) take('block')
      else if (type === LIST && key === 'Entities') take('entity')
      else reader.skip(type)
    }
  }
  reader.type()
  reader.words()
  body()
  return held
}

function keep(target: string, held: Held[]) {
  writeFileSync(`${target}.neu`, gzipSync(JSON.stringify(held), { level: 3 }))
  renameSync(`${target}.neu`, target)
}
const read = (path: string): Held[] => {
  try {
    return JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) as Held[]
  } catch {
    return []
  }
}
const kept = (folder: string) => {
  try {
    return readdirSync(folder).filter((name) => name.endsWith(END))
  } catch {
    return []
  }
}

export function countRegion(root: string, region: string, dimension: string, folder: string, label: string): string | null {
  const info = statInSync(root, region)
  if (!info) return null
  const { size, mtimeMs } = info
  const name = `${label}.${Math.round(mtimeMs)}-${size}${END}`
  mkdirSync(folder, { recursive: true })
  if (kept(folder).includes(name)) return name
  const file = readInSync(root, region, MOST_REGION)
  const outside = outsideIn(root, region)
  const held = slotsOf(file).flatMap((slot) => {
    const data = openChunk(file, slot, outside)
    try {
      return data ? holdersIn(data, dimension) : []
    } catch {
      return []
    }
  })
  keep(join(folder, name), held)
  return name
}

export function countPlayers(root: string, players: string, names: [uuid: string, name: string][], folder: string): string {
  const known = new Map(names)
  const held: Held[] = []
  const files = listInSync(root, players).flatMap(({ name }) => (/^[\da-f-]{36}\.dat$/i.test(name) ? [name] : []))
  for (const file of files) {
    const uuid = file.slice(0, -4)
    let data: Compound
    try {
      data = readNbt(readInSync(root, join(players, file), MOST_PLAYER))
    } catch {
      continue
    }
    const pos = Array.isArray(data.Pos) ? data.Pos.map((entry) => Math.floor(numberIn(entry) ?? 0)) : []
    const dimension = typeof data.Dimension === 'string' ? data.Dimension : null
    const place = { name: known.get(uuid) ?? null, dimension, x: pos[0] ?? 0, y: pos[1] ?? 0, z: pos[2] ?? 0 }
    const own: Item[] = []
    gather(data.Inventory, own)
    gather(data.equipment, own)
    const stored: Item[] = []
    gather(data.EnderItems, stored)
    if (own.length > 0) held.push({ kind: 'player', id: uuid, ...place, items: own })
    if (stored.length > 0) held.push({ kind: 'ender', id: uuid, ...place, items: stored })
  }
  mkdirSync(folder, { recursive: true })
  const name = `spieler${END}`
  keep(join(folder, name), held)
  return name
}

const holderOf = ({ items: _items, ...holder }: Held): Holder => holder

export function sumStock(folder: string, keepOnly: string[]): Omit<StockState, 'at' | 'world'> {
  const wanted = new Set(keepOnly)
  const lines = new Map<string, StockLine>()
  let holders = 0
  let items = 0
  for (const name of kept(folder)) {
    if (!wanted.has(name)) {
      rmSync(join(folder, name), { force: true })
      continue
    }
    for (const held of read(join(folder, name))) {
      holders++
      const here = new Map<string, number>()
      for (const { id, count } of everyItem(held.items)) here.set(id, (here.get(id) ?? 0) + count)
      for (const [id, count] of here) {
        items += count
        const line = lines.get(id)
        if (!line) lines.set(id, { id, count, holders: 1, best: holderOf(held), most: count })
        else {
          line.count += count
          line.holders++
          if (count > line.most) Object.assign(line, { best: holderOf(held), most: count })
        }
      }
    }
  }
  return { holders, items, lines: [...lines.values()].sort((a, b) => b.count - a.count).slice(0, MOST_LINES) }
}

export function findStock(folder: string, item: string): StockFind {
  const places: StockPlace[] = []
  let count = 0
  let holders = 0
  for (const name of kept(folder))
    for (const held of read(join(folder, name))) {
      const here = everyItem(held.items).reduce((sum, entry) => (entry.id === item ? sum + entry.count : sum), 0)
      if (here === 0) continue
      count += here
      holders++
      places.push({ ...held, count: here })
      if (places.length > SHOWN * 4) places.sort((a, b) => b.count - a.count).splice(SHOWN)
    }
  return { count, holders, places: places.sort((a, b) => b.count - a.count).slice(0, SHOWN) }
}
