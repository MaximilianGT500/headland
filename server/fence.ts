import { randomBytes } from 'node:crypto'
import {
  close,
  closeSync,
  constants,
  createReadStream,
  existsSync,
  fstat,
  fstatSync,
  lstatSync,
  mkdirSync,
  open as openPlain,
  openSync,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  type Dirent,
  type ReadStream,
  type Stats,
} from 'node:fs'
import { lstat, mkdir, open, readdir, readlink, realpath, rename, rm, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { m } from '../shared/speech.ts'
import { Refusal } from './errors.ts'

const { O_CREAT, O_DIRECTORY = 0, O_EXCL, O_NOFOLLOW = 0, O_NONBLOCK = 0, O_RDONLY, O_WRONLY } = constants
const HELD = '/proc/self/fd'
const HOLDS = process.platform === 'linux' && existsSync(HELD)
const MOST = 256 * 1024 * 1024

const beyond = () => new Refusal(403, m`Dieser Pfad liegt außerhalb des Servers`)
const astray = () => new Refusal(403, m`Diese Verknüpfung führt aus dem Server heraus`)
const noFile = () => new Refusal(400, m`Das ist keine Datei`)
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code
const isGone = (error: unknown) => codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR'
const holds = (base: string, path: string) => path === base || path.startsWith(base.endsWith(sep) ? base : base + sep)
const nullIfGone = (error: unknown) => {
  if (isGone(error)) return null
  throw error
}

export interface Fencing {
  link?: boolean
  make?: boolean
}

export function lexical(root: string, path: string): string {
  if (path.includes('\0')) throw new Refusal(400, m`Dieser Pfad geht nicht`)
  const target = resolve(root, `./${path}`)
  if (!holds(resolve(root), target)) throw beyond()
  return target
}

const freshName = (name: string) => `.${name.slice(0, 80)}.${randomBytes(6).toString('hex')}.neu`

async function settle(root: string, path: string, link: boolean): Promise<{ base: string; real: string }> {
  const target = lexical(root, path)
  const base = await realpath(root)
  const top = resolve(root)
  if (target === top) return { base, real: base }
  const missing: string[] = []
  for (let look = target; ; look = dirname(look)) {
    if (look === top) return { base, real: join(base, ...missing) }
    if (!(link && look === target)) {
      const real = await realpath(look).catch(nullIfGone)
      if (real !== null) {
        if (!holds(base, real)) throw astray()
        return { base, real: join(real, ...missing) }
      }
      if ((await lstat(look).catch(nullIfGone))?.isSymbolicLink()) throw astray()
    }
    missing.unshift(basename(look))
  }
}

function settleSync(root: string, path: string, link: boolean): { base: string; real: string } {
  const target = lexical(root, path)
  const base = realpathSync(root)
  const top = resolve(root)
  if (target === top) return { base, real: base }
  const missing: string[] = []
  const seek = <T>(work: () => T): T | null => {
    try {
      return work()
    } catch (error) {
      return nullIfGone(error)
    }
  }
  for (let look = target; ; look = dirname(look)) {
    if (look === top) return { base, real: join(base, ...missing) }
    if (!(link && look === target)) {
      const real = seek(() => realpathSync(look))
      if (real !== null) {
        if (!holds(base, real)) throw astray()
        return { base, real: join(real, ...missing) }
      }
      if (seek(() => lstatSync(look))?.isSymbolicLink()) throw astray()
    }
    missing.unshift(basename(look))
  }
}

const HOLD = O_RDONLY | O_DIRECTORY | O_NOFOLLOW

async function hold(base: string, folder: string, make: boolean): Promise<FileHandle> {
  const check = async (handle: FileHandle) => {
    const at = await readlink(`${HELD}/${handle.fd}`)
    if (holds(base, at)) return handle
    await handle.close()
    throw astray()
  }
  if (!make) return open(folder, HOLD).then(check)
  let handle = await open(base, HOLD)
  for (const part of relative(base, folder).split(sep).filter(Boolean)) {
    const next = `${HELD}/${handle.fd}/${part}`
    const inner = await open(next, HOLD)
      .catch(async (error: unknown) => {
        if (codeOf(error) !== 'ENOENT') throw error
        await mkdir(next).catch((problem: unknown) => {
          if (codeOf(problem) !== 'EEXIST') throw problem
        })
        return open(next, HOLD)
      })
      .finally(() => handle.close())
    handle = inner
  }
  return handle
}

function holdSync(base: string, folder: string, make: boolean): number {
  if (!make) {
    const handle = openSync(folder, HOLD)
    if (holds(base, readlinkSync(`${HELD}/${handle}`))) return handle
    closeSync(handle)
    throw astray()
  }
  let handle = openSync(base, HOLD)
  for (const part of relative(base, folder).split(sep).filter(Boolean)) {
    const next = `${HELD}/${handle}/${part}`
    try {
      let inner: number
      try {
        inner = openSync(next, HOLD)
      } catch (error) {
        if (codeOf(error) !== 'ENOENT') throw error
        mkdirSync(next, { recursive: true })
        inner = openSync(next, HOLD)
      }
      closeSync(handle)
      handle = inner
    } catch (error) {
      closeSync(handle)
      throw error
    }
  }
  return handle
}

export async function within<T>(
  root: string,
  path: string,
  work: (place: string, name: string) => Promise<T>,
  { link = false, make = false }: Fencing = {},
): Promise<T> {
  const { base, real } = await settle(root, path, link)
  const folder = real === base ? base : dirname(real)
  if (!HOLDS) {
    if (make) await mkdir(folder, { recursive: true })
    return work(real, basename(real))
  }
  const handle = await hold(base, folder, make)
  try {
    return await work(real === base ? `${HELD}/${handle.fd}/.` : `${HELD}/${handle.fd}/${basename(real)}`, basename(real))
  } finally {
    await handle.close()
  }
}

export function withinSync<T>(
  root: string,
  path: string,
  work: (place: string, name: string) => T,
  { link = false, make = false }: Fencing = {},
): T {
  const { base, real } = settleSync(root, path, link)
  const folder = real === base ? base : dirname(real)
  if (!HOLDS) {
    if (make) mkdirSync(folder, { recursive: true })
    return work(real, basename(real))
  }
  const handle = holdSync(base, folder, make)
  try {
    return work(real === base ? `${HELD}/${handle}/.` : `${HELD}/${handle}/${basename(real)}`, basename(real))
  } finally {
    closeSync(handle)
  }
}

export const openIn = (root: string, path: string, flags: number = O_RDONLY, mode = 0o644): Promise<FileHandle> =>
  within(root, path, async (place) => {
    const handle = await open(place, flags | O_NOFOLLOW | O_NONBLOCK, mode)
    if ((await handle.stat()).isFile()) return handle
    await handle.close()
    throw noFile()
  })

export const openInSync = (root: string, path: string, flags: number = O_RDONLY, mode = 0o644): number =>
  withinSync(root, path, (place) => {
    const handle = openSync(place, flags | O_NOFOLLOW | O_NONBLOCK, mode)
    if (fstatSync(handle).isFile()) return handle
    closeSync(handle)
    throw noFile()
  })

const tooBig = () => new Refusal(413, m`Das ist zu viel auf einmal`)

export async function readIn(root: string, path: string, most = MOST): Promise<Buffer> {
  const handle = await openIn(root, path)
  try {
    const { size } = await handle.stat()
    if (size > most) throw tooBig()
    const data = Buffer.alloc(size)
    let done = 0
    while (done < size) {
      const { bytesRead } = await handle.read(data, done, size - done, done)
      if (bytesRead === 0) break
      done += bytesRead
    }
    return data.subarray(0, done)
  } finally {
    await handle.close()
  }
}

export function readInSync(root: string, path: string, most = MOST): Buffer {
  const handle = openInSync(root, path)
  try {
    const { size } = fstatSync(handle)
    if (size > most) throw tooBig()
    const data = Buffer.alloc(size)
    let done = 0
    while (done < size) {
      const count = readSync(handle, data, done, size - done, done)
      if (count === 0) break
      done += count
    }
    return data.subarray(0, done)
  } finally {
    closeSync(handle)
  }
}

export const readTextIn = async (root: string, path: string, most = MOST) => (await readIn(root, path, most)).toString('utf8')

const openNumber = promisify(openPlain)
const look = promisify(fstat)
const shut = promisify(close)

export async function streamIn(
  root: string,
  path: string,
  options: { start?: number; end?: number; highWaterMark?: number } = {},
): Promise<{ body: ReadStream; size: number; mtimeMs: number }> {
  const handle = await within(root, path, (place) => openNumber(place, O_RDONLY | O_NOFOLLOW | O_NONBLOCK))
  try {
    const info = await look(handle)
    if (!info.isFile()) throw noFile()
    return { body: createReadStream('', { ...options, fd: handle, autoClose: true }), size: info.size, mtimeMs: info.mtimeMs }
  } catch (error) {
    await shut(handle)
    throw error
  }
}

async function writeAll(handle: FileHandle, data: Uint8Array) {
  for (let done = 0; done < data.length;) done += (await handle.write(data, done, data.length - done)).bytesWritten
}

export const writeIn = (
  root: string,
  path: string,
  data: string | Uint8Array | AsyncIterable<Uint8Array | string>,
  { mode = 0o666, at }: { mode?: number; at?: Date } = {},
): Promise<void> =>
  within(
    root,
    path,
    async (place, name) => {
      const fresh = join(dirname(place), freshName(name))
      const handle = await open(fresh, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, mode)
      try {
        try {
          if (typeof data === 'string' || data instanceof Uint8Array) await handle.writeFile(data)
          else for await (const part of data) await writeAll(handle, typeof part === 'string' ? Buffer.from(part) : part)
          if (at) await handle.utimes(at, at)
        } finally {
          await handle.close().catch(() => undefined)
        }
        await rename(fresh, place)
      } catch (error) {
        await rm(fresh, { force: true })
        throw error
      }
    },
    { make: true },
  )

export const writeInSync = (root: string, path: string, data: string | Uint8Array, mode = 0o666): void =>
  withinSync(
    root,
    path,
    (place, name) => {
      const fresh = join(dirname(place), freshName(name))
      try {
        writeFileSync(fresh, data, { mode, flag: 'wx' })
        renameSync(fresh, place)
      } catch (error) {
        rmSync(fresh, { force: true })
        throw error
      }
    },
    { make: true },
  )

export const statIn = (root: string, path: string): Promise<Stats | null> =>
  within(root, path, (place) => lstat(place)).then((info) => (info.isSymbolicLink() ? null : info), nullIfGone)

export function statInSync(root: string, path: string): Stats | null {
  try {
    const info = withinSync(root, path, (place) => lstatSync(place))
    return info.isSymbolicLink() ? null : info
  } catch (error) {
    return nullIfGone(error)
  }
}

const inFolder = (place: string) => (place.endsWith('/.') ? place.slice(0, -2) : place)

export const listIn = (root: string, path: string): Promise<Dirent[]> =>
  within(root, path, async (place) => {
    if (!HOLDS) return readdir(place, { withFileTypes: true })
    const handle = await open(inFolder(place), place.endsWith('/.') ? O_RDONLY | O_DIRECTORY : HOLD)
    try {
      return await readdir(`${HELD}/${handle.fd}`, { withFileTypes: true })
    } finally {
      await handle.close()
    }
  })

export const listInSync = (root: string, path: string): Dirent[] =>
  withinSync(root, path, (place) => {
    if (!HOLDS) return readdirSync(place, { withFileTypes: true })
    const handle = openSync(inFolder(place), place.endsWith('/.') ? O_RDONLY | O_DIRECTORY : HOLD)
    try {
      return readdirSync(`${HELD}/${handle}`, { withFileTypes: true })
    } finally {
      closeSync(handle)
    }
  })

export const makeIn = (root: string, path: string): Promise<void> =>
  within(root, join(path, '.halt'), async () => undefined, { make: true })

export const makeInSync = (root: string, path: string): void => withinSync(root, join(path, '.halt'), () => undefined, { make: true })

export const removeIn = (root: string, path: string): Promise<void> => {
  if (lexical(root, path) === resolve(root)) return Promise.reject(beyond())
  return within(root, path, (place) => rm(place, { recursive: true, force: true }), { link: true }).catch((error: unknown) => {
    if (!isGone(error)) throw error
  })
}

export function removeInSync(root: string, path: string): void {
  if (lexical(root, path) === resolve(root)) throw beyond()
  try {
    withinSync(root, path, (place) => rmSync(place, { recursive: true, force: true }), { link: true })
  } catch (error) {
    nullIfGone(error)
  }
}

export const renameIn = (root: string, from: string, to: string): Promise<void> =>
  within(root, from, (one) => within(root, to, (other) => rename(one, other), { link: true, make: true }), { link: true })
