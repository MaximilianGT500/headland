import { crc32, deflateSync, inflateSync } from 'node:zlib'

export interface Picture {
  width: number
  height: number
  pixels: Uint8Array
}

const MARK = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
const MOST = 16_384
const MOST_PIXELS = 4096 * 4096
const DEPTHS = new Set([1, 2, 4, 8, 16])

export function encodePng(pixels: Uint8Array, width: number, height = width, level = 4): Buffer {
  const stride = width * 4
  const rows = Buffer.alloc((stride + 1) * height)
  for (let row = 0; row < height; row++) {
    const target = row * (stride + 1)
    rows[target] = 1
    const source = row * stride
    for (let at = 0; at < stride; at++) rows[target + 1 + at] = (pixels[source + at]! - (at >= 4 ? pixels[source + at - 4]! : 0)) & 255
  }
  const part = (type: string, body: Buffer) => {
    const chunk = Buffer.alloc(12 + body.length)
    chunk.writeUInt32BE(body.length, 0)
    chunk.write(type, 4, 'latin1')
    body.copy(chunk, 8)
    chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + body.length)), 8 + body.length)
    return chunk
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([MARK, part('IHDR', head), part('IDAT', deflateSync(rows, { level })), part('IEND', Buffer.alloc(0))])
}

const nearest = (left: number, up: number, corner: number) => {
  const guess = left + up - corner
  const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)]
  return a <= b && a <= c ? left : b <= c ? up : corner
}

function unfilter(raw: Buffer, height: number, stride: number, step: number): Uint8Array {
  const rows = new Uint8Array(height * stride)
  for (let row = 0; row < height; row++) {
    const kind = raw[row * (stride + 1)]!
    const source = row * (stride + 1) + 1
    const target = row * stride
    for (let at = 0; at < stride; at++) {
      const left = at >= step ? rows[target + at - step]! : 0
      const up = row > 0 ? rows[target + at - stride]! : 0
      const corner = row > 0 && at >= step ? rows[target + at - stride - step]! : 0
      const more =
        kind === 0 ? 0 : kind === 1 ? left : kind === 2 ? up : kind === 3 ? (left + up) >> 1 : kind === 4 ? nearest(left, up, corner) : NaN
      if (Number.isNaN(more)) throw new Error('PNG: unbekannter Filter')
      rows[target + at] = raw[source + at]! + more
    }
  }
  return rows
}

export function decodePng(file: Buffer): Picture {
  if (!file.subarray(0, 8).equals(MARK)) throw new Error('PNG: falscher Anfang')
  const width = file.readUInt32BE(16)
  const height = file.readUInt32BE(20)
  const [depth, color, , , interlaced] = file.subarray(24, 29)
  const channels = CHANNELS[color!]
  if (
    !channels ||
    !DEPTHS.has(depth!) ||
    interlaced ||
    width < 1 ||
    height < 1 ||
    width > MOST ||
    height > MOST ||
    width * height > MOST_PIXELS
  )
    throw new Error('PNG: nicht lesbar')
  const parts: Buffer[] = []
  let palette: Uint8Array = new Uint8Array(0)
  let clear: Uint8Array = new Uint8Array(0)
  for (let at = 8; at + 12 <= file.length;) {
    const size = file.readUInt32BE(at)
    const type = file.toString('latin1', at + 4, at + 8)
    const body = file.subarray(at + 8, at + 8 + size)
    if (type === 'IDAT') parts.push(body)
    else if (type === 'PLTE') palette = body
    else if (type === 'tRNS') clear = body
    else if (type === 'IEND') break
    at += 12 + size
  }
  const stride = Math.ceil((width * channels * depth!) / 8)
  const raw = inflateSync(Buffer.concat(parts), { maxOutputLength: (stride + 1) * height + 64 })
  if (raw.length < (stride + 1) * height) throw new Error('PNG: zu kurz')
  const rows = unfilter(raw, height, stride, Math.max(1, (channels * depth!) >> 3))
  const pixels = new Uint8Array(width * height * 4)
  const top = (1 << Math.min(depth!, 8)) - 1
  const sample = (row: number, index: number) => {
    if (depth === 8) return rows[row * stride + index]!
    if (depth === 16) return rows[row * stride + index * 2]!
    const bit = index * depth!
    return (rows[row * stride + (bit >> 3)]! >> (8 - depth! - (bit & 7))) & top
  }
  const hidden = clear.length >= 2 && (color === 0 || color === 2) ? [0, 2, 4].map((at) => clear[at + 1] ?? 0) : null
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const at = (row * width + column) * 4
      const first = column * channels
      const one = sample(row, first)
      if (color === 3) {
        pixels.set([palette[one * 3] ?? 0, palette[one * 3 + 1] ?? 0, palette[one * 3 + 2] ?? 0, clear[one] ?? 255], at)
        continue
      }
      if (channels < 3) {
        const gray = Math.round((one * 255) / top)
        pixels.set([gray, gray, gray, channels === 2 ? sample(row, first + 1) : hidden && one === hidden[0] ? 0 : 255], at)
        continue
      }
      const [green, blue] = [sample(row, first + 1), sample(row, first + 2)]
      const gone = hidden && one === hidden[0] && green === hidden[1] && blue === hidden[2]
      pixels.set([one, green, blue, channels === 4 ? sample(row, first + 3) : gone ? 0 : 255], at)
    }
  return { width, height, pixels }
}
