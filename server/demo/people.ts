import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { REGISTRIES } from './game.ts'
import { nbtOf, tag } from './region.ts'
import { uuidOf } from './services.ts'

export const PEOPLE = ['Emi', 'Mia', 'Lea', 'Emily'] as const
export type Person = (typeof PEOPLE)[number]

const PACK = [
  'diamond_sword',
  'diamond_pickaxe',
  'oak_log',
  'cooked_beef',
  'torch',
  'cobblestone',
  'iron_ingot',
  'ender_pearl',
  'water_bucket',
]
const SPOTS: Record<Person, [x: number, z: number]> = { Emi: [31, -12], Mia: [-46, 38], Lea: [74, -63], Emily: [12, 29] }

const BEDS: Record<Person, [x: number, y: number, z: number]> = {
  Emi: [11, 68, 12],
  Mia: [-16, 68, 11],
  Lea: [38, 68, -14],
  Emily: [-14, 68, -40],
}

export const dashed = (id: string) => id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
export const idOf = (name: string) => dashed(uuidOf(name))
export const spotOf = (name: string) => SPOTS[name as Person] ?? [8, 8]
export const addressOf = (name: string) => `203.0.113.${11 + Math.max(0, PEOPLE.indexOf(name as Person))}`

export async function savePerson(world: string, name: string) {
  const number = PEOPLE.indexOf(name as Person) + 1
  const [x, z] = spotOf(name)
  const { byte, half, int, ints, list, map, real, text } = tag
  const item = (slot: number, name: string, count: number, more = {}) =>
    map({ Slot: byte(slot), id: text(`minecraft:${name}`), count: int(count), ...more })
  const data = nbtOf({
    DataVersion: int(5141),
    Health: half(20 - number * 1.5),
    foodLevel: int(18),
    XpLevel: int(7 + number * 9),
    playerGameType: int(0),
    Dimension: text(number === 4 ? 'minecraft:the_nether' : 'minecraft:overworld'),
    Pos: list([real(x + 0.5), real(68), real(z + 0.5)]),
    LastDeathLocation: map({
      dimension: text('minecraft:overworld'),
      pos: ints([Math.round(x * 1.7 + 24), 66, Math.round(z * -1.4 - 18)]),
    }),
    respawn: map({ dimension: text('minecraft:overworld'), pos: ints(BEDS[name as Person] ?? [8, 68, 8]) }),
    Inventory: list(
      PACK.map((name, slot) =>
        item(
          slot,
          name,
          slot < 2 || slot === 8 ? 1 : 7 + slot * 5,
          slot === 0 ? { components: map({ 'minecraft:enchantments': map({ 'minecraft:sharpness': int(5) }) }) } : {},
        ),
      ),
    ),
    equipment: map({
      head: map({ id: text('minecraft:diamond_helmet'), count: int(1) }),
      chest: map({ id: text('minecraft:elytra'), count: int(1) }),
    }),
    EnderItems: list([item(0, 'netherite_ingot', 12)]),
  })
  const stone = 5200 * number
  const stats = {
    'minecraft:custom': {
      'minecraft:play_time': 1_728_000 * number,
      'minecraft:deaths': 3 + number * 2,
      'minecraft:mob_kills': 412 * number,
      'minecraft:player_kills': number - 1,
      'minecraft:walk_one_cm': 18_400_000 * number,
      'minecraft:jump': 9120 * number,
    },
    'minecraft:crafted': { 'minecraft:torch': 640 * number, 'minecraft:oak_planks': 1480 * number },
    'minecraft:mined': {
      'minecraft:stone': stone,
      'minecraft:deepslate': stone / 2,
      'minecraft:diamond_ore': number === 3 ? 190 : 4 * number,
      'minecraft:deepslate_diamond_ore': 9 * number,
      'minecraft:iron_ore': 120 * number,
      'minecraft:ancient_debris': number,
    },
  }
  const reached = REGISTRIES.advancement.filter((id, index) => /\/root$/.test(id!) || (index * 7 + number * 5) % 11 > number + 2)
  const feats = Object.fromEntries(
    reached.map((id, index) => {
      const at = new Date(Date.now() - (118 - index * 3.1 - number * 2) * 24 * 3_600_000)
      return [`minecraft:${id}`, { criteria: { demo: `${at.toISOString().slice(0, 19).replace('T', ' ')} +0000` }, done: true }]
    }),
  )
  for (const folder of ['data', 'stats', 'advancements']) await mkdir(join(world, 'players', folder), { recursive: true })
  await writeFile(join(world, 'players/advancements', `${idOf(name)}.json`), JSON.stringify({ ...feats, DataVersion: 5141 }))
  await writeFile(join(world, 'players/data', `${idOf(name)}.dat`), gzipSync(data))
  await writeFile(join(world, 'players/stats', `${idOf(name)}.json`), JSON.stringify({ stats, DataVersion: 5141 }))
}
