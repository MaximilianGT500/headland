import { m, type Text } from './speech.ts'

export type GameKind =
  'fish' | 'mobs' | 'hunt' | 'mine' | 'craft' | 'breed' | 'trade' | 'walk' | 'swim' | 'boat' | 'ride' | 'fly' | 'jump' | 'duels'
export type Needs = 'block' | 'item' | 'entity'

interface GameInfo {
  name: Text
  title: Text
  counts: string
  needs?: Needs
  way?: boolean
  one?: string
  many?: string
}

const stat = (name: string) => `minecraft.custom:minecraft.${name}`

export const GAMES: Record<GameKind, GameInfo> = {
  fish: {
    name: m`Wettfischen`,
    title: m`Die meisten Fische fangen`,
    counts: stat('fish_caught'),
    one: m`Fisch`,
    many: m`Fische`,
  },
  mobs: {
    name: m`Monsterjagd`,
    title: m`Die meisten Kreaturen besiegen`,
    counts: stat('mob_kills'),
    one: m`Kreatur`,
    many: m`Kreaturen`,
  },
  hunt: { name: m`Jagd`, title: m`Eine bestimmte Kreatur besiegen`, counts: 'minecraft.killed:minecraft.*', needs: 'entity' },
  mine: { name: m`Schürfen`, title: m`Einen bestimmten Block abbauen`, counts: 'minecraft.mined:minecraft.*', needs: 'block' },
  craft: { name: m`Werkstatt`, title: m`Einen Gegenstand herstellen`, counts: 'minecraft.crafted:minecraft.*', needs: 'item' },
  breed: {
    name: m`Zuchttag`,
    title: m`Die meisten Tiere züchten`,
    counts: stat('animals_bred'),
    one: m`Tier`,
    many: m`Tiere`,
  },
  trade: {
    name: m`Markttag`,
    title: m`Am häufigsten mit Dorfbewohnern handeln`,
    counts: stat('traded_with_villager'),
    one: m`Handel`,
    many: m`Handel¦mehrere`,
  },
  walk: {
    name: m`Wettlauf`,
    title: m`Am weitesten sprinten`,
    counts: stat('sprint_one_cm'),
    way: true,
  },
  swim: {
    name: m`Wettschwimmen`,
    title: m`Am weitesten schwimmen`,
    counts: stat('swim_one_cm'),
    way: true,
  },
  boat: { name: m`Bootsrennen`, title: m`Am weitesten mit dem Boot fahren`, counts: stat('boat_one_cm'), way: true },
  ride: { name: m`Wettreiten`, title: m`Am weitesten auf einem Pferd reiten`, counts: stat('horse_one_cm'), way: true },
  fly: { name: m`Wettfliegen`, title: m`Am weitesten mit Elytren fliegen`, counts: stat('aviate_one_cm'), way: true },
  jump: { name: m`Wetthüpfen`, title: m`Am häufigsten springen`, counts: stat('jump'), one: m`Sprung`, many: m`Sprünge` },
  duels: { name: m`Turnier`, title: m`Die meisten Duelle gewinnen`, counts: stat('player_kills'), one: m`Duell`, many: m`Duelle` },
}
export const GAME_IDS = Object.keys(GAMES) as GameKind[]
export const PLACES = 3

export interface Game {
  kind: GameKind
  what: string
  prizes: string[]
  everyone: string
}
export interface ContestWish {
  title: string
  minutes: number
  game: Game
}
export interface Rank {
  uuid: string
  name: string
  value: number
}
export type ContestState = 'running' | 'over' | 'void'
export interface Contest extends ContestWish {
  id: string
  state: ContestState
  startedAt: number
  endsAt: number
  ranks: Rank[]
}
export interface Contests {
  running: Contest | null
  past: Contest[]
}

export function criterionOf({ kind, what }: Pick<Game, 'kind' | 'what'>): string {
  const [space, path] = what.includes(':') ? what.split(':') : ['minecraft', what]
  return GAMES[kind].counts.replace('minecraft.*', `${space}.${path}`)
}

export const CENTIMETERS = 100
export const scoreOf = (kind: GameKind, raw: number) => (GAMES[kind].way ? Math.floor(raw / CENTIMETERS) : raw)

export function amountOf({ kind }: Pick<Game, 'kind'>, value: number, what: string): Text {
  const { way, one, many } = GAMES[kind]
  if (way) return m`${value} Meter`
  if (one && many) return { n: value, one, many }
  return m`${value} × ${what}`
}

export const ranked = (ranks: Rank[]): Rank[] =>
  ranks.filter(({ value }) => value > 0).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name))

export function placeOf(ranks: Rank[], index: number): number {
  const { value } = ranks[index]!
  return ranks.findIndex((rank) => rank.value === value) + 1
}
