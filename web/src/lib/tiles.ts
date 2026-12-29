import type { MapInfo, PastMoment } from '@shared/types.ts'
import { bytesOf, pictureOf } from './api.ts'

export type Stamp = number | string
export type RegionMark = [x: number, z: number, stamp: Stamp]
type Kind = '' | 'klein' | 'hoch' | 'schicht'

export interface TileSet {
  key: string
  regions: RegionMark[]
  addressOf: (mark: RegionMark, small?: boolean) => string
  groundOf: (mark: RegionMark) => Promise<Uint8Array>
  pixelsOf: (mark: RegionMark) => Promise<Uint8Array>
  layersOf: (mark: RegionMark) => Promise<Uint8Array>
}

function setOf(key: string, regions: RegionMark[], pathOf: (mark: RegionMark, kind: Kind) => string): TileSet {
  return {
    key,
    regions,
    addressOf: (mark, small = false) => pictureOf(pathOf(mark, small ? 'klein' : '')),
    groundOf: (mark) => bytesOf(pathOf(mark, 'hoch')),
    pixelsOf: (mark) => bytesOf(pathOf(mark, '')),
    layersOf: (mark) => bytesOf(pathOf(mark, 'schicht')),
  }
}

const areaOf = (base: string, world: string, dimension: string) =>
  `${base}/map/${encodeURIComponent(world)}/${encodeURIComponent(dimension)}`
const more = (kind: Kind) => (kind === '' ? '' : `&${kind}=1`)

export function presentTiles(base: string, info: MapInfo, dimension: string): TileSet {
  const area = areaOf(base, info.world, dimension)
  const { regions } = info.dimensions.find(({ id }) => id === dimension)!
  return setOf('', regions, ([x, z, stamp], kind) => `${area}/${x}.${z}?at=${stamp}&v=${info.drawing}${more(kind)}`)
}

export function pastTiles(base: string, info: MapInfo, dimension: string, moments: PastMoment[], at: number): TileSet {
  const area = areaOf(base, info.world, dimension)
  const first = new Map<string, string>()
  for (const { id, regions } of moments)
    for (const [x, z, key] of regions) if (!first.has(`${x} ${z} ${key}`)) first.set(`${x} ${z} ${key}`, id)
  return setOf(moments[at]!.id, moments[at]!.regions, ([x, z, key], kind) => {
    const backup = first.get(`${x} ${z} ${key}`)!
    return `${area}/${x}.${z}?stand=${backup}&k=${key}&v=${info.drawing}${more(kind)}`
  })
}

export const loadPicture = (address: string) =>
  new Promise<HTMLImageElement>((done, fail) => {
    const picture = new Image()
    picture.decoding = 'async'
    picture.onload = () => (picture.naturalWidth > 0 ? done(picture) : fail(new Error(address)))
    picture.onerror = () => fail(new Error(address))
    picture.src = address
  })
