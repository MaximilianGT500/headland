import { BOTTLES, brewTint, type Item } from '../shared/items.ts'
import { dig, isCompound, numberIn, textIn, type Tag } from './nbt.ts'

const DEEPEST = 4
const MOST_LINES = 12
const LONGEST = 200

const bare = (id: string) => id.replace(/^minecraft:/, '')

export function plainOf(tag: Tag | undefined, depth = 0): string {
  if (tag === undefined || depth > 12) return ''
  if (typeof tag === 'string') {
    if (/^\s*[[{"]/.test(tag))
      try {
        return plainOf(JSON.parse(tag) as Tag, depth + 1)
      } catch {
        return tag.replace(/§./g, '')
      }
    return tag.replace(/§./g, '')
  }
  if (Array.isArray(tag)) return tag.map((entry) => plainOf(entry, depth + 1)).join('')
  if (!isCompound(tag)) return typeof tag === 'number' || typeof tag === 'bigint' ? String(tag) : ''
  const own = typeof tag.text === 'string' ? tag.text.replace(/§./g, '') : typeof tag.fallback === 'string' ? tag.fallback : ''
  return own + plainOf(tag.extra, depth + 1)
}

function spellsOf(parts: Tag | undefined, old: Tag | undefined): [string, number][] {
  for (const name of ['minecraft:enchantments', 'minecraft:stored_enchantments']) {
    const found = dig(parts, name)
    const levels = dig(found, 'levels') ?? found
    if (isCompound(levels)) {
      const spells = Object.entries(levels).flatMap(([id, level]): [string, number][] =>
        id.includes(':') ? [[bare(id), numberIn(level) ?? 1]] : [],
      )
      if (spells.length > 0) return spells
    }
  }
  const list = [dig(old, 'Enchantments'), dig(old, 'StoredEnchantments')].find((entry) => Array.isArray(entry) && entry.length > 0)
  return Array.isArray(list)
    ? list.flatMap((entry): [string, number][] => {
        const id = textIn(dig(entry, 'id'))
        return id ? [[bare(id), numberIn(dig(entry, 'lvl')) ?? 1]] : []
      })
    : []
}

function skinOf(tag: Tag | undefined): string | null {
  const id = dig(tag, 'id') ?? dig(tag, 'Id')
  if (!(id instanceof Int32Array) || id.length !== 4) return null
  const hex = [...id].map((part) => (part >>> 0).toString(16).padStart(8, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

export function readItem(tag: Tag, slot?: number, depth = 0): Item | null {
  if (!isCompound(tag)) return null
  const id = textIn(tag.id)
  if (!id || id === 'minecraft:air') return null
  const old = dig(tag, 'tag')
  const parts = dig(tag, 'components')
  const kind = bare(id)
  const spells = spellsOf(parts, old)
  const oldest = dig(old, 'ench')
  const item: Item = {
    slot: slot ?? numberIn(tag.Slot) ?? 0,
    id: kind,
    count: numberIn(tag.count) ?? numberIn(tag.Count) ?? 1,
    damage: numberIn(dig(parts, 'minecraft:damage')) ?? numberIn(dig(old, 'Damage')),
    enchanted: spells.length > 0 || (Array.isArray(oldest) && oldest.length > 0),
  }
  const name = plainOf(dig(parts, 'minecraft:custom_name') ?? dig(old, 'display', 'Name')).trim()
  if (name) item.name = name.slice(0, LONGEST)
  const lore = dig(parts, 'minecraft:lore') ?? dig(old, 'display', 'Lore')
  if (Array.isArray(lore)) {
    const lines = lore.slice(0, MOST_LINES).map((line) => plainOf(line).slice(0, LONGEST))
    if (lines.some(Boolean)) item.lore = lines
  }
  if (spells.length > 0) item.spells = spells
  const most = numberIn(dig(parts, 'minecraft:max_damage'))
  if (most) item.most = most
  const contents = dig(parts, 'minecraft:potion_contents')
  const potion = textIn(contents) ?? textIn(dig(contents, 'potion')) ?? textIn(dig(old, 'Potion'))
  if (potion && BOTTLES.includes(kind)) item.potion = bare(potion)
  const dye = dig(parts, 'minecraft:dyed_color')
  const tint =
    numberIn(dye) ??
    numberIn(dig(dye, 'rgb')) ??
    numberIn(dig(old, 'display', 'color')) ??
    numberIn(dig(contents, 'custom_color')) ??
    numberIn(dig(old, 'CustomPotionColor')) ??
    (item.potion ? brewTint(item.potion) : null)
  if (tint !== null) item.tint = tint & 0xffffff
  if (kind === 'player_head') {
    const skin = skinOf(dig(parts, 'minecraft:profile') ?? dig(old, 'SkullOwner'))
    if (skin) item.skin = skin
  }
  if (depth < DEEPEST) {
    const inside = insideOf(parts, old, depth + 1)
    if (inside.length > 0) item.inside = inside
  }
  return item
}

function insideOf(parts: Tag | undefined, old: Tag | undefined, depth: number): Item[] {
  const held = dig(parts, 'minecraft:container')
  if (Array.isArray(held)) return held.flatMap((entry) => readItem(dig(entry, 'item') ?? 0, numberIn(dig(entry, 'slot')) ?? 0, depth) ?? [])
  const list = dig(parts, 'minecraft:bundle_contents') ?? dig(old, 'BlockEntityTag', 'Items') ?? dig(old, 'Items')
  if (!Array.isArray(list)) return []
  return list.flatMap((entry, index) => readItem(entry, numberIn(dig(entry, 'Slot')) ?? index, depth) ?? [])
}

export const readItems = (tag: Tag | undefined): Item[] => (Array.isArray(tag) ? tag.flatMap((entry) => readItem(entry) ?? []) : [])
