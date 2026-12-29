import { atLeast } from './software.ts'
import { m, type Text } from './speech.ts'
import { clean } from './stage.ts'

export interface Charm {
  id: string
  level: number
}

export interface Gift {
  item: string
  count: number
  name: string
  charms: Charm[]
}

export interface Kit {
  id: string
  name: string
  items: Gift[]
  open: boolean
  first: boolean
  wait: number
}

export const COMPONENTS_SINCE = '1.20.5'
const PLAIN_SINCE = '1.21.5'
export const ENDLESS_SINCE = '1.19.4'
export const MOST_GIVEN = 6400

const whole = (id: string) => (id.includes(':') ? id : `minecraft:${id}`)

export function itemOf(version: string, { item, name, charms }: Pick<Gift, 'item' | 'name' | 'charms'>): string {
  const id = whole(item)
  const title = clean(name)
  if (!title && charms.length === 0) return id
  const text = JSON.stringify({ text: title, italic: false })
  const quoted = `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`
  const book = id === 'minecraft:enchanted_book'
  if (atLeast(version, COMPONENTS_SINCE)) {
    const plain = atLeast(version, PLAIN_SINCE)
    const levels = `{${charms.map((charm) => `"${whole(charm.id)}":${charm.level}`).join()}}`
    return `${id}[${[
      ...(charms.length > 0 ? [`minecraft:${book ? 'stored_enchantments' : 'enchantments'}=${plain ? levels : `{levels:${levels}}`}`] : []),
      ...(title ? [`minecraft:custom_name=${plain ? text : quoted}`] : []),
    ].join()}]`
  }
  return `${id}{${[
    ...(charms.length > 0
      ? [
          `${book ? 'StoredEnchantments' : 'Enchantments'}:[${charms.map((charm) => `{id:"${whole(charm.id)}",lvl:${charm.level}s}`).join()}]`,
        ]
      : []),
    ...(title ? [`display:{Name:${quoted}}`] : []),
  ].join()}}`
}

export const giveCommand = (version: string, to: string, gift: Gift) => `give ${to} ${itemOf(version, gift)} ${gift.count}`

export type ScoreKind = 'time' | 'mined' | 'mobs' | 'way' | 'crafted' | 'deaths'
export const SCORES: Record<ScoreKind, { title: Text; short: Text }> = {
  time: { title: m`Spielzeit`, short: m`Stunden gespielt` },
  mined: { title: m`Abgebaute Blöcke`, short: m`Blöcke abgebaut` },
  mobs: { title: m`Kreaturen besiegt`, short: m`Kreaturen besiegt` },
  way: { title: m`Zurückgelegt`, short: m`Kilometer gereist` },
  crafted: { title: m`Hergestellt`, short: m`Dinge hergestellt` },
  deaths: { title: m`Tode`, short: m`Tode` },
}
export const SCORE_IDS = Object.keys(SCORES) as ScoreKind[]

export interface Scores {
  side: ScoreKind[]
  seconds: number
  tab: ScoreKind | 'health' | null
  under: 'health' | 'deaths' | null
}
export const NO_SCORES: Scores = { side: [], seconds: 30, tab: null, under: null }
export const showsScores = ({ side, tab, under }: Scores) => side.length > 0 || tab !== null || under !== null

export const TIMES = { sunrise: 0, day: 1000, noon: 6000, evening: 12_000, night: 13_000, midnight: 18_000 } as const
export type DayTime = keyof typeof TIMES
export const WEATHERS = ['clear', 'rain', 'thunder'] as const
export const LEVELS_OF = ['peaceful', 'easy', 'normal', 'hard'] as const
