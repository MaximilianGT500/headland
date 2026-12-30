import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { REGISTRIES } from './game.ts'
import { nbtOf, tag } from './region.ts'
import { uuidOf } from './services.ts'
import { box, spells, thing, type Thing } from './things.ts'
import { either } from './words.ts'

export const PEOPLE = ['Emi', 'Mia', 'Lea', 'Emily'] as const
export type Person = (typeof PEOPLE)[number]

const { half, int, ints, list, map, real, text } = tag

const PACKS: Record<Person, { bag: Thing[]; worn: Record<string, Thing>; ender: Thing[] }> = {
  Emi: {
    bag: [
      [
        0,
        'diamond_sword',
        1,
        {
          enchantments: spells({ sharpness: 5, looting: 3, unbreaking: 3 }),
          damage: int(214),
          custom_name: text(either('Hafenwächter', 'Harbour Guard')),
        },
      ],
      [1, 'diamond_pickaxe', 1, { enchantments: spells({ efficiency: 5, fortune: 3 }), damage: int(1190) }],
      [2, 'bow', 1, { enchantments: spells({ power: 4, infinity: 1 }), damage: int(48) }],
      [3, 'cooked_beef', 41],
      [4, 'torch', 64],
      [5, 'cobblestone', 64],
      [6, 'potion', 1, { potion_contents: map({ potion: text('minecraft:strong_healing') }) }],
      [7, 'ender_pearl', 13],
      [8, 'water_bucket', 1],
      [9, 'oak_log', 57],
      [10, 'oak_planks', 64],
      [11, 'glass', 32],
      [12, 'iron_ingot', 47],
      [13, 'gold_ingot', 18],
      [14, 'diamond', 23],
      [15, 'emerald', 9],
      [16, 'redstone', 64],
      [
        18,
        'shulker_box',
        1,
        {
          container: box([
            [0, 'rail', 64],
            [1, 'powered_rail', 38],
            [2, 'redstone_torch', 24],
            [3, 'minecart', 1],
            [9, 'iron_block', 12],
            [10, 'gold_block', 5],
          ]),
          custom_name: text(either('Bahnbau', 'Railway')),
        },
      ],
      [19, 'compass', 1],
      [20, 'arrow', 1],
      [21, 'bread', 12],
      [24, 'lapis_lazuli', 40],
      [27, 'firework_rocket', 52],
      [28, 'sea_lantern', 16],
      [35, 'totem_of_undying', 1],
    ],
    worn: {
      head: [0, 'diamond_helmet', 1, { enchantments: spells({ protection: 4, respiration: 3 }), damage: int(40) }],
      chest: [0, 'elytra', 1, { enchantments: spells({ mending: 1, unbreaking: 3 }), damage: int(320) }],
      legs: [0, 'diamond_leggings', 1, { damage: int(61) }],
      feet: [0, 'diamond_boots', 1, { enchantments: spells({ feather_falling: 4 }), damage: int(22) }],
      offhand: [0, 'shield', 1, { damage: int(210) }],
    },
    ender: [
      [0, 'netherite_ingot', 12],
      [1, 'diamond_block', 7],
      [2, 'enchanted_golden_apple', 2],
      [4, 'enchanted_book', 1, { stored_enchantments: spells({ mending: 1 }) }],
      [
        9,
        'shulker_box',
        1,
        {
          container: box([
            [0, 'diamond', 64],
            [1, 'diamond', 31],
            [2, 'emerald', 48],
          ]),
        },
      ],
      [13, 'nether_star', 1],
    ],
  },
  Mia: {
    bag: [
      [0, 'iron_sword', 1, { damage: int(203) }],
      [1, 'iron_pickaxe', 1, { damage: int(120) }],
      [2, 'iron_axe', 1],
      [3, 'golden_carrot', 28],
      [4, 'lantern', 22],
      [5, 'spruce_planks', 64],
      [6, 'spruce_log', 40],
      [8, 'white_wool', 31],
      [10, 'wheat', 55],
      [11, 'wheat_seeds', 48],
      [12, 'carrot', 33],
      [13, 'egg', 14],
      [14, 'red_wool', 20],
      [20, 'bone_meal', 61],
      [21, 'flint_and_steel', 1, { damage: int(12) }],
      [22, 'diamond', 6],
      [30, 'cake', 1],
    ],
    worn: {
      head: [0, 'leather_helmet', 1, { damage: int(4) }],
      chest: [0, 'iron_chestplate', 1, { damage: int(88) }],
      legs: [0, 'iron_leggings', 1],
      feet: [0, 'leather_boots', 1],
    },
    ender: [
      [0, 'diamond', 11],
      [1, 'name_tag', 3],
      [2, 'saddle', 1],
    ],
  },
  Lea: {
    bag: [
      [0, 'netherite_pickaxe', 1, { enchantments: spells({ efficiency: 5, fortune: 3, mending: 1, unbreaking: 3 }), damage: int(1720) }],
      [1, 'netherite_shovel', 1, { enchantments: spells({ efficiency: 4 }), damage: int(300) }],
      [2, 'diamond_axe', 1],
      [3, 'bread', 9],
      [4, 'torch', 51],
      [5, 'deepslate', 64],
      [6, 'cobblestone', 64],
      [7, 'cobblestone', 64],
      [8, 'lava_bucket', 1],
      [9, 'diamond', 64],
      [10, 'diamond', 47],
      [11, 'raw_iron', 64],
      [12, 'raw_gold', 39],
      [13, 'coal', 64],
      [14, 'ancient_debris', 3],
      [15, 'obsidian', 28],
      [17, 'splash_potion', 1, { potion_contents: map({ potion: text('minecraft:night_vision') }) }],
      [26, 'tnt', 44],
      [31, 'deepslate_diamond_ore', 11],
    ],
    worn: {
      head: [0, 'netherite_helmet', 1],
      chest: [0, 'netherite_chestplate', 1, { enchantments: spells({ protection: 4 }) }],
      legs: [0, 'diamond_leggings', 1, { damage: int(402) }],
      feet: [0, 'diamond_boots', 1],
      offhand: [0, 'torch', 64],
    },
    ender: [
      [0, 'diamond_block', 19],
      [1, 'netherite_scrap', 7],
      [2, 'emerald_block', 4],
    ],
  },
  Emily: {
    bag: [
      [0, 'stone_sword', 1, { damage: int(100) }],
      [1, 'stone_pickaxe', 1, { damage: int(30) }],
      [2, 'bread', 6],
      [3, 'torch', 11],
      [4, 'netherrack', 64],
      [5, 'quartz', 38],
      [6, 'glowstone', 9],
      [9, 'blaze_rod', 5],
      [10, 'nether_wart', 17],
      [11, 'gold_ingot', 8],
      [12, 'cooked_porkchop', 14],
    ],
    worn: { feet: [0, 'iron_boots', 1, { damage: int(150) }], chest: [0, 'leather_chestplate', 1] },
    ender: [[0, 'ender_chest', 1]],
  },
}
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

async function saveBag(world: string, name: string) {
  const number = PEOPLE.indexOf(name as Person) + 1
  const [x, z] = spotOf(name)
  const { bag, worn, ender } = PACKS[name as Person] ?? PACKS.Emily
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
    Inventory: list(bag.map((entry) => thing(entry, true))),
    equipment: map(Object.fromEntries(Object.entries(worn).map(([part, entry]) => [part, thing(entry)]))),
    EnderItems: list(ender.map((entry) => thing(entry, true))),
  })
  await mkdir(join(world, 'players/data'), { recursive: true })
  await writeFile(join(world, 'players/data', `${idOf(name)}.dat`), gzipSync(data))
}

const PARTS: Record<string, string> = {
  'armor.head': 'head',
  'armor.chest': 'chest',
  'armor.legs': 'legs',
  'armor.feet': 'feet',
  'weapon.offhand': 'offhand',
}

export async function takeFrom(world: string, name: string, place: string): Promise<boolean> {
  const pack = PACKS[name as Person]
  if (!pack) return false
  const [kind, slot = ''] = place.split('.')
  if (PARTS[place]) delete pack.worn[PARTS[place]]
  else if (kind === 'enderchest') pack.ender = pack.ender.filter(([at]) => at !== Number(slot))
  else pack.bag = pack.bag.filter(([at]) => at !== Number(slot) + (kind === 'inventory' ? 9 : 0))
  await saveBag(world, name)
  return true
}

export async function savePerson(world: string, name: string) {
  const number = PEOPLE.indexOf(name as Person) + 1
  await saveBag(world, name)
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
  for (const folder of ['stats', 'advancements']) await mkdir(join(world, 'players', folder), { recursive: true })
  await writeFile(join(world, 'players/advancements', `${idOf(name)}.json`), JSON.stringify({ ...feats, DataVersion: 5141 }))
  await writeFile(join(world, 'players/stats', `${idOf(name)}.json`), JSON.stringify({ stats, DataVersion: 5141 }))
}
