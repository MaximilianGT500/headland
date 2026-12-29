export const REGION = 512
export const NOTHING = -32768
export const LOWEST = 2048
export const CELLS = REGION / 4
const CHUNKS = 1024
const IDAT = 0x49444154

export interface Ground {
  heights: Int16Array
  shine: Uint8Array
}

export interface Layers {
  lived: Uint32Array
  biomes: Uint8Array
  names: string[]
}

const inflate = async (parts: Uint8Array[], kind: 'deflate' | 'gzip') =>
  new Uint8Array(
    await new Response(new Blob(parts as Uint8Array<ArrayBuffer>[]).stream().pipeThrough(new DecompressionStream(kind))).arrayBuffer(),
  )

export async function readPixels(picture: Uint8Array): Promise<Uint8ClampedArray<ArrayBuffer>> {
  const view = new DataView(picture.buffer, picture.byteOffset, picture.byteLength)
  const parts: Uint8Array[] = []
  for (let at = 8; at + 12 <= picture.length;) {
    const length = view.getUint32(at)
    if (view.getUint32(at + 4) === IDAT) parts.push(picture.subarray(at + 8, at + 8 + length))
    at += 12 + length
  }
  const rows = await inflate(parts, 'deflate')
  const pixels = new Uint8ClampedArray(REGION * REGION * 4)
  for (let row = 0, to = 0; row < REGION; row++) {
    const from = row * (REGION * 4 + 1)
    if (rows[from] !== 1) throw new Error('PNG')
    for (let part = 0; part < 4; part++, to++) pixels[to] = rows[from + 1 + part]!
    for (let part = 4; part < REGION * 4; part++, to++) pixels[to] = (pixels[to - 4]! + rows[from + 1 + part]!) & 255
  }
  return pixels
}

export async function readGround(picture: Uint8Array): Promise<Ground> {
  const pixels = await readPixels(picture)
  const heights = new Int16Array(REGION * REGION).fill(NOTHING)
  const shine = new Uint8Array(REGION * REGION * 2)
  for (let index = 0, from = 0; index < heights.length; index++, from += 4) {
    if (pixels[from + 3] === 0) continue
    heights[index] = ((pixels[from]! << 8) | pixels[from + 1]!) - LOWEST
    shine[index * 2] = (pixels[from + 2]! & 15) * 17
    shine[index * 2 + 1] = pixels[from + 2]! & 16 ? 255 : 0
  }
  return { heights, shine }
}

const NOTICEABLE = 14

export function changesIn(before: Uint8ClampedArray, now: Uint8ClampedArray): { mask: Uint8Array; count: number } {
  const mask = new Uint8Array(REGION * REGION)
  let count = 0
  for (let index = 0, from = 0; index < mask.length; index++, from += 4) {
    if (before[from + 3] !== now[from + 3]) mask[index] = 2
    else if (
      now[from + 3] !== 0 &&
      Math.max(
        Math.abs(before[from]! - now[from]!),
        Math.abs(before[from + 1]! - now[from + 1]!),
        Math.abs(before[from + 2]! - now[from + 2]!),
      ) >= NOTICEABLE
    ) {
      mask[index] = 1
      count++
    }
  }
  return { mask, count }
}

export async function readLayers(file: Uint8Array): Promise<Layers> {
  const raw = await inflate([file], 'gzip')
  const view = new DataView(raw.buffer)
  const ends = CHUNKS * 4 + CELLS * CELLS
  return {
    lived: Uint32Array.from({ length: CHUNKS }, (_, index) => view.getUint32(index * 4, true)),
    biomes: raw.slice(CHUNKS * 4, ends),
    names: JSON.parse(new TextDecoder().decode(raw.subarray(ends))) as string[],
  }
}

const MASK = (1n << 48n) - 1n
const FACTOR = 0x5deece66dn

export function slimeChunk(seed: bigint, salt: bigint, x: number, z: number): boolean {
  const mixed =
    BigInt.asIntN(
      64,
      seed +
        BigInt(Math.imul(Math.imul(x, x), 4987142)) +
        BigInt(Math.imul(x, 5947611)) +
        BigInt(Math.imul(z, z)) * 4392871n +
        BigInt(Math.imul(z, 389711)),
    ) ^ salt
  let state = (mixed ^ FACTOR) & MASK
  for (;;) {
    state = (state * FACTOR + 11n) & MASK
    const bits = Number(state >> 17n)
    const found = bits % 10
    if (bits - found + 9 < 2 ** 31) return found === 0
  }
}
