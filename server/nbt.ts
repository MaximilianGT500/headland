import { gunzipSync, inflateSync } from 'node:zlib'
import { m } from '../shared/speech.ts'
import { Spoken } from './errors.ts'

export type Tag = number | bigint | string | Tag[] | Compound | Int8Array | Int32Array | BigInt64Array
export interface Compound {
  [name: string]: Tag
}

const BROKEN = m`Das ist keine lesbare Datei von Minecraft`
const END = 0
const BYTE = 1
const SHORT = 2
const INT = 3
const LONG = 4
const FLOAT = 5
const DOUBLE = 6
const BYTES = 7
const TEXT = 8
const LIST = 9
const COMPOUND = 10
const INTS = 11
const LONGS = 12

const FIXED = [0, 1, 2, 4, 8, 4, 8]
const MOST_BYTES = 64 * 1024 * 1024
const MOST_TAGS = 4_000_000
const DEEPEST = 512

export class Reader {
  readonly data: Buffer
  at = 0
  depth = 0
  tags = 0

  constructor(data: Buffer) {
    this.data = data
  }

  type(): number {
    return this.data[this.at++]!
  }
  int(): number {
    const value = this.data.readInt32BE(this.at)
    this.at += 4
    return value
  }
  long(): bigint {
    const value = this.data.readBigInt64BE(this.at)
    this.at += 8
    return value
  }
  span(width: number): number {
    const count = this.int()
    if (count < 0 || this.at + count * width > this.data.length) throw new Spoken(BROKEN)
    return count
  }
  leap(width: number): void {
    const count = this.span(width)
    this.at += count * width
  }
  entries(type: number, most = Infinity): number {
    const count = Math.max(0, this.int())
    if (count > most || (count > 0 && (type === END || this.at + count > this.data.length))) throw new Spoken(BROKEN)
    return count
  }
  down(): void {
    if (++this.depth > DEEPEST) throw new Spoken(BROKEN)
  }
  text(): string {
    const size = this.data.readUInt16BE(this.at)
    this.at += 2 + size
    return this.data.toString('latin1', this.at - size, this.at)
  }
  words(): string {
    const size = this.data.readUInt16BE(this.at)
    this.at += 2 + size
    return this.data.toString('utf8', this.at - size, this.at)
  }

  skip(type: number): void {
    if (type <= DOUBLE) this.at += FIXED[type]!
    else if (type === TEXT) this.at += 2 + this.data.readUInt16BE(this.at)
    else if (type === BYTES) this.leap(1)
    else if (type === INTS) this.leap(4)
    else if (type === LONGS) this.leap(8)
    else if (type === LIST) {
      const inner = this.type()
      const size = this.entries(inner)
      this.down()
      if (inner <= DOUBLE) this.at += FIXED[inner]! * size
      else for (let index = 0; index < size; index++) this.skip(inner)
      this.depth--
    } else if (type === COMPOUND) {
      this.down()
      for (let inner = this.type(); inner !== END; inner = this.type()) {
        this.at += 2 + this.data.readUInt16BE(this.at)
        this.skip(inner)
      }
      this.depth--
    } else throw new Spoken(BROKEN)
  }

  value(type: number): Tag {
    if (++this.tags > MOST_TAGS) throw new Spoken(BROKEN)
    switch (type) {
      case BYTE:
        return this.data.readInt8(this.at++)
      case SHORT:
        this.at += 2
        return this.data.readInt16BE(this.at - 2)
      case INT:
        return this.int()
      case LONG:
        return this.long()
      case FLOAT:
        this.at += 4
        return this.data.readFloatBE(this.at - 4)
      case DOUBLE:
        this.at += 8
        return this.data.readDoubleBE(this.at - 8)
      case TEXT:
        return this.words()
      case BYTES:
        return Int8Array.from({ length: this.span(1) }, () => this.data.readInt8(this.at++))
      case INTS:
        return Int32Array.from({ length: this.span(4) }, () => this.int())
      case LONGS:
        return BigInt64Array.from({ length: this.span(8) }, () => this.long())
      case LIST: {
        const inner = this.type()
        const size = this.entries(inner)
        this.down()
        const list = Array.from({ length: size }, () => {
          const entry = this.value(inner)
          return inner === COMPOUND && '' in (entry as Compound) && Object.keys(entry).length === 1 ? (entry as Compound)['']! : entry
        })
        this.depth--
        return list
      }
      case COMPOUND: {
        const compound: Compound = {}
        this.down()
        for (let inner = this.type(); inner !== END; inner = this.type()) {
          const name = this.words()
          const value = this.value(inner)
          if (name !== '__proto__') compound[name] = value
        }
        this.depth--
        return compound
      }
      default:
        throw new Spoken(BROKEN)
    }
  }
}

export function readNbt(raw: Buffer): Compound {
  const most = { maxOutputLength: MOST_BYTES }
  const data = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw, most) : raw[0] === 0x78 ? inflateSync(raw, most) : raw
  const reader = new Reader(data)
  if (reader.type() !== COMPOUND) throw new Spoken(BROKEN)
  reader.words()
  return reader.value(COMPOUND) as Compound
}

export const isCompound = (tag: Tag | undefined): tag is Compound =>
  typeof tag === 'object' && !Array.isArray(tag) && !ArrayBuffer.isView(tag)

export function dig(tag: Tag | undefined, ...path: string[]): Tag | undefined {
  let at = tag
  for (const name of path) {
    if (!isCompound(at)) return undefined
    at = at[name]
  }
  return at
}

export const numberIn = (tag: Tag | undefined) => (typeof tag === 'number' ? tag : typeof tag === 'bigint' ? Number(tag) : null)
export const textIn = (tag: Tag | undefined) => (typeof tag === 'string' ? tag : null)
