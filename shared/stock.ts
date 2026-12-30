import type { Item } from './items.ts'

export type HolderKind = 'player' | 'ender' | 'block' | 'entity'

export interface Holder {
  kind: HolderKind
  id: string
  name: string | null
  dimension: string | null
  x: number
  y: number
  z: number
}
export interface StockPlace extends Holder {
  count: number
  items: Item[]
}
export interface StockLine {
  id: string
  count: number
  holders: number
  best: Holder
  most: number
}
export interface StockState {
  at: number | null
  world: string
  holders: number
  items: number
  lines: StockLine[]
}
export interface StockFind {
  count: number
  holders: number
  places: StockPlace[]
}
