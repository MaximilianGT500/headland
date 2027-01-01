type Rgb = number

const DYES: Record<string, Rgb> = {
  white: 0xe4e7e8,
  light_gray: 0x9a9a92,
  gray: 0x4a4f52,
  black: 0x1b1c21,
  brown: 0x744a2b,
  red: 0xa12c25,
  orange: 0xe5700e,
  yellow: 0xf2c226,
  lime: 0x6eb41a,
  green: 0x566d1c,
  cyan: 0x168791,
  light_blue: 0x3cabd6,
  blue: 0x36399c,
  purple: 0x792aab,
  magenta: 0xbb45b2,
  pink: 0xec8dab,
}

const WOODS: Record<string, Rgb> = {
  dark_oak: 0x43301a,
  pale_oak: 0xe0d7d3,
  oak: 0xa2834f,
  spruce: 0x735431,
  birch: 0xc0b078,
  jungle: 0xa07350,
  acacia: 0xa95b33,
  mangrove: 0x763631,
  cherry: 0xe3b3ad,
  bamboo: 0xc2ad51,
  poplar: 0x9b9083,
  petrified_oak: 0xa2834f,
  crimson: 0x6a344b,
  warped: 0x2b6963,
}

const LEAVES: Record<string, Rgb> = {
  dark_oak: 0x2f5b16,
  pale_oak: 0x7c8378,
  oak: 0x3f7420,
  spruce: 0x33552f,
  birch: 0x587a38,
  jungle: 0x2f7a12,
  acacia: 0x5a7a1a,
  mangrove: 0x4a7a1c,
  cherry: 0xe6a6c4,
  azalea: 0x5c7a2c,
  red_poplar: 0xb0432b,
  orange_poplar: 0xcf7528,
  yellow_poplar: 0xd8ae36,
}

const RULES: [pattern: RegExp, color: Rgb][] = [
  [/^dead_.*coral/, 0x7c7570],
  [/^tube_coral/, 0x3457c9],
  [/^brain_coral/, 0xc9578f],
  [/^bubble_coral/, 0xa01f9c],
  [/^fire_coral/, 0xa32a2f],
  [/^horn_coral/, 0xd1bd3f],
  [/^potted_|^flower_pot|decorated_pot/, 0x7a4236],
  [/_(?:head|skull)$/, 0xb4b4a8],
  [/cinnabar/, 0xa8402f],
  [/sulfur/, 0xcdbb4a],
  [/soulshale/, 0x3f6a60],
  [/^icicle/, 0xa5c8f2],
  [/^red_shrub/, 0xa63a2e],
  [/^pale_(?:moss|hanging_moss)/, 0x6b7069],
  [/^resin/, 0xd9631a],
  [/^nether_portal/, 0x5a0bc0],
  [/^end_(?:portal|gateway)$/, 0x0b0d1a],
  [/end_stone|end_portal_frame/, 0xdcdfa0],
  [/glowstone|redstone_lamp/, 0xd9a859],
  [/^redstone_block/, 0xa81c08],
  [/^grass_block|^moss|tall_grass|^fern$|^large_fern/, 0x6a9a3c],
  [/podzol/, 0x5c3f18],
  [/mycelium/, 0x6f6265],
  [/dirt_path/, 0x94793f],
  [/farmland/, 0x52311a],
  [/coarse_dirt|rooted_dirt|^dirt|packed_mud|mud_brick/, 0x866043],
  [/^mud$|muddy/, 0x3c393c],
  [/red_sand/, 0xbe6621],
  [/soul_sand|soul_soil/, 0x513e32],
  [/sand/, 0xdbcfa3],
  [/gravel/, 0x847f7e],
  [/^clay/, 0xa0a6b3],
  [/powder_snow|snow/, 0xf4fbfb],
  [/blue_ice/, 0x74a8fd],
  [/ice/, 0x92b8fd],
  [/magma/, 0x8e3f1f],
  [/lava/, 0xd45a12],
  [/kelp|seagrass|water|bubble/, 0x3f60c8],
  [/deepslate|tuff/, 0x505052],
  [/blackstone|basalt/, 0x3a343c],
  [/obsidian/, 0x171226],
  [/bedrock/, 0x3c3c3c],
  [/calcite|quartz|diorite|bone_block/, 0xdedbd5],
  [/granite/, 0x956755],
  [/andesite|cobble|stone|furnace|smoker|dispenser|dropper|observer|lodestone|cauldron|hopper|iron|chain|anvil/, 0x7f7f7f],
  [/chorus/, 0x5e3a5e],
  [/purpur/, 0xa97da9],
  [/netherrack|nether_brick|nether_wart|crimson_nylium|red_nether/, 0x6b2f2f],
  [/warped_nylium|warped_wart|sculk|prismarine/, 0x2f7d78],
  [/glowstone|shroomlight|froglight|sea_lantern|lantern|torch|candle|campfire/, 0xd9a859],
  [/raw_gold|gold/, 0xf0c33b],
  [/diamond/, 0x62e0d8],
  [/emerald/, 0x2bc455],
  [/lapis/, 0x23479c],
  [/redstone|tnt/, 0xa81c08],
  [/copper/, 0xb8674b],
  [/coal|netherite/, 0x26242a],
  [/amethyst/, 0x8662bf],
  [/brick/, 0x966153],
  [/terracotta/, 0x985e43],
  [/hay|wheat|bamboo/, 0xb39a25],
  [/melon/, 0x6f9020],
  [/pumpkin/, 0xc67618],
  [/cactus|sugar_cane|vine|lily|bush|crop|carrot|potato|beetroot|sapling|azalea|dripleaf|leaves|roots/, 0x4f8a2a],
  [/mushroom_stem|mushroom/, 0xb9a58b],
  [/honey|honeycomb|bee/, 0xe59a26],
  [/slime/, 0x70c05c],
  [/sponge/, 0xc3c04a],
  [/glass/, 0xb8d4dc],
  [/rail|ladder|scaffolding|barrel|chest|bookshelf|crafting|composter|loom|lectern|table|sign|fence|door|plank|log|wood|beehive/, 0x8f7748],
  [/wool|carpet|bed|banner|shulker/, 0xc9c9c9],
  [/ancient_debris|creaking_heart/, 0x5f4238],
  [/lightning_rod/, 0xb8674b],
  [/^bell$/, 0xf0c33b],
  [/beacon|conduit/, 0x76c9c4],
  [/^soul_fire/, 0x33c1c5],
  [/fire$/, 0xd97f25],
  [/piston|note_block|jukebox|target|daylight_detector|cocoa/, 0x8f7748],
  [/command_block|structure_block|jigsaw|test_/, 0xa57f68],
  [/spawner|vault|respawn_anchor|dragon_egg|heavy_core/, 0x2c333d],
  [/crimson_fungus/, 0xa32a22],
  [/warped_fungus|nether_sprouts|glow_lichen/, 0x3d8f82],
  [/propagule|frogspawn|sea_pickle|pitcher/, 0x5c7a34],
  [/_egg$|cake|end_rod|dried_ghast/, 0xe0d8c2],
]

const INVISIBLE =
  /^(?:air|cave_air|void_air|light|barrier|structure_void|glass|glass_pane|tripwire|short_grass|grass|dead_bush|short_dry_grass|tall_dry_grass|rail|torch|wall_torch|lever|.*_button|.*_pressure_plate|ladder|redstone_wire|string|iron_bars|chain|.*_chain|cobweb|leaf_litter|wildflowers|pink_petals|firefly_bush)$/
const FLOWERS: Record<string, Rgb> = {
  poppy: 0xb8302a,
  dandelion: 0xf0d02c,
  golden_dandelion: 0xf0c33b,
  allium: 0xb878e8,
  azure_bluet: 0xe4e8df,
  blue_orchid: 0x2aa7dd,
  cornflower: 0x4a66d8,
  closed_eyeblossom: 0x6b6470,
  open_eyeblossom: 0xe07a2f,
  lily_of_the_valley: 0xeef2ec,
  lilac: 0xb78bbd,
  orange_tulip: 0xdf7a28,
  oxeye_daisy: 0xeeeedd,
  peony: 0xd9a4d6,
  pink_tulip: 0xe2b4d6,
  red_tulip: 0xc0392b,
  rose_bush: 0xa32a22,
  spore_blossom: 0xcf62a0,
  sunflower: 0xf0c02c,
  torchflower: 0xd97a2a,
  white_tulip: 0xe8eee4,
  wither_rose: 0x2a2a20,
}

const SHINING: [pattern: RegExp, strength: number][] = [
  [/^(?:soul_(?:torch|wall_torch|lantern|campfire|fire)|crying_obsidian)$/, 10],
  [/^(?:wall_torch|torch|copper_torch|copper_wall_torch|end_rod|cave_vines(?:_plant)?)$/, 14],
  [/^(?:redstone_torch|redstone_wall_torch|ender_chest|enchanting_table|glow_lichen)$/, 7],
  [/^(?:nether_portal)$/, 11],
  [/^magma_block$/, 3],
  [
    /^(?:lantern|(?:waxed_)?(?:exposed_|weathered_|oxidized_)?copper_lantern|glowstone|sea_lantern|shroomlight|jack_o_lantern|lava|fire|campfire|beacon|conduit|end_portal|end_gateway|(?:ochre|verdant|pearlescent)_froglight)$/,
    15,
  ],
]
const MOST_KNOWN = 20_000
const strengths = new Map<string, number>()

export function shineOf(name: string): number {
  let strength = strengths.get(name)
  if (strength === undefined) {
    const block = name.slice(name.indexOf(':') + 1)
    strength = SHINING.find(([pattern]) => pattern.test(block))?.[1] ?? 0
    if (strengths.size >= MOST_KNOWN) strengths.clear()
    strengths.set(name, strength)
  }
  return strength
}

const known = new Map<string, Rgb>()

export function colorOf(name: string): Rgb {
  const found = known.get(name)
  if (found !== undefined) return found
  const color = pick(name.slice(name.indexOf(':') + 1))
  if (known.size >= MOST_KNOWN) known.clear()
  known.set(name, color)
  return color
}

function pick(block: string): Rgb {
  if (INVISIBLE.test(block)) return -1
  if (Object.hasOwn(FLOWERS, block)) return FLOWERS[block]!
  if (/_leaves$/.test(block)) {
    const kind = Object.keys(LEAVES).find((wood) => block.replace(/^flowering_/, '').startsWith(wood))
    return kind ? LEAVES[kind]! : 0x4a7a2a
  }
  if (
    /_(?:wool|wool_slab|wool_stairs|carpet|concrete|concrete_slab|concrete_stairs|concrete_powder|terracotta|stained_glass|stained_glass_pane|bed|banner|shulker_box|candle)$/.test(
      block,
    )
  ) {
    const dye = Object.keys(DYES)
      .filter((name) => block.startsWith(`${name}_`))
      .sort((a, b) => b.length - a.length)[0]
    if (dye) return /terracotta$/.test(block) ? blend(DYES[dye]!, 0x985e43, 0.5) : DYES[dye]!
  }
  if (/_(?:planks|log|wood|stem|hyphae|slab|stairs|fence|fence_gate|door|trapdoor|sign|shelf|mosaic)$|^stripped_/.test(block)) {
    const kind = Object.keys(WOODS).find((wood) => block.replace(/^stripped_/, '').startsWith(wood))
    if (kind) return WOODS[kind]!
  }
  return RULES.find(([pattern]) => pattern.test(block))?.[1] ?? 0x8a8a86
}

export const blend = (a: Rgb, b: Rgb, share: number): Rgb =>
  (Math.round(((a >> 16) & 255) * (1 - share) + ((b >> 16) & 255) * share) << 16) |
  (Math.round(((a >> 8) & 255) * (1 - share) + ((b >> 8) & 255) * share) << 8) |
  Math.round((a & 255) * (1 - share) + (b & 255) * share)
