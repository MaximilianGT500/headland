import { CELLS, changesIn, readLayers, readPixels, REGION, slimeChunk, type Layers } from '@shared/tiles.ts'
import { biomeTone, CHANGED, heatOf, SLIME } from '../charts/tones.ts'
import type { RegionMark, TileSet } from './tiles.ts'

const CHUNKS = 32
const LONG = 20 * 3600

export interface Sheets {
  layers: Layers | null
  lived: HTMLCanvasElement | null
  biomes: HTMLCanvasElement | null
}

const sheetOf = (side: number, paint: (data: Uint8ClampedArray) => void): HTMLCanvasElement => {
  const sheet = Object.assign(document.createElement('canvas'), { width: side, height: side })
  const pen = sheet.getContext('2d')!
  const image = pen.createImageData(side, side)
  paint(image.data)
  pen.putImageData(image, 0, 0)
  return sheet
}
const parts = (tone: string) => [1, 3, 5].map((at) => parseInt(tone.slice(at, at + 2), 16)) as [number, number, number]

export const warmth = (seconds: number) => Math.min(1, Math.log1p(seconds / 60) / Math.log1p(LONG / 60))

function livedSheet({ lived }: Layers): HTMLCanvasElement {
  return sheetOf(CHUNKS, (data) =>
    lived.forEach((seconds, index) => {
      if (seconds === 0) return
      const share = warmth(seconds)
      data.set([...parts(heatOf(share)), Math.round(70 + share * 140)], index * 4)
    }),
  )
}

function biomeSheet({ biomes, names }: Layers): HTMLCanvasElement {
  const tones = names.map((name) => (name ? parts(biomeTone(name)) : null))
  return sheetOf(CELLS, (data) =>
    biomes.forEach((entry, index) => {
      const tone = tones[entry]
      if (tone) data.set([...tone, 165], index * 4)
    }),
  )
}

export function slimeSheet(x: number, z: number, { seed, salt }: { seed: string; salt: string }): HTMLCanvasElement {
  const [whole, extra] = [BigInt(seed), BigInt(salt)]
  const tone = parts(SLIME)
  return sheetOf(CHUNKS, (data) => {
    for (let index = 0; index < CHUNKS * CHUNKS; index++)
      if (slimeChunk(whole, extra, x * CHUNKS + (index % CHUNKS), z * CHUNKS + Math.floor(index / CHUNKS)))
        data.set([...tone, 120], index * 4)
  })
}

export async function loadLayers(tiles: TileSet, mark: RegionMark): Promise<Sheets> {
  const layers = await tiles.layersOf(mark).then(readLayers)
  return { layers, lived: livedSheet(layers), biomes: biomeSheet(layers) }
}

export async function loadChanges(before: TileSet, old: RegionMark | undefined, now: TileSet, fresh: RegionMark | undefined) {
  const none = new Uint8ClampedArray(REGION * REGION * 4)
  const [then, today] = await Promise.all([
    old ? before.pixelsOf(old).then(readPixels) : none,
    fresh ? now.pixelsOf(fresh).then(readPixels) : none,
  ])
  const { mask, count } = changesIn(then, today)
  const [tone, added] = [parts(CHANGED), parts(SLIME)]
  return {
    count,
    sheet: sheetOf(REGION, (data) =>
      mask.forEach((kind, index) => {
        if (kind === 1) data.set([...tone, 215], index * 4)
        else if (kind === 2) data.set([...added, 50], index * 4)
      }),
    ),
  }
}
