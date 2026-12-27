import { createHash, hash } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'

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

const buffer = Buffer.allocUnsafeSlow(BLOCK)
let counter = 0

export const blockPath = (store: string, name: string) => join(store, name.slice(0, 2), name.slice(2))

function writeBlock(store: string, name: string, data: Buffer, packed: boolean): number {
  const target = blockPath(store, name)
  if (existsSync(target)) return 0
  const small = packed ? data : zstdCompressSync(data, { params: { [constants.ZSTD_c_compressionLevel]: 1 } })
  const zipped = !packed && small.length < data.length * 0.97
  const body = Buffer.concat([Buffer.from([zipped ? ZSTD : RAW]), zipped ? small : data])
  mkdirSync(dirname(target), { recursive: true })
  const temp = `${target}.${process.pid}-${counter++}`
  writeFileSync(temp, body)
  renameSync(temp, target)
  return body.length
}

export function storeFile(store: string, root: string, path: string): { file: StoredFile; added: number } | null {
  let handle: number
  try {
    handle = openSync(join(root, path), 'r')
  } catch {
    return null
  }
  try {
    const info = fstatSync(handle)
    const blocks: string[] = []
    let added = 0
    let size = 0
    for (;;) {
      let filled = 0
      while (filled < BLOCK) {
        const count = readSync(handle, buffer, filled, BLOCK - filled, null)
        if (count === 0) break
        filled += count
      }
      if (filled === 0) break
      const part = buffer.subarray(0, filled)
      const name = hash('sha256', part, 'hex')
      added += writeBlock(store, name, part, PACKED.test(path))
      blocks.push(name)
      size += filled
      if (filled < BLOCK) break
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

export function restoreFile(store: string, root: string, file: StoredFile): boolean {
  const target = join(root, file.path)
  const now = statSync(target, { throwIfNoEntry: false })
  if (now?.isFile() && now.size === file.size && Math.round(now.mtimeMs) === file.at) return false
  if (now && !now.isFile()) rmSync(target, { recursive: true })
  mkdirSync(dirname(target), { recursive: true })
  const temp = `${target}.headland-neu`
  const handle = openSync(temp, 'w')
  try {
    for (const name of file.blocks) writeSync(handle, readBlock(store, name))
  } finally {
    closeSync(handle)
  }
  chmodSync(temp, file.mode)
  utimesSync(temp, file.at / 1000, file.at / 1000)
  renameSync(temp, target)
  return true
}

export function checkBlocks(store: string, names: string[]): string[] {
  return names.filter((name) => {
    try {
      return hash('sha256', readBlock(store, name), 'hex') !== name
    } catch {
      return true
    }
  })
}

export function hashFile(path: string, kind: 'sha1' | 'sha512'): string {
  const handle = openSync(path, 'r')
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

export function fingerprint(path: string): number {
  const data = Buffer.from(readFileSync(path).filter((byte) => byte !== 9 && byte !== 10 && byte !== 13 && byte !== 32))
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
