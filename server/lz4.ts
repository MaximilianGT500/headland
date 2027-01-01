import { m } from '../shared/speech.ts'
import { Spoken } from './errors.ts'

const BROKEN = m`Der gepackte Inhalt ist beschädigt`
const MAGIC = Buffer.from('LZ4Block')
const HEAD = MAGIC.length + 13
const RAW = 0x10
const LARGEST = 32 * 1024 * 1024

function block(data: Buffer, from: number, length: number, size: number): Buffer {
  const result = Buffer.allocUnsafe(size)
  const end = from + length
  let at = from
  let to = 0
  const longer = (start: number) => {
    let total = start
    if (start !== 15) return total
    for (;;) {
      const more = data[at++]!
      total += more
      if (more !== 255) return total
    }
  }
  while (at < end) {
    const token = data[at++]!
    const literals = longer(token >> 4)
    if (at + literals > end || to + literals > size) throw new Spoken(BROKEN)
    data.copy(result, to, at, at + literals)
    at += literals
    to += literals
    if (at >= end) break
    const back = data.readUInt16LE(at)
    at += 2
    const copied = longer(token & 15) + 4
    if (back === 0 || back > to || to + copied > size) throw new Spoken(BROKEN)
    for (let count = 0; count < copied; count++, to++) result[to] = result[to - back]!
  }
  if (to !== size) throw new Spoken(BROKEN)
  return result
}

export function unpackLz4(data: Buffer, most = Infinity): Buffer {
  const parts: Buffer[] = []
  let total = 0
  let at = 0
  while (at + HEAD <= data.length) {
    if (!data.subarray(at, at + MAGIC.length).equals(MAGIC)) throw new Spoken(BROKEN)
    const method = data[at + 8]! & 0xf0
    const packed = data.readUInt32LE(at + 9)
    const size = data.readUInt32LE(at + 13)
    at += HEAD
    if (size === 0) break
    total += size
    if (size > LARGEST || total > most || at + packed > data.length || (method === RAW && packed !== size)) throw new Spoken(BROKEN)
    parts.push(method === RAW ? data.subarray(at, at + packed) : block(data, at, packed, size))
    at += packed
  }
  return Buffer.concat(parts)
}
