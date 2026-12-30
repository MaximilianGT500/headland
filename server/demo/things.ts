import { tag, type Value } from './region.ts'

export type More = Record<string, Value>
export type Thing = [slot: number, name: string, count: number, more?: More]

const { byte, int, list, map, text } = tag

export const spells = (levels: Record<string, number>): Value =>
  map(Object.fromEntries(Object.entries(levels).map(([id, level]) => [`minecraft:${id}`, int(level)])))
export const thing = ([slot, name, count, more]: Thing, placed = false): Value =>
  map({
    ...(placed ? { Slot: byte(slot) } : {}),
    id: text(`minecraft:${name}`),
    count: int(count),
    ...(more ? { components: map(Object.fromEntries(Object.entries(more).map(([id, value]) => [`minecraft:${id}`, value]))) } : {}),
  })
export const box = (things: Thing[]): Value =>
  list(things.map(([slot, name, count, more]) => map({ slot: int(slot), item: thing([0, name, count, more]) })))
