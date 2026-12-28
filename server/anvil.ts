import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { crc32, deflateSync, gunzipSync, inflateSync } from 'node:zlib'
import { blend, colorOf } from './colors.ts'
import { unpackLz4 } from './lz4.ts'
import { Reader } from './nbt.ts'

const SECTOR = 4096
const SIDE = 512
const PADDED_SINCE = 2529

interface Slot {
  index: number
  start: number
  sectors: number
}

interface Section {
  y: number
  names: string[]
  bits: number
  data: number
  length: number
}

interface ChunkView {
  reader: Reader
  version: number
  bottom: number
  inhabited: number
  status: string
  heights: { at: number; length: number } | null
  sections: Section[]
}

export interface Trimmed {
  chunks: number
  dropped: number
  before: number
  after: number
}

export function slotsOf(file: Buffer): Slot[] {
  const slots: Slot[] = []
  if (file.length < SECTOR * 2) return slots
  for (let index = 0; index < 1024; index++) {
    const place = file.readUInt32BE(index * 4)
    const start = (place >>> 8) * SECTOR
    const sectors = place & 255
    if (start >= SECTOR * 2 && sectors > 0 && start + 5 <= file.length) slots.push({ index, start, sectors })
  }
  return slots
}

export type Outside = (index: number) => Buffer | null

export function openChunk(file: Buffer, { index, start }: Slot, outside: Outside = () => null): Buffer | null {
  const length = file.readUInt32BE(start) - 1
  const large = (file[start + 4]! & 0x80) !== 0
  const kind = file[start + 4]! & 0x7f
  if (!large && (length <= 0 || start + 5 + length > file.length)) return null
  const packed = large ? outside(index) : file.subarray(start + 5, start + 5 + length)
  if (!packed) return null
  try {
    return kind === 2 ? inflateSync(packed) : kind === 1 ? gunzipSync(packed) : kind === 3 ? packed : kind === 4 ? unpackLz4(packed) : null
  } catch {
    return null
  }
}

function readSection(reader: Reader): Section {
  const section: Section = { y: 0, names: [], bits: 0, data: 0, length: 0 }
  const nameIn = (type: number): string => {
    if (type === 8) return reader.words()
    let name = 'minecraft:air'
    if (type !== 10) {
      reader.skip(type)
      return name
    }
    for (let inner = reader.type(); inner !== 0; inner = reader.type()) {
      const key = reader.text()
      if (inner === 8 && (key === 'id' || key === '' || key === 'Name')) name = reader.words()
      else reader.skip(inner)
    }
    return name
  }
  const palette = () => {
    const inner = reader.type()
    const size = reader.int()
    for (let entry = 0; entry < size; entry++) section.names.push(nameIn(inner))
  }
  const states = () => {
    section.length = reader.int()
    section.data = reader.at
    reader.at += section.length * 8
  }
  for (let type = reader.type(); type !== 0; type = reader.type()) {
    const key = reader.text()
    if (key === 'Y') section.y = type === 1 ? reader.data.readInt8(reader.at++) : reader.int()
    else if (key === 'block_states' && type === 10) {
      for (let inner = reader.type(); inner !== 0; inner = reader.type()) {
        const part = reader.text()
        if (part === 'palette' && inner === 9) palette()
        else if (part === 'data' && inner === 12) states()
        else reader.skip(inner)
      }
    } else if (key === 'Palette' && type === 9) palette()
    else if (key === 'BlockStates' && type === 12) states()
    else reader.skip(type)
  }
  section.bits = Math.max(4, 32 - Math.clz32(Math.max(1, section.names.length - 1)))
  return section
}

export function viewChunk(data: Buffer, whole: boolean): ChunkView {
  const reader = new Reader(data)
  const view: ChunkView = { reader, version: 0, bottom: 0, inhabited: 0, status: '', heights: null, sections: [] }
  let floor: number | null = null
  const body = () => {
    for (let type = reader.type(); type !== 0; type = reader.type()) {
      const key = reader.text()
      if (key === 'DataVersion' && type === 3) view.version = reader.int()
      else if (key === 'yPos' && type === 3) floor = reader.int() * 16
      else if (key === 'InhabitedTime' && type === 4) view.inhabited = Number(reader.long())
      else if ((key === 'status' || key === 'Status') && type === 8) view.status = reader.words()
      else if (key === 'Level' && type === 10) body()
      else if (whole && key === 'Heightmaps' && type === 10) {
        for (let inner = reader.type(); inner !== 0; inner = reader.type()) {
          const name = reader.text()
          if (inner === 12 && (name === 'WORLD_SURFACE' || (name === 'MOTION_BLOCKING' && !view.heights))) {
            const length = reader.int()
            view.heights = { at: reader.at, length }
            reader.at += length * 8
          } else reader.skip(inner)
        }
      } else if (whole && (key === 'sections' || key === 'Sections') && type === 9) {
        const inner = reader.type()
        const size = reader.int()
        for (let index = 0; index < size; index++) if (inner === 10) view.sections.push(readSection(reader))
      } else reader.skip(type)
    }
  }
  reader.type()
  reader.words()
  body()
  view.bottom = floor ?? 0
  return view
}

function bitsAt(data: Buffer, start: number, index: number, bits: number, padded: boolean): number {
  const mask = (1 << bits) - 1
  if (padded) {
    const per = Math.floor(64 / bits)
    const at = start + Math.floor(index / per) * 8
    const shift = (index % per) * bits
    if (shift >= 32) return (data.readUInt32BE(at) >>> (shift - 32)) & mask
    const low = data.readUInt32BE(at + 4) >>> shift
    return (shift + bits <= 32 ? low : low | (data.readUInt32BE(at) << (32 - shift))) & mask
  }
  const bit = index * bits
  let value = 0
  for (let part = 0; part < bits; part++) {
    const place = bit + part
    const at = start + Math.floor(place / 64) * 8
    const inner = place % 64
    const word = inner >= 32 ? data.readUInt32BE(at) : data.readUInt32BE(at + 4)
    value |= ((word >>> (inner % 32)) & 1) << part
  }
  return value
}

const shade = (color: number, factor: number) =>
  (Math.min(255, ((color >> 16) & 255) * factor) << 16) |
  (Math.min(255, ((color >> 8) & 255) * factor) << 8) |
  Math.min(255, (color & 255) * factor)

export const outsideOf = (region: string): Outside => {
  const [, x, z] = /r\.(-?\d+)\.(-?\d+)\.mca$/.exec(region) ?? []
  return (index) => {
    const path = join(dirname(region), `c.${Number(x) * 32 + (index % 32)}.${Number(z) * 32 + Math.floor(index / 32)}.mcc`)
    return existsSync(path) ? readFileSync(path) : null
  }
}

export function paintRegion(file: Buffer, roofed: boolean, outside?: Outside): { pixels: Buffer; chunks: number; tops: Int16Array } {
  const pixels = Buffer.alloc(SIDE * SIDE * 4)
  const tops = new Int16Array(SIDE * SIDE).fill(-32768)
  let chunks = 0
  for (const slot of slotsOf(file)) {
    const data = openChunk(file, slot, outside)
    if (!data) continue
    let view: ChunkView
    try {
      view = viewChunk(data, true)
    } catch {
      continue
    }
    if (view.sections.length === 0 || (view.status && !/full|postprocessed|spawn|heightmaps/.test(view.status))) continue
    chunks++
    const padded = view.version >= PADDED_SINCE
    const byY = new Map<number, Section>()
    const colors = new Map<Section, Int32Array>()
    let highest = -100
    for (const section of view.sections) {
      if (section.names.length === 0) continue
      byY.set(section.y, section)
      colors.set(section, Int32Array.from(section.names, colorOf))
      if (section.names.length > 1 || colors.get(section)![0] !== -1) highest = Math.max(highest, section.y)
    }
    const waters = new Map(
      [...byY.values()].map((section) => [section, section.names.map((name) => /(?:water|kelp|seagrass|bubble_column)$/.test(name))]),
    )
    const heightBits = view.heights ? Math.floor(padded ? 64 / Math.ceil(256 / view.heights.length) : view.heights.length / 4) : 9
    const place = (section: Section, column: number, y: number) =>
      section.length === 0 ? 0 : bitsAt(data, section.data, ((y & 15) << 8) | column, section.bits, padded)
    const baseX = (slot.index % 32) * 16
    const baseZ = Math.floor(slot.index / 32) * 16

    for (let column = 0; column < 256; column++) {
      let y = highest * 16 + 15
      if (!roofed && view.heights) y = Math.min(y, bitsAt(data, view.heights.at, column, heightBits, padded) - 1 + view.bottom)
      let open = !roofed
      if (roofed) y = Math.min(y, 126)
      let color = -1
      let water = 0
      let top = y
      for (; y >= view.bottom; y--) {
        const section = byY.get(y >> 4)
        if (!section) {
          open = true
          y = (y >> 4) * 16
          continue
        }
        const index = place(section, column, y)
        const found = colors.get(section)![index] ?? -1
        if (found === -1) {
          open = true
          if (section.length === 0) y = (y >> 4) * 16
          continue
        }
        if (!open) continue
        if (waters.get(section)![index]) {
          if (water === 0) top = y
          if (++water < 24) continue
        } else if (water === 0) top = y
        color = found
        break
      }
      if (color === -1 && water === 0) continue
      const x = baseX + (column & 15)
      const z = baseZ + (column >> 4)
      const at = z * SIDE + x
      tops[at] = top
      let final = color === -1 ? 0x3f60c8 : color
      if (water > 0) final = blend(final, 0x3558c0, Math.min(0.94, 0.5 + water * 0.045))
      else {
        const north = z > 0 ? tops[at - SIDE]! : -32768
        const step = north === -32768 ? 0 : top - north
        final = shade(final, step > 0 ? 1.13 : step < 0 ? 0.84 : 1)
      }
      pixels[at * 4] = (final >> 16) & 255
      pixels[at * 4 + 1] = (final >> 8) & 255
      pixels[at * 4 + 2] = final & 255
      pixels[at * 4 + 3] = 255
    }
  }
  return { pixels, chunks, tops }
}

const LOWEST = 2048

export function heightsOf(pixels: Buffer, tops: Int16Array): Buffer {
  const result = Buffer.alloc(pixels.length)
  for (let index = 0; index < tops.length; index++) {
    if (pixels[index * 4 + 3] === 0) continue
    const value = tops[index]! + LOWEST
    result[index * 4] = value >> 8
    result[index * 4 + 1] = value & 255
    result[index * 4 + 3] = 255
  }
  return result
}

export function heightIn(picture: Buffer, x: number, z: number): number | null {
  const parts: Buffer[] = []
  for (let at = 8; at < picture.length;) {
    const length = picture.readUInt32BE(at)
    if (picture.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(picture.subarray(at + 8, at + 8 + length))
    at += 12 + length
  }
  const rows = inflateSync(Buffer.concat(parts))
  const start = z * (SIDE * 4 + 1) + 1
  const sum = [0, 0, 0, 0]
  for (let column = 0; column <= x; column++)
    for (let channel = 0; channel < 4; channel++) sum[channel] = (sum[channel]! + rows[start + column * 4 + channel]!) & 255
  return sum[3] === 0 ? null : ((sum[0]! << 8) | sum[1]!) - LOWEST
}

export function shrink(pixels: Buffer, side: number, by: number): Buffer {
  const small = side / by
  const result = Buffer.alloc(small * small * 4)
  for (let z = 0; z < small; z++)
    for (let x = 0; x < small; x++) {
      let red = 0
      let green = 0
      let blue = 0
      let count = 0
      for (let dz = 0; dz < by; dz++)
        for (let dx = 0; dx < by; dx++) {
          const at = ((z * by + dz) * side + x * by + dx) * 4
          if (pixels[at + 3] === 0) continue
          red += pixels[at]!
          green += pixels[at + 1]!
          blue += pixels[at + 2]!
          count++
        }
      if (count === 0) continue
      const at = (z * small + x) * 4
      result[at] = red / count
      result[at + 1] = green / count
      result[at + 2] = blue / count
      result[at + 3] = count * 2 >= by * by ? 255 : 128
    }
  return result
}

export function encodePng(pixels: Buffer, side: number): Buffer {
  const rows = Buffer.alloc((side * 4 + 1) * side)
  for (let row = 0; row < side; row++) {
    const target = row * (side * 4 + 1)
    rows[target] = 1
    const source = row * side * 4
    for (let at = 0; at < side * 4; at++) rows[target + 1 + at] = (pixels[source + at]! - (at >= 4 ? pixels[source + at - 4]! : 0)) & 255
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
  head.writeUInt32BE(side, 0)
  head.writeUInt32BE(side, 4)
  head.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    part('IHDR', head),
    part('IDAT', deflateSync(rows, { level: 4 })),
    part('IEND', Buffer.alloc(0)),
  ])
}

const rebuild = (file: Buffer, keep: Slot[]) => compose(keep.map((slot) => ({ file, slot })))

function compose(chunks: { file: Buffer; slot: Slot }[]): Buffer {
  const parts: Buffer[] = [Buffer.alloc(SECTOR * 2)]
  const head = parts[0]!
  let sector = 2
  for (const { file, slot } of chunks) {
    const length = file.readUInt32BE(slot.start) + 4
    const sectors = Math.ceil(length / SECTOR)
    const body = Buffer.alloc(sectors * SECTOR)
    file.copy(body, 0, slot.start, Math.min(file.length, slot.start + length))
    parts.push(body)
    head.writeUInt32BE(((sector << 8) | sectors) >>> 0, slot.index * 4)
    file.copy(head, SECTOR + slot.index * 4, SECTOR + slot.index * 4, SECTOR + slot.index * 4 + 4)
    sector += sectors
  }
  return Buffer.concat(parts)
}

export function spliceRegion(path: string, given: Uint8Array | null, indexes: number[]): number {
  const own = existsSync(path) ? readFileSync(path) : Buffer.alloc(0)
  const old = given ? Buffer.from(given) : Buffer.alloc(0)
  const wanted = new Set(indexes)
  const back = slotsOf(old).filter(({ index }) => wanted.has(index))
  const chunks = [
    ...slotsOf(own).flatMap((slot) => (wanted.has(slot.index) ? [] : [{ file: own, slot }])),
    ...back.map((slot) => ({ file: old, slot })),
  ].sort((a, b) => a.slot.index - b.slot.index)
  if (chunks.length === 0) rmSync(path, { force: true })
  else {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(`${path}.neu`, compose(chunks))
    renameSync(`${path}.neu`, path)
  }
  return back.length
}

export function trimRegion(path: string, ticks: number, really: boolean): Trimmed {
  const file = readFileSync(path)
  const slots = slotsOf(file)
  const keep = slots.filter((slot) => {
    if ((file[slot.start + 4]! & 0x80) !== 0) return true
    const data = openChunk(file, slot)
    if (!data) return true
    try {
      return viewChunk(data, false).inhabited >= ticks
    } catch {
      return true
    }
  })
  const result: Trimmed = { chunks: slots.length, dropped: slots.length - keep.length, before: file.length, after: file.length }
  if (result.dropped === 0) return result
  const kept = new Set(keep.map(({ index }) => index))
  const name = path.slice(path.lastIndexOf('/') + 1)
  const neighbours = ['entities', 'poi'].map((folder) => join(dirname(dirname(path)), folder, name)).filter(existsSync)
  const write = (target: string, body: Buffer | null) => {
    if (!body) return rmSync(target)
    writeFileSync(`${target}.neu`, body)
    renameSync(`${target}.neu`, target)
  }
  const smaller = keep.length > 0 ? rebuild(file, keep) : null
  result.after = smaller?.length ?? 0
  if (really) write(path, smaller)
  for (const neighbour of neighbours) {
    const other = readFileSync(neighbour)
    const rest = slotsOf(other).filter(({ index }) => kept.has(index))
    const body = rest.length > 0 ? rebuild(other, rest) : null
    result.before += other.length
    result.after += body?.length ?? 0
    if (really) write(neighbour, body)
  }
  return result
}
