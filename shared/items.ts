export interface Item {
  slot: number
  id: string
  count: number
  damage: number | null
  enchanted: boolean
  name?: string
  lore?: string[]
  spells?: [id: string, level: number][]
  most?: number
  tint?: number
  potion?: string
  skin?: string
  inside?: Item[]
}

const BREWED: Record<string, number> = {
  swiftness: 0x33ebff,
  slowness: 0x8bafe0,
  strength: 0xffc700,
  healing: 0xf82423,
  harming: 0xa9656a,
  leaping: 0xfdff84,
  regeneration: 0xcd5cab,
  fire_resistance: 0xff9900,
  water_breathing: 0x98dac0,
  invisibility: 0xf6f6f6,
  night_vision: 0xc2ff66,
  weakness: 0x484d48,
  poison: 0x87a363,
  slow_falling: 0xf3cfb9,
  luck: 0x59c106,
  turtle_master: 0x8d82e6,
  wind_charged: 0xbdc9ff,
  weaving: 0x78695a,
  oozing: 0x99ffa3,
  infested: 0x8c9b8c,
  freezing: 0x9eeeee,
}

export const brewOf = (potion: string) => potion.replace(/^minecraft:/, '').replace(/^(?:long|strong)_/, '')
export const brewTint = (potion: string): number | null => BREWED[brewOf(potion)] ?? null
export const BOTTLES = ['potion', 'splash_potion', 'lingering_potion', 'tipped_arrow']

export const everyItem = (items: Item[]): Item[] => items.flatMap((item) => [item, ...everyItem(item.inside ?? [])])
