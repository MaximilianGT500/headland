import { closeSync, createReadStream, createWriteStream, fstatSync, openSync, readSync } from 'node:fs'
import { mkdir, open, readFile, stat, type FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable, type Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { crc32, createDeflateRaw, createInflateRaw, deflateRaw, inflateRaw, inflateRawSync } from 'node:zlib'
import { m } from '../shared/speech.ts'
import { Refusal } from './errors.ts'
import { inParallel } from './web.ts'

const inflate = promisify(inflateRaw)
const deflate = promisify(deflateRaw) as (data: Buffer, options: object) => Promise<Buffer>
const IN_MEMORY = 48 * 1024 * 1024
const WIDE = 0xffffffff
const PACKED = /\.(?:mca|mcr|mcc|jar|zip|gz|zst|png|webp|jpe?g|ogg|mp3|dat|dat_old|nbt|schem|mrpack|lz4|7z)$/i

export interface ZipEntry {
  name: string
  folder: boolean
  size: number
  packed: number
  method: number
  offset: number
}

export type Zip = Awaited<ReturnType<typeof openZip>>

export const broken = () => new Refusal(400, m`Das Archiv ist beschädigt oder keine ZIP-Datei`)

export function safeName(name: string): string | null {
  const parts = name
    .replaceAll('\\', '/')
    .split('/')
    .filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.includes('..') || /^[a-z]:$/i.test(parts[0]!) || name.includes('\0')) return null
  return parts.join('/')
}

export async function openZip(path: string) {
  const file = await open(path, 'r')
  try {
    return await readDirectory(file)
  } catch (error) {
    await file.close()
    throw error
  }
}

function* directoryOf(size: number): Generator<[position: number, length: number], ZipEntry[], Buffer> {
  const tailStart = Math.max(0, size - 65_557)
  const tail = yield [tailStart, size - tailStart]
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  if (end < 0) throw broken()
  let count = tail.readUInt16LE(end + 10)
  let length = tail.readUInt32LE(end + 12)
  let start = tail.readUInt32LE(end + 16)
  if (count === 0xffff || length === WIDE || start === WIDE) {
    const locator = end - 20
    if (locator < 0 || tail.readUInt32LE(locator) !== 0x07064b50) throw broken()
    const wide = yield [Number(tail.readBigUInt64LE(locator + 8)), 56]
    if (wide.readUInt32LE(0) !== 0x06064b50) throw broken()
    count = Number(wide.readBigUInt64LE(32))
    length = Number(wide.readBigUInt64LE(40))
    start = Number(wide.readBigUInt64LE(48))
  }
  if (length > 512 * 1024 * 1024) throw broken()
  const directory = yield [start, length]
  const entries: ZipEntry[] = []
  let at = 0
  while (entries.length < count) {
    if (at + 46 > directory.length || directory.readUInt32LE(at) !== 0x02014b50) throw broken()
    const nameLength = directory.readUInt16LE(at + 28)
    const extraLength = directory.readUInt16LE(at + 30)
    let packed = directory.readUInt32LE(at + 20)
    let full = directory.readUInt32LE(at + 24)
    let offset = directory.readUInt32LE(at + 42)
    const name = directory.toString('utf8', at + 46, at + 46 + nameLength)
    let extra = at + 46 + nameLength
    const extraEnd = extra + extraLength
    while (extra + 4 <= extraEnd) {
      const id = directory.readUInt16LE(extra)
      const extraSize = directory.readUInt16LE(extra + 2)
      if (id === 1) {
        let place = extra + 4
        const next = () => {
          const value = Number(directory.readBigUInt64LE(place))
          place += 8
          return value
        }
        if (full === WIDE) full = next()
        if (packed === WIDE) packed = next()
        if (offset === WIDE) offset = next()
      }
      extra += 4 + extraSize
    }
    entries.push({ name, folder: /[/\\]$/.test(name), size: full, packed, method: directory.readUInt16LE(at + 10), offset })
    at = extraEnd + directory.readUInt16LE(at + 32)
  }
  return entries
}

const bodyAt = (entry: ZipEntry, head: Buffer): number => {
  if (head.length < 30 || head.readUInt32LE(0) !== 0x04034b50) throw broken()
  return entry.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
}

export type QuickZip = ReturnType<typeof openQuickly>

export function openQuickly(path: string) {
  const file = openSync(path, 'r')
  const read = (position: number, length: number) => {
    const data = Buffer.alloc(length)
    return data.subarray(0, readSync(file, data, 0, length, position))
  }
  try {
    const steps = directoryOf(fstatSync(file).size)
    let step = steps.next()
    while (!step.done) step = steps.next(read(...step.value))
    const entries = new Map(step.value.map((entry) => [entry.name, entry]))
    return {
      names: () => entries.keys(),
      read(name: string): Buffer | null {
        const entry = entries.get(name)
        if (!entry || entry.folder || entry.size > IN_MEMORY || (entry.method !== 0 && entry.method !== 8)) return null
        const data = read(bodyAt(entry, read(entry.offset, 30)), entry.packed)
        return entry.method === 0 ? data : inflateRawSync(data, { maxOutputLength: Math.max(1, entry.size) })
      },
      close: () => closeSync(file),
    }
  } catch (error) {
    closeSync(file)
    throw error
  }
}

async function readDirectory(file: FileHandle) {
  const { size } = await file.stat()
  const read = async (position: number, length: number) => {
    const data = Buffer.alloc(length)
    const { bytesRead } = await file.read(data, 0, length, position)
    return data.subarray(0, bytesRead)
  }
  const steps = directoryOf(size)
  let step = steps.next()
  while (!step.done) step = steps.next(await read(...step.value))
  const entries = step.value

  const place = async (entry: ZipEntry) => bodyAt(entry, await read(entry.offset, 30))
  const known = (entry: ZipEntry) => {
    if (entry.method !== 0 && entry.method !== 8)
      throw new Refusal(400, m`${entry.name} ist auf eine Art gepackt, die Headland nicht kennt`)
  }

  return {
    entries,
    find: (name: string) => entries.find((entry) => entry.name === name) ?? null,
    async read(entry: ZipEntry, limit = IN_MEMORY): Promise<Buffer> {
      known(entry)
      if (entry.size > limit) throw new Refusal(413, m`${entry.name} ist zu groß`)
      const data = await read(await place(entry), entry.packed)
      return entry.method === 0 ? data : inflate(data, { maxOutputLength: Math.max(1, entry.size) })
    },
    async stream(entry: ZipEntry): Promise<Readable> {
      known(entry)
      const start = await place(entry)
      if (entry.packed === 0) return Readable.from([])
      const raw = file.createReadStream({ start, end: start + entry.packed - 1, autoClose: false })
      if (entry.method === 0) return raw
      const unpack = createInflateRaw()
      raw.on('error', (error) => unpack.destroy(error))
      return raw.pipe(unpack)
    },
    close: () => file.close(),
  }
}

export async function unzip(
  path: string,
  target: string,
  options: { rename?: (name: string) => string | null; onBytes?: (done: number, total: number) => void; limit?: number } = {},
) {
  const zip = await openZip(path)
  try {
    const wanted = zip.entries.flatMap((entry) => {
      const safe = safeName(entry.name)
      const name = safe && (options.rename ? options.rename(entry.folder ? `${safe}/` : safe) : safe)
      return name ? [{ entry, target: join(target, name) }] : []
    })
    const total = wanted.reduce((sum, { entry }) => sum + entry.size, 0)
    if (total > (options.limit ?? Infinity)) throw new Refusal(413, m`Entpackt ist das Archiv zu groß`)
    let done = 0
    const folders = new Set<string>()
    for (const { entry, target: place } of wanted) folders.add(entry.folder ? place : dirname(place))
    for (const folder of folders) await mkdir(folder, { recursive: true })
    await inParallel(
      wanted.filter(({ entry }) => !entry.folder),
      6,
      async ({ entry, target: place }) => {
        if (entry.size <= 8 * 1024 * 1024) {
          const handle = await open(place, 'w')
          try {
            await handle.writeFile(await zip.read(entry))
          } finally {
            await handle.close()
          }
        } else await pipeline(await zip.stream(entry), createWriteStream(place))
        done += entry.size
        options.onBytes?.(done, total)
      },
    )
    return wanted.length
  } finally {
    await zip.close()
  }
}

export interface Packing {
  name: string
  from: string | Buffer | (() => AsyncIterable<Buffer>)
  size?: number
  at?: number
}

function dosTime(at: number): [time: number, date: number] {
  const when = new Date(Math.max(at, Date.UTC(1980, 0, 2)))
  return [
    (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1),
    ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate(),
  ]
}

export async function* zipParts(files: AsyncIterable<Packing> | Iterable<Packing>): AsyncGenerator<Buffer> {
  const directory: Buffer[] = []
  let position = 0
  let count = 0
  const wideExtra = (...values: number[]) => {
    const extra = Buffer.alloc(4 + values.length * 8)
    extra.writeUInt16LE(1, 0)
    extra.writeUInt16LE(values.length * 8, 2)
    values.forEach((value, index) => extra.writeBigUInt64LE(BigInt(value), 4 + index * 8))
    return extra
  }

  for await (const file of files) {
    const name = Buffer.from(file.name, 'utf8')
    const [time, date] = dosTime(file.at ?? Date.now())
    const start = position
    const store = PACKED.test(file.name)
    const info = typeof file.from === 'string' ? await stat(file.from).catch(() => null) : null
    if (typeof file.from === 'string' && !info) continue
    const expected = info?.size ?? file.size ?? (Buffer.isBuffer(file.from) ? file.from.length : 0)
    const whole = Buffer.isBuffer(file.from) || (expected <= IN_MEMORY && typeof file.from === 'string')
    let method = 8
    let crc = 0
    let packed = 0
    let size = 0

    const head = (flags: number, extra: Buffer) => {
      const header = Buffer.alloc(30)
      header.writeUInt32LE(0x04034b50, 0)
      header.writeUInt16LE(extra.length > 0 ? 45 : 20, 4)
      header.writeUInt16LE(flags, 6)
      header.writeUInt16LE(method, 8)
      header.writeUInt16LE(time, 10)
      header.writeUInt16LE(date, 12)
      header.writeUInt32LE(crc, 14)
      header.writeUInt32LE(extra.length > 0 ? WIDE : packed, 18)
      header.writeUInt32LE(extra.length > 0 ? WIDE : size, 22)
      header.writeUInt16LE(name.length, 26)
      header.writeUInt16LE(extra.length, 28)
      return Buffer.concat([header, name, extra])
    }

    if (whole) {
      const data = Buffer.isBuffer(file.from) ? file.from : await readFile(file.from as string).catch(() => null)
      if (!data) continue
      crc = crc32(data)
      size = data.length
      const small = store || size < 64 ? data : await deflate(data, { level: 6 })
      const body = small.length < size ? small : data
      method = body === data ? 0 : 8
      packed = body.length
      yield head(0x0800, Buffer.alloc(0))
      if (body.length > 0) yield body
      position += 30 + name.length + body.length
    } else {
      const wide = expected > WIDE * 0.98
      const extra = wide ? wideExtra(0, 0) : Buffer.alloc(0)
      yield head(0x0808, extra)
      position += 30 + name.length + extra.length
      const source =
        typeof file.from === 'string'
          ? createReadStream(file.from, { highWaterMark: 1024 * 1024 })
          : Readable.from((file.from as () => AsyncIterable<Buffer>)())
      const deflater: Transform = createDeflateRaw({ level: store ? 1 : 6 })
      source.on('data', (chunk: Buffer | string) => {
        crc = crc32(chunk, crc)
        size += chunk.length
      })
      source.on('error', (error) => deflater.destroy(error))
      for await (const chunk of source.pipe(deflater)) {
        packed += (chunk as Buffer).length
        yield chunk as Buffer
      }
      const after = Buffer.alloc(wide ? 24 : 16)
      after.writeUInt32LE(0x08074b50, 0)
      after.writeUInt32LE(crc, 4)
      if (wide) {
        after.writeBigUInt64LE(BigInt(packed), 8)
        after.writeBigUInt64LE(BigInt(size), 16)
      } else {
        after.writeUInt32LE(packed, 8)
        after.writeUInt32LE(size, 12)
      }
      yield after
      position += packed + after.length
    }

    const far = size >= WIDE || packed >= WIDE || start >= WIDE
    const extra = far ? wideExtra(size, packed, start) : Buffer.alloc(0)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50, 0)
    record.writeUInt16LE(far ? 45 : 20, 4)
    record.writeUInt16LE(far ? 45 : 20, 6)
    record.writeUInt16LE(whole ? 0x0800 : 0x0808, 8)
    record.writeUInt16LE(method, 10)
    record.writeUInt16LE(time, 12)
    record.writeUInt16LE(date, 14)
    record.writeUInt32LE(crc, 16)
    record.writeUInt32LE(far ? WIDE : packed, 20)
    record.writeUInt32LE(far ? WIDE : size, 24)
    record.writeUInt16LE(name.length, 28)
    record.writeUInt16LE(extra.length, 30)
    record.writeUInt32LE(far ? WIDE : start, 42)
    directory.push(record, name, extra)
    count++
  }

  const listing = Buffer.concat(directory)
  const start = position
  yield listing
  if (count >= 0xffff || start >= WIDE || listing.length >= WIDE) {
    const wide = Buffer.alloc(76)
    wide.writeUInt32LE(0x06064b50, 0)
    wide.writeBigUInt64LE(44n, 4)
    wide.writeUInt16LE(45, 12)
    wide.writeUInt16LE(45, 14)
    wide.writeBigUInt64LE(BigInt(count), 24)
    wide.writeBigUInt64LE(BigInt(count), 32)
    wide.writeBigUInt64LE(BigInt(listing.length), 40)
    wide.writeBigUInt64LE(BigInt(start), 48)
    wide.writeUInt32LE(0x07064b50, 56)
    wide.writeBigUInt64LE(BigInt(start + listing.length), 64)
    wide.writeUInt32LE(1, 72)
    yield wide
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Math.min(count, 0xffff), 8)
  end.writeUInt16LE(Math.min(count, 0xffff), 10)
  end.writeUInt32LE(Math.min(listing.length, WIDE), 12)
  end.writeUInt32LE(Math.min(start, WIDE), 16)
  yield end
}
