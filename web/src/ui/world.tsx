import { useEffect, useRef } from 'react'
import { WORLD } from '../charts/tones.ts'
import { cx } from './cx.ts'

const BLOCK = 4
const MOST = 460_000

type Color = [red: number, green: number, blue: number]
const PAINT = Object.fromEntries(
  Object.entries(WORLD).map(([name, hex]) => [name, [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Color]),
) as Record<keyof typeof WORLD, Color>

function seedFrom(text: string): number {
  let hash = 2166136261
  for (const sign of text) hash = Math.imul(hash ^ sign.codePointAt(0)!, 16777619)
  return hash >>> 0
}

const chance = (seed: number, x: number, z: number) => {
  let hash = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ seed
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177)
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296
}

const smooth = (value: number) => value * value * (3 - 2 * value)

function noise(seed: number, x: number, z: number): number {
  const [left, top] = [Math.floor(x), Math.floor(z)]
  const [across, down] = [smooth(x - left), smooth(z - top)]
  const upper = chance(seed, left, top) * (1 - across) + chance(seed, left + 1, top) * across
  const lower = chance(seed, left, top + 1) * (1 - across) + chance(seed, left + 1, top + 1) * across
  return upper * (1 - down) + lower * down
}

const layers = (seed: number, x: number, z: number, size: number, count: number) => {
  let [sum, weight, share] = [0, 0, 1]
  for (let layer = 0; layer < count; layer++) {
    sum += noise(seed + layer * 101, (x / size) * 2 ** layer, (z / size) * 2 ** layer) * share
    weight += share
    share *= 0.5
  }
  return sum / weight
}

const SEA = 0.45

const coldAt = (seed: number, x: number, z: number) => {
  const [across, down] = [layers(seed + 300, x, z, 60, 3) * 110, layers(seed + 350, x, z, 60, 3) * 110]
  return layers(seed + 400, x + across, z + down, 230, 3)
}

function blockAt(seed: number, height: number, cold: number, x: number, z: number): Color {
  if (height < SEA - 0.09) return PAINT.deep
  if (height < SEA - 0.03) return PAINT.water
  if (height < SEA) return PAINT.shallow
  if (height < SEA + 0.018) return PAINT.sand
  if (height > 0.7) return height > 0.745 || cold > 0.55 ? PAINT.snow : height > 0.72 ? PAINT.stone : PAINT.gravel
  if (cold > 0.62) return PAINT.snow
  const spot = chance(seed + 7, x, z)
  if (spot < 0.004) return PAINT.flower
  if (spot < 0.009) return PAINT.bloom
  return cold > 0.54 ? PAINT.taiga : height < SEA + 0.07 ? PAINT.meadow : PAINT.grass
}

function draw(canvas: HTMLCanvasElement, seedText: string, width: number, height: number) {
  const pen = canvas.getContext('2d')
  if (!pen) return
  const seed = seedFrom(seedText)
  canvas.width = width
  canvas.height = height
  const heights = new Float32Array(width * (height + 1))
  for (let z = 0; z <= height; z++)
    for (let x = 0; x < width; x++) heights[z * width + x] = (layers(seed, x + 512, z + 511, 150, 5) - 0.5) * 1.35 + 0.53
  const image = pen.createImageData(width, height)
  const wooded = new Uint8Array(width * height)
  for (let cellZ = 0; cellZ * 5 < height; cellZ++)
    for (let cellX = 0; cellX * 5 < width; cellX++) {
      const [x, z] = [
        cellX * 5 + Math.floor(chance(seed + 3, cellX, cellZ) * 4),
        cellZ * 5 + Math.floor(chance(seed + 4, cellX, cellZ) * 4),
      ]
      if (x >= width || z >= height) continue
      const level = heights[(z + 1) * width + x]!
      if (level < SEA + 0.035 || level > 0.69 || layers(seed + 900, x, z, 70, 2) + chance(seed + 5, cellX, cellZ) * 0.35 < 0.72) continue
      for (let dz = -1; dz <= 2; dz++)
        for (let dx = -1; dx <= 2; dx++) {
          if ((dz === -1 || dz === 2) && (dx === -1 || dx === 2)) continue
          if (x + dx >= 0 && x + dx < width && z + dz >= 0 && z + dz < height)
            wooded[(z + dz) * width + x + dx] = dz === -1 || dx === -1 ? 2 : 1
        }
    }
  for (let z = 0; z < height; z++)
    for (let x = 0; x < width; x++) {
      const level = heights[(z + 1) * width + x]!
      const step = Math.floor(level * 95) - Math.floor(heights[z * width + x]! * 95)
      const cold = coldAt(seed, x, z)
      const tree = wooded[z * width + x]!
      const color = tree ? (cold > 0.62 ? PAINT.taiga : PAINT.leaves) : blockAt(seed, level, cold, x, z)
      const light = tree === 2 ? 1.25 : level < SEA && !tree ? 1 : step > 0 ? 1.12 : step < 0 ? 0.82 : 1
      const at = (z * width + x) * 4
      for (let channel = 0; channel < 3; channel++) image.data[at + channel] = Math.min(255, color[channel]! * light)
      image.data[at + 3] = 255
    }
  pen.putImageData(image, 0, 0)
}

export function World({ seed, className }: { seed: string; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const target = canvas.current!
    let last = ''
    const paint = () => {
      const { clientWidth, clientHeight } = target
      if (clientWidth === 0 || clientHeight === 0) return
      const block = Math.max(BLOCK, Math.ceil(Math.sqrt((clientWidth * clientHeight) / MOST)))
      const [width, height] = [Math.ceil(clientWidth / block), Math.ceil(clientHeight / block)]
      const now = `${width} ${height}`
      if (now === last) return
      last = now
      draw(target, seed, width, height)
    }
    paint()
    let timer = 0
    const watch = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = window.setTimeout(paint, 120)
    })
    watch.observe(target)
    return () => {
      clearTimeout(timer)
      watch.disconnect()
    }
  }, [seed])
  return <canvas ref={canvas} aria-hidden="true" className={cx('block size-full', className)} style={{ imageRendering: 'pixelated' }} />
}
