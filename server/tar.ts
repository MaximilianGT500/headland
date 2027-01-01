import { createWriteStream } from 'node:fs'
import { mkdir, open, utimes, type FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createZstdDecompress } from 'node:zlib'
import { makeIn, openIn, writeIn } from './fence.ts'
import { broken, safeName } from './zip.ts'

const BLOCK = 512
const CHUNK = 1024 * 1024
const OCTAL_MOST = 0o77777777777
const MOST_NOTE = 4 * 1024 * 1024
const LATEST = Date.UTC(9999, 0, 1)

export interface TarEntry {
  name: string
  folder: boolean
  size: number
  at: number
  body: () => AsyncGenerator<Buffer>
}

export interface TarFile {
  name: string
  at: number
  from?: string | Buffer
  root?: string
}

const octal = (block: Buffer, start: number, length: number) =>
  (block[start]! & 0x80) !== 0
    ? Number(block.readBigUInt64BE(start + length - 8))
    : Number.parseInt(
        block
          .toString('latin1', start, start + length)
          .replace(/\0.*$/, '')
          .trim() || '0',
        8,
      )
const words = (block: Buffer, start: number, length: number) => block.toString('utf8', start, start + length).replace(/\0.*$/s, '')
const gap = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK
const sound = (size: number) => {
  if (!Number.isSafeInteger(size) || size < 0) throw broken()
  return size
}

function isHead(block: Buffer): boolean {
  const wanted = octal(block, 148, 8)
  let plain = 0
  let signed = 0
  for (const [at, byte] of block.entries()) {
    const value = at >= 148 && at < 156 ? 0x20 : byte
    plain += value
    signed += value > 127 ? value - 256 : value
  }
  return wanted === plain || wanted === signed
}

function notesIn(data: Buffer): Map<string, string> {
  const notes = new Map<string, string>()
  for (let at = 0; at < data.length;) {
    const space = data.indexOf(0x20, at)
    const length = space < 0 ? 0 : Number(data.toString('latin1', at, Math.min(space, at + 20)))
    if (!Number.isSafeInteger(length) || length <= space - at || at + length > data.length) break
    const line = data.toString('utf8', space + 1, at + length - 1)
    const cut = line.indexOf('=')
    if (cut > 0) notes.set(line.slice(0, cut), line.slice(cut + 1))
    at += length
  }
  return notes
}

export async function* tarEntries(source: AsyncIterable<Buffer>, whole = false): AsyncGenerator<TarEntry> {
  const input = source[Symbol.asyncIterator]()
  let rest: Buffer = Buffer.alloc(0)
  const some = async (most: number): Promise<Buffer | null> => {
    if (rest.length === 0) {
      const { value, done } = await input.next()
      if (done) return null
      rest = value
    }
    const part = rest.subarray(0, most)
    rest = rest.subarray(part.length)
    return part
  }
  const take = async (count: number): Promise<Buffer | null> => {
    const parts: Buffer[] = []
    for (let left = count; left > 0;) {
      const part = await some(left)
      if (!part) return null
      parts.push(part)
      left -= part.length
    }
    return parts.length === 1 ? parts[0]! : Buffer.concat(parts)
  }
  let longName: string | null = null
  let longSize: number | null = null
  for (;;) {
    const first = await some(BLOCK)
    if (!first) {
      if (whole) throw broken()
      return
    }
    const more = first.length < BLOCK ? await take(BLOCK - first.length) : null
    if (first.length < BLOCK && !more) throw broken()
    const block = more ? Buffer.concat([first, more]) : first
    if (block.every((byte) => byte === 0)) return
    if (!isHead(block)) throw broken()
    const own = sound(octal(block, 124, 12))
    const kind = String.fromCharCode(block[156]!)
    if (kind === 'L' || kind === 'x' || kind === 'g') {
      if (own > MOST_NOTE) throw broken()
      const text = own > 0 ? await take(own + gap(own)) : Buffer.alloc(0)
      if (!text) throw broken()
      if (kind === 'L') longName = words(text, 0, own)
      if (kind === 'x') {
        const notes = notesIn(text.subarray(0, own))
        longName = notes.get('path') ?? longName
        if (notes.has('size')) longSize = sound(Number(notes.get('size')))
      }
      continue
    }
    const size = longSize ?? own
    const prefix = block.toString('latin1', 257, 262) === 'ustar' ? words(block, 345, 155) : ''
    const name = safeName(longName ?? (prefix ? `${prefix}/${words(block, 0, 100)}` : words(block, 0, 100)))
    longName = null
    longSize = null
    let left = size
    const body = async function* () {
      while (left > 0) {
        const part = await some(Math.min(left, CHUNK))
        if (!part) throw broken()
        left -= part.length
        yield part
      }
    }
    if (name && (kind === '5' || kind === '0' || kind === '\0'))
      yield { name, folder: kind === '5', size, at: Math.min(LATEST, Math.max(0, octal(block, 136, 12) * 1000 || 0)), body }
    for await (const _part of body()) continue
    if (gap(size) > 0) await take(gap(size))
  }
}

export async function writeEntry(entry: TarEntry, place: string) {
  if (entry.folder) return void (await mkdir(place, { recursive: true }))
  await mkdir(dirname(place), { recursive: true })
  await pipeline(Readable.from(entry.body()), createWriteStream(place))
  await utimes(place, entry.at / 1000, entry.at / 1000)
}

export const writeEntryIn = (entry: TarEntry, root: string, path: string): Promise<void> =>
  entry.folder ? makeIn(root, path) : writeIn(root, path, entry.body(), { at: new Date(entry.at) })

export async function untarInto(
  file: FileHandle,
  name: string,
  root: string,
  target: string,
  onBytes: (done: number, total: number) => void = () => undefined,
) {
  const { size: total } = await file.stat()
  const raw = file.createReadStream({ highWaterMark: CHUNK, autoClose: false })
  let seen = 0
  raw.on('data', (chunk) => onBytes((seen += chunk.length), total))
  const source: Readable = /\.t?gz$/i.test(name) ? raw.pipe(createGunzip()) : /\.zst$/i.test(name) ? raw.pipe(createZstdDecompress()) : raw
  if (source !== raw) raw.on('error', (error) => source.destroy(error))
  let count = 0
  try {
    for await (const entry of tarEntries(source as AsyncIterable<Buffer>)) {
      await writeEntryIn(entry, root, join(target, entry.name))
      if (!entry.folder) count++
    }
  } finally {
    source.destroy()
    raw.destroy()
  }
  return count
}

export async function untar(path: string, target: string, onBytes?: (done: number, total: number) => void) {
  const file = await open(path)
  try {
    await mkdir(target, { recursive: true })
    return await untarInto(file, path, target, '', onBytes)
  } finally {
    await file.close()
  }
}

const nullIfGone = (error: unknown) => {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
  throw error
}

function headOf(name: string, size: number, at: number, kind: string): Buffer {
  const head = Buffer.alloc(BLOCK)
  head.write(name, 0, 100, 'utf8')
  head.write('0000644\0', 100, 'latin1')
  head.write('0000000\0', 108, 'latin1')
  head.write('0000000\0', 116, 'latin1')
  if (size > OCTAL_MOST) {
    head[124] = 0x80
    head.writeBigUInt64BE(BigInt(size), 128)
  } else head.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'latin1')
  head.write(
    `${Math.floor(at / 1000)
      .toString(8)
      .padStart(11, '0')}\0`,
    136,
    'latin1',
  )
  head.fill(0x20, 148, 156)
  head.write(kind, 156, 'latin1')
  head.write('ustar\u000000', 257, 'latin1')
  const sum = head.reduce((total, byte) => total + byte, 0)
  head.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1')
  return head
}

function longNameOf(name: string): Buffer[] {
  const record = ` path=${name}\n`
  const bare = Buffer.byteLength(record)
  const width = String(bare + String(bare).length).length
  const text = Buffer.from(`${bare + width}${record}`)
  return [headOf('pax', text.length, 0, 'x'), text, Buffer.alloc(gap(text.length))]
}

export async function* tarParts(files: AsyncIterable<TarFile> | Iterable<TarFile>): AsyncGenerator<Buffer> {
  for await (const { name, at, from, root } of files) {
    const handle = typeof from === 'string' ? await (root === undefined ? open(from) : openIn(root, from)).catch(nullIfGone) : null
    if (typeof from === 'string' && !handle) continue
    try {
      const size = handle ? (await handle.stat()).size : Buffer.isBuffer(from) ? from.length : 0
      if (Buffer.byteLength(name) > 99) yield* longNameOf(name)
      yield headOf(Buffer.byteLength(name) > 99 ? 'lang' : name, size, at, from === undefined ? '5' : '0')
      let left = size
      if (Buffer.isBuffer(from)) {
        yield from
        left = 0
      } else if (handle && size > 0)
        for await (const part of handle.createReadStream({ highWaterMark: CHUNK, end: size - 1, autoClose: false })) {
          left -= (part as Buffer).length
          yield part as Buffer
        }
      for (; left > 0; left -= Math.min(left, CHUNK)) yield Buffer.alloc(Math.min(left, CHUNK))
      if (gap(size) > 0) yield Buffer.alloc(gap(size))
    } finally {
      await handle?.close()
    }
  }
  yield Buffer.alloc(BLOCK * 2)
}
