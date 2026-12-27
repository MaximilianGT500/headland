import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, stat, utimes } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createZstdDecompress } from 'node:zlib'
import { broken, safeName } from './zip.ts'

const BLOCK = 512
const CHUNK = 1024 * 1024
const OCTAL_MOST = 0o77777777777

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

export async function* tarEntries(source: AsyncIterable<Buffer>): AsyncGenerator<TarEntry> {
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
  for (;;) {
    const block = await take(BLOCK)
    if (!block || block.every((byte) => byte === 0)) return
    const size = octal(block, 124, 12)
    const kind = String.fromCharCode(block[156]!)
    if (kind === 'L' || kind === 'x' || kind === 'g') {
      const text = ((await take(size + gap(size))) ?? Buffer.alloc(0)).subarray(0, size).toString('utf8')
      if (kind === 'L') longName = text.replace(/\0.*$/s, '')
      if (kind === 'x') longName = /^\d+ path=(.*)$/m.exec(text)?.[1] ?? longName
      continue
    }
    const prefix = block.toString('latin1', 257, 262) === 'ustar' ? words(block, 345, 155) : ''
    const name = safeName(longName ?? (prefix ? `${prefix}/${words(block, 0, 100)}` : words(block, 0, 100)))
    longName = null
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
      yield { name, folder: kind === '5', size, at: octal(block, 136, 12) * 1000, body }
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

export async function untar(path: string, target: string, onBytes: (done: number, total: number) => void = () => undefined) {
  const { size: total } = await stat(path)
  const raw = createReadStream(path, { highWaterMark: CHUNK })
  let seen = 0
  raw.on('data', (chunk) => onBytes((seen += chunk.length), total))
  const source: Readable = /\.t?gz$/i.test(path) ? raw.pipe(createGunzip()) : /\.zst$/i.test(path) ? raw.pipe(createZstdDecompress()) : raw
  raw.on('error', (error) => source.destroy(error))
  let count = 0
  for await (const entry of tarEntries(source as AsyncIterable<Buffer>)) {
    await writeEntry(entry, join(target, entry.name))
    if (!entry.folder) count++
  }
  return count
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
  for await (const { name, at, from } of files) {
    const info = typeof from === 'string' ? await stat(from).catch(() => null) : null
    if (typeof from === 'string' && !info) continue
    const size = info?.size ?? (Buffer.isBuffer(from) ? from.length : 0)
    if (Buffer.byteLength(name) > 99) yield* longNameOf(name)
    yield headOf(Buffer.byteLength(name) > 99 ? 'lang' : name, size, at, from === undefined ? '5' : '0')
    let left = size
    if (Buffer.isBuffer(from)) {
      yield from
      left = 0
    } else if (from && size > 0)
      for await (const part of createReadStream(from, { highWaterMark: CHUNK, end: size - 1 })) {
        left -= (part as Buffer).length
        yield part as Buffer
      }
    if (left > 0) yield Buffer.alloc(left)
    if (gap(size) > 0) yield Buffer.alloc(gap(size))
  }
  yield Buffer.alloc(BLOCK * 2)
}
