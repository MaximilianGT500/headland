import { tag } from './region.ts'
import { box, spells, thing, type Thing } from './things.ts'
import { either } from './words.ts'

interface Chest {
  land: string
  id: string
  at: [x: number, y: number, z: number]
  title?: string
  things: Thing[]
}

const { byte, int, ints, list, map, real, text } = tag
const stacks = (from: number, name: string, count: number): Thing[] =>
  Array.from({ length: Math.ceil(count / 64) }, (_, index) => [from + index, name, Math.min(64, count - index * 64)])
const [OVERWORLD, NETHER] = ['overworld', 'the_nether']

const CHESTS: Chest[] = [
  {
    land: OVERWORLD,
    id: 'chest',
    at: [14, 69, 3],
    title: either('Lager Stein', 'Stone store'),
    things: [...stacks(0, 'cobblestone', 832), ...stacks(13, 'stone', 384), ...stacks(19, 'deepslate', 250)],
  },
  {
    land: OVERWORLD,
    id: 'chest',
    at: [16, 69, 3],
    title: either('Lager Holz', 'Wood store'),
    things: [
      ...stacks(0, 'oak_log', 420),
      ...stacks(7, 'spruce_log', 310),
      ...stacks(12, 'birch_log', 96),
      ...stacks(14, 'oak_planks', 256),
      ...stacks(18, 'spruce_planks', 192),
    ],
  },
  {
    land: OVERWORLD,
    id: 'barrel',
    at: [18, 69, 3],
    title: either('Lager Erze', 'Ore store'),
    things: [
      ...stacks(0, 'raw_iron', 211),
      ...stacks(4, 'iron_ingot', 174),
      ...stacks(7, 'coal', 340),
      ...stacks(13, 'raw_copper', 128),
      ...stacks(15, 'redstone', 190),
      ...stacks(18, 'lapis_lazuli', 77),
      [21, 'gold_ingot', 36],
    ],
  },
  {
    land: OVERWORLD,
    id: 'chest',
    at: [38, 64, -17],
    things: [
      ...stacks(0, 'diamond', 205),
      ...stacks(4, 'deepslate_diamond_ore', 88),
      [6, 'emerald', 41],
      [
        9,
        'shulker_box',
        1,
        {
          container: box([
            [0, 'diamond_block', 14],
            [1, 'netherite_ingot', 3],
            [2, 'gold_block', 22],
          ]),
          custom_name: text(either('Nicht anfassen', 'Hands off')),
        },
      ],
      [10, 'diamond_pickaxe', 1, { enchantments: spells({ efficiency: 5, unbreaking: 3 }), damage: int(311) }],
    ],
  },
  {
    land: OVERWORLD,
    id: 'chest',
    at: [-22, 70, 9],
    things: [
      [0, 'wheat', 64],
      [1, 'wheat', 22],
      [2, 'bread', 31],
      [3, 'carrot', 64],
      [4, 'potato', 58],
      [5, 'cake', 1],
      [6, 'egg', 16],
      [9, 'white_wool', 44],
      [10, 'red_wool', 12],
    ],
  },
  { land: OVERWORLD, id: 'hopper', at: [13, 71, 22], things: [[0, 'wheat', 5]] },
  {
    land: OVERWORLD,
    id: 'blast_furnace',
    at: [-116, 68, -72],
    things: [
      [0, 'raw_iron', 37],
      [1, 'coal', 12],
      [2, 'iron_ingot', 26],
    ],
  },
  {
    land: OVERWORLD,
    id: 'chest',
    at: [-119, 68, -75],
    title: either('Steinbruch', 'Quarry'),
    things: [...stacks(0, 'cobblestone', 1204), ...stacks(20, 'deepslate', 310), [26, 'torch', 48]],
  },
  {
    land: OVERWORLD,
    id: 'barrel',
    at: [73, 63, 22],
    title: either('Fang des Tages', 'Catch of the day'),
    things: [
      [0, 'cod', 38],
      [1, 'salmon', 21],
      [2, 'fishing_rod', 1, { damage: int(40) }],
      [3, 'name_tag', 2],
    ],
  },
  {
    land: OVERWORLD,
    id: 'brewing_stand',
    at: [6, 69, 12],
    things: [
      [0, 'potion', 1, { potion_contents: map({ potion: text('minecraft:swiftness') }) }],
      [1, 'potion', 1, { potion_contents: map({ potion: text('minecraft:swiftness') }) }],
      [3, 'nether_wart', 7],
      [4, 'blaze_powder', 11],
    ],
  },
  {
    land: OVERWORLD,
    id: 'chest',
    at: [187, 105, 199],
    title: either('Aussicht', 'Lookout'),
    things: [
      [4, 'spyglass', 1],
      [12, 'firework_rocket', 64],
      [13, 'firework_rocket', 40],
      [14, 'cookie', 12],
    ],
  },
  {
    land: NETHER,
    id: 'chest',
    at: [4, 71, 6],
    title: either('Portal', 'Portal'),
    things: [
      [0, 'quartz', 64],
      [1, 'quartz', 51],
      [2, 'glowstone', 33],
      [3, 'gold_ingot', 47],
      [4, 'obsidian', 14],
      [5, 'flint_and_steel', 1, { damage: int(30) }],
    ],
  },
]

const CARTS: Chest[] = [
  {
    land: OVERWORLD,
    id: 'chest_minecart',
    at: [44, 68, 10],
    things: [
      [0, 'rail', 64],
      [1, 'rail', 64],
      [2, 'powered_rail', 30],
      [3, 'redstone_torch', 18],
    ],
  },
  { land: OVERWORLD, id: 'item_frame', at: [10, 71, 6], things: [[0, 'clock', 1]] },
]

const within = ({ at: [x, , z], land }: Chest, wanted: string, chunkX: number, chunkZ: number) =>
  land === wanted && x >> 4 === chunkX && z >> 4 === chunkZ

export const chestsIn = (land: string, chunkX: number, chunkZ: number) =>
  CHESTS.filter((chest) => within(chest, land, chunkX, chunkZ)).map(
    ({ id, at: [x, y, z], title, things }) =>
      map({
        id: text(`minecraft:${id}`),
        x: int(x),
        y: int(y),
        z: int(z),
        ...(title ? { CustomName: text(title) } : {}),
        Items: list(things.map((entry) => thing(entry, true))),
      }).body,
  )

export const cartsBy = (land: string): { x: number; z: number; data: Buffer }[] =>
  [
    ...Map.groupBy(
      CARTS.filter((cart) => cart.land === land),
      ({ at: [x, , z] }) => `${x >> 4} ${z >> 4}`,
    ),
  ].map(([chunk, carts]) => {
    const [x, z] = chunk.split(' ').map(Number) as [number, number]
    const root = map({
      DataVersion: int(5141),
      Position: ints([x, z]),
      Entities: list(
        carts.map(({ id, at, things }) =>
          map({
            id: text(`minecraft:${id}`),
            Pos: list(at.map((value) => real(value + 0.5))),
            ...(id === 'item_frame'
              ? { Item: thing(things[0]!), Facing: byte(2) }
              : { Items: list(things.map((entry) => thing(entry, true))) }),
          }),
        ),
      ),
    })
    return { x, z, data: Buffer.concat([Buffer.from([10, 0, 0]), root.body]) }
  })
