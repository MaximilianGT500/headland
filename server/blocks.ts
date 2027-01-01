import { createHash, hash, randomUUID } from 'node:crypto'
import {
  closeSync,
  constants as files,
  existsSync,
  fchmodSync,
  fstatSync,
  futimesSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { m } from '../shared/speech.ts'
import { Refusal } from './errors.ts'
import { openInSync, readInSync, withinSync } from './fence.ts'

export const BLOCK = 1024 * 1024

const RAW = 0
const ZSTD = 1
const PACKED = /\.(?:jar|zip|png|ogg|gz|zst|webp|jpe?g)$/i

export interface StoredFile {
  path: string
  size: number
  at: number
  mode: number
  blocks: string[]
}

const LARGEST = 1024 ** 4
const LOCKED = new Set(['EACCES', 'EPERM'])
const MOST_JAR = 512 * 1024 * 1024
const buffer = Buffer.allocUnsafeSlow(BLOCK)

export const blockPath = (store: string, name: string) => join(store, name.slice(0, 2), name.slice(2))

const isGood = (store: string, name: string) => {
  try {
    return hash('sha256', readBlock(store, name), 'hex') === name
  } catch {
    return false
  }
}

function writeBlock(store: string, name: string, data: Buffer, packed: boolean, careful: boolean): number {
  const target = blockPath(store, name)
  if (careful ? isGood(store, name) : existsSync(target)) return 0
  const small = packed ? data : zstdCompressSync(data, { params: { [constants.ZSTD_c_compressionLevel]: 1 } })
  const zipped = !packed && small.length < data.length * 0.97
  const body = Buffer.concat([Buffer.from([zipped ? ZSTD : RAW]), zipped ? small : data])
  mkdirSync(dirname(target), { recursive: true })
  const temp = `${target}.${randomUUID()}`
  try {
    writeFileSync(temp, body)
    renameSync(temp, target)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
  return body.length
}

function readPart(handle: number, most: number): Buffer {
  let filled = 0
  while (filled < most) {
    const count = readSync(handle, buffer, filled, most - filled, null)
    if (count === 0) break
    filled += count
  }
  return buffer.subarray(0, filled)
}

export function storeFile(
  store: string,
  root: string,
  path: string,
  careful = false,
): { file: StoredFile; added: number } | 'gone' | 'locked' {
  let handle: number
  try {
    handle = openInSync(root, path)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (LOCKED.has(code!)) return 'locked'
    if (error instanceof Refusal || code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP' || code === 'ENXIO') return 'gone'
    throw error
  }
  try {
    const info = fstatSync(handle)
    if (info.size > LARGEST) return 'locked'
    const blocks: string[] = []
    let added = 0
    let size = 0
    while (size < info.size) {
      const part = readPart(handle, Math.min(BLOCK, info.size - size))
      if (part.length === 0) break
      const name = hash('sha256', part, 'hex')
      added += writeBlock(store, name, part, PACKED.test(path), careful)
      blocks.push(name)
      size += part.length
    }
    return { file: { path, size, at: Math.round(info.mtimeMs), mode: info.mode & 0o777, blocks }, added }
  } finally {
    closeSync(handle)
  }
}

export function readBlock(store: string, name: string): Buffer {
  const body = readFileSync(blockPath(store, name))
  return body[0] === ZSTD ? zstdDecompressSync(body.subarray(1), { maxOutputLength: BLOCK }) : body.subarray(1)
}

function isSame(place: string, { blocks }: StoredFile): boolean {
  const handle = openSync(place, files.O_RDONLY | (files.O_NOFOLLOW ?? 0) | (files.O_NONBLOCK ?? 0))
  try {
    return blocks.every((name) => hash('sha256', readPart(handle, BLOCK), 'hex') === name) && readPart(handle, 1).length === 0
  } finally {
    closeSync(handle)
  }
}

export function restoreFile(store: string, root: string, file: StoredFile, since = 0): boolean {
  return withinSync(
    root,
    file.path,
    (place) => {
      const now = lstatSync(place, { throwIfNoEntry: false })
      if (now?.isFile() && now.size === file.size && Math.round(now.mtimeMs) === file.at && (now.ctimeMs < since || isSame(place, file)))
        return false
      const temp = join(dirname(place), `.${randomUUID()}.headland-neu`)
      try {
        const handle = openSync(temp, 'wx')
        try {
          for (const name of file.blocks) {
            const part = readBlock(store, name)
            if (hash('sha256', part, 'hex') !== name) throw new Refusal(409, m`Der gepackte Inhalt ist beschädigt`)
            writeFileSync(handle, part)
          }
          fchmodSync(handle, file.mode & 0o777)
          futimesSync(handle, file.at / 1000, file.at / 1000)
        } finally {
          closeSync(handle)
        }
        if (now?.isDirectory()) rmSync(place, { recursive: true })
        renameSync(temp, place)
      } catch (error) {
        rmSync(temp, { force: true })
        throw error
      }
      return true
    },
    { link: true, make: true },
  )
}

export const checkBlocks = (store: string, names: string[]): string[] => names.filter((name) => !isGood(store, name))

export function hashFile(path: string, kind: 'sha1' | 'sha512', root: string | null = null): string {
  const handle = root === null ? openSync(path, 'r') : openInSync(root, path)
  const sum = createHash(kind)
  try {
    for (;;) {
      const count = readSync(handle, buffer, 0, BLOCK, null)
      if (count === 0) return sum.digest('hex')
      sum.update(buffer.subarray(0, count))
    }
  } finally {
    closeSync(handle)
  }
}

export function fingerprint(root: string, path: string): number {
  const data = Buffer.from(readInSync(root, path, MOST_JAR).filter((byte) => byte !== 9 && byte !== 10 && byte !== 13 && byte !== 32))
  const factor = 0x5bd1e995
  let sum = (1 ^ data.length) >>> 0
  let at = 0
  for (; at + 4 <= data.length; at += 4) {
    let part = Math.imul(data.readUInt32LE(at), factor)
    part = Math.imul(part ^ (part >>> 24), factor)
    sum = Math.imul(sum, factor) ^ part
  }
  const left = data.length - at
  if (left >= 3) sum ^= data[at + 2]! << 16
  if (left >= 2) sum ^= data[at + 1]! << 8
  if (left >= 1) sum = Math.imul(sum ^ data[at]!, factor)
  sum = Math.imul(sum ^ (sum >>> 13), factor)
  return (sum ^ (sum >>> 15)) >>> 0
}
