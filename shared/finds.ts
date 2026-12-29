import { m, type Text } from './speech.ts'

export interface Find {
  id: string
  title: Text
  dimension: string
  since: string
}

const OVERWORLD = 'minecraft:overworld'
const NETHER = 'minecraft:the_nether'
const END = 'minecraft:the_end'
const FIRST = '1.19'

export const STRUCTURES: Find[] = [
  { id: '#minecraft:village', title: m`Dorf`, dimension: OVERWORLD, since: FIRST },
  { id: 'minecraft:stronghold', title: m`Festung mit Endportal`, dimension: OVERWORLD, since: FIRST },
  { id: 'minecraft:trial_chambers', title: m`Prüfungskammern`, dimension: OVERWORLD, since: '1.21' },
  { id: 'minecraft:ancient_city', title: m`Antike Stätte`, dimension: OVERWORLD, since: FIRST },
  { id: 'minecraft:mansion', title: m`Waldanwesen`, dimension: OVERWORLD, since: FIRST },
  { id: 'minecraft:monument', title: m`Ozeanmonument`, dimension: OVERWORLD, since: FIRST },
  { id: 'minecraft:pillager_outpost', title: m`Plünderer-Außenposten`, dimension: OVERWORLD, since: FIRST },
  { id: '#minecraft:mineshaft', title: m`Mine`, dimension: OVERWORLD, since: FIRST },
  { id: '#minecraft:ruined_portal', title: m`Portalruine`, dimension: OVERWORLD, since: FIRST },
  { id: '#minecraft:shipwreck', title: m`Schiffswrack`, dimension: OVERWORLD, since: FIRST },
  { id: '#minecraft:ocean_ruin', title: m`Ozeanruine`, dimension: OVERWORLD, since: FIRST },
  { id: 'minecraft:buried_treasure', title: m`Vergrabener Schatz`, dimension: OVERWORLD, since: FIRST },
  { id: 'minecraft:desert_pyramid', title: m`Wüstentempel`, dimension: OVERWORLD, since: FIRST },
  { id: 'minecraft:jungle_pyramid', title: m`Dschungeltempel`, dimension: OVERWORLD, since: FIRST },
  { id: 'minecraft:swamp_hut', title: m`Sumpfhütte`, dimension: OVERWORLD, since: FIRST },
  { id: 'minecraft:igloo', title: m`Iglu`, dimension: OVERWORLD, since: FIRST },
  { id: 'minecraft:trail_ruins', title: m`Pfadruinen`, dimension: OVERWORLD, since: '1.20' },
  { id: '#minecraft:abandoned_camp', title: m`Verlassenes Lager`, dimension: OVERWORLD, since: '26.3' },
  { id: 'minecraft:fortress', title: m`Netherfestung`, dimension: NETHER, since: FIRST },
  { id: 'minecraft:bastion_remnant', title: m`Bastionsruine`, dimension: NETHER, since: FIRST },
  { id: '#minecraft:ruined_portal', title: m`Portalruine`, dimension: NETHER, since: FIRST },
  { id: 'minecraft:end_city', title: m`Endsiedlung`, dimension: END, since: FIRST },
]

export const NEAREST = /\[(-?\d+),? (~|-?\d+),? (-?\d+)\] \((\d+) blocks? away\)/
export const NOT_FOUND = /Could not find|There is no (?:structure|biome)|Unknown or incomplete|Incorrect argument|Can't find element/

const NETHER_BIOMES = /^(?:nether_wastes|crimson_forest|warped_forest|soul_sand_valley|basalt_deltas)$/
const END_BIOMES = /^(?:the_end|end_barrens|end_highlands|end_midlands|small_end_islands)$/

export const homeOf = (biome: string): string | null =>
  biome === 'the_void' ? null : NETHER_BIOMES.test(biome) ? NETHER : END_BIOMES.test(biome) ? END : OVERWORLD
