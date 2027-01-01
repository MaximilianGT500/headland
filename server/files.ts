import { randomUUID } from 'node:crypto'
import { createWriteStream, type Stats } from 'node:fs'
import { lstat, mkdir, readdir, readlink, realpath, rm, symlink } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { m } from '../shared/speech.ts'
import type { FileContent, FileEntry } from '../shared/types.ts'
import { isArchive, unpackIn } from './archive.ts'
import { type Backups, filesBelow } from './backups.ts'
import { Refusal } from './errors.ts'
import { lexical, listIn, makeIn, openIn, removeIn, renameIn, statIn, within, writeIn } from './fence.ts'
import { createTurns, type Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import type { Servers } from './servers.ts'
import { zipParts, type Packing } from './zip.ts'

const EDITABLE = 2 * 1024 * 1024
const PART = 512 * 1024
const BINARY =
  /\.(?:jar|zip|gz|tgz|zst|tar|mca|mcr|mcc|dat|dat_old|nbt|schem|schematic|png|jpe?g|webp|gif|ico|ogg|mp3|wav|class|so|dll|exe|db|sqlite|mrpack|lock|bin|hprof|jfr)$/i

export type Files = ReturnType<typeof createFiles>

const astray = () => new Refusal(403, m`Diese Verknüpfung führt aus dem Server heraus`)

export function refused(error: unknown): unknown {
  const { code } = error as NodeJS.ErrnoException
  if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') return new Refusal(404, m`Diese Datei gibt es nicht mehr`)
  if (code === 'EEXIST') return new Refusal(409, m`Das gibt es schon`)
  if (code === 'EISDIR') return new Refusal(400, m`Das ist keine Datei`)
  if (code === 'ENOTEMPTY') return new Refusal(409, m`Der Ordner ist nicht leer`)
  if (code === 'ENAMETOOLONG') return new Refusal(400, m`Dieser Name geht nicht`)
  if (code === 'EACCES' || code === 'EPERM') return new Refusal(403, m`Dafür fehlt Headland das Recht im Dateisystem`)
  if (code === 'ENOSPC') return new Refusal(409, m`Der Speicherplatz ist voll`)
  return error
}

const calm = <T>(work: () => Promise<T>): Promise<T> =>
  work().catch((error: unknown) => {
    throw refused(error)
  })

export const existsIn = (root: string, path: string) =>
  within(root, path, (place) => lstat(place), { link: true }).then(
    () => true,
    (error: unknown) => {
      if (/^(?:ENOENT|ENOTDIR)$/.test((error as NodeJS.ErrnoException).code ?? '')) return false
      throw error
    },
  )

interface Seen {
  name: string
  info: Stats
  astray: boolean
}

const lookIn = async (root: string, path: string): Promise<Seen[]> => {
  const look = async (place: string) => {
    const folder = dirname(place)
    const found = (await readdir(folder)).map(async (name) => {
      const info = await lstat(join(folder, name)).catch(() => null)
      return info ? [{ name, info }] : []
    })
    return (await Promise.all(found)).flat()
  }
  return Promise.all(
    (await within(root, join(path, '.halt'), look, { link: true })).map(async ({ name, info }) => {
      const real = info.isSymbolicLink() ? await statIn(root, join(path, name)).catch(() => null) : info
      return { name, info: real ?? info, astray: real === null }
    }),
  )
}

async function* bytesOf(root: string, path: string, size: number): AsyncGenerator<Buffer> {
  const file = await openIn(root, path)
  try {
    for (let at = 0; at < size;) {
      const length = Math.min(PART, size - at)
      const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(length), 0, length, at)
      if (bytesRead === 0) return
      at += bytesRead
      yield buffer.subarray(0, bytesRead)
    }
  } finally {
    await file.close()
  }
}

async function copyIn(root: string, from: string, to: string): Promise<void> {
  const info = await within(root, from, (place) => lstat(place), { link: true })
  if (info.isSymbolicLink()) {
    const target = await within(root, from, (place) => readlink(place), { link: true })
    await within(root, to, (place) => symlink(target, place), { link: true, make: true })
  } else if (info.isDirectory()) {
    const entries = await listIn(root, from)
    await makeIn(root, to)
    for (const { name } of entries) await copyIn(root, join(from, name), join(to, name))
  } else if (info.isFile()) await writeIn(root, to, bytesOf(root, from, info.size), { mode: info.mode & 0o777, at: info.mtime })
}

export async function inside(root: string, path: string): Promise<string> {
  if (path.includes('\0')) throw new Refusal(400, m`Dieser Pfad geht nicht`)
  const target = resolve(root, `./${path}`)
  if (target !== root && !target.startsWith(root + sep)) throw new Refusal(403, m`Dieser Pfad liegt außerhalb des Servers`)
  let existing = target
  while (existing !== root) {
    const real = await realpath(existing).catch(() => null)
    if (real !== null) {
      const base = await realpath(root)
      if (real !== base && !real.startsWith(base + sep)) throw astray()
      break
    }
    if ((await lstat(existing).catch(() => null))?.isSymbolicLink()) throw astray()
    existing = dirname(existing)
  }
  return target
}

const nameOnly = (name: string) => {
  if (!name || name === '.' || name === '..' || /[/\\\0]/.test(name) || name.length > 200)
    throw new Refusal(400, m`Dieser Name geht nicht`, { name: m`Dieser Name geht nicht` })
  return name
}

export function createFiles({
  servers,
  jobs,
  live,
  temp,
  backups,
}: {
  servers: Servers
  jobs: Jobs
  live: Live
  temp: string
  backups: Backups
}) {
  const rootOf = (server: string) => servers.folderOf(servers.need(server).stored.id)
  const place = (server: string, path: string) => inside(rootOf(server), path)
  const changed = (server: string) => live.changed(`servers/${server}/files`)
  const missingFile = () => new Refusal(404, m`Diese Datei gibt es nicht mehr`)
  const inTurn = createTurns()
  const isRoot = (root: string, path: string) => lexical(root, path) === resolve(root)

  const read = (server: string, path: string): Promise<FileContent> =>
    calm(async () => {
      const file = await openIn(rootOf(server), path)
      try {
        const { size, mtimeMs } = await file.stat()
        if (size > EDITABLE) throw new Refusal(413, m`Die Datei ist zu groß zum Bearbeiten. Lad sie stattdessen herunter.`)
        const { bytesRead, buffer } = await file.read(Buffer.alloc(size), 0, size, 0)
        const data = buffer.subarray(0, bytesRead)
        if (data.subarray(0, 8000).includes(0)) throw new Refusal(400, m`Das ist keine Textdatei`)
        return { path, text: data.toString('utf8'), size: data.length, changedAt: Math.round(mtimeMs) }
      } finally {
        await file.close()
      }
    })

  return {
    place,
    rootOf,
    changed,
    async list(server: string, path: string): Promise<FileEntry[]> {
      const seen = await lookIn(rootOf(server), path).catch((error: unknown) => {
        if (error instanceof Refusal) throw error
        throw new Refusal(404, m`Diesen Ordner gibt es nicht mehr`)
      })
      return seen
        .map(({ name, info, astray }): FileEntry => {
          const folder = info.isDirectory()
          return {
            name,
            folder,
            size: folder || astray ? 0 : info.size,
            changedAt: Math.round(info.mtimeMs),
            text: info.isFile() && info.size <= EDITABLE && !BINARY.test(name),
          }
        })
        .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, 'de', { numeric: true }))
    },

    read,

    async past(server: string, backup: string, path: string): Promise<FileContent> {
      const found = await backups.file(server, backup, path)
      if (!found) throw missingFile()
      if (found.data.length > EDITABLE) throw new Refusal(413, m`Die Datei ist zu groß zum Bearbeiten. Lad sie stattdessen herunter.`)
      if (found.data.subarray(0, 8000).includes(0)) throw new Refusal(400, m`Das ist keine Textdatei`)
      return { path, text: found.data.toString('utf8'), size: found.data.length, changedAt: found.at }
    },
    write(server: string, path: string, text: string, changedAt: number | null): Promise<FileContent> {
      const root = rootOf(server)
      return inTurn(lexical(root, path), () =>
        calm(async () => {
          const before = await statIn(root, path)
          if (before && changedAt === null) throw new Refusal(409, m`Das gibt es schon`, { name: m`Das gibt es schon` })
          if (before && Math.round(before.mtimeMs) !== changedAt)
            throw new Refusal(409, m`Die Datei wurde inzwischen geändert. Lad sie neu, bevor du speicherst.`)
          await writeIn(root, path, text)
          changed(server)
          return read(server, path)
        }),
      )
    },

    folder: (server: string, path: string, name: string) =>
      calm(async () => {
        const root = rootOf(server)
        const target = join(path, nameOnly(name))
        if (await existsIn(root, target)) throw new Refusal(409, m`Das gibt es schon`, { name: m`Das gibt es schon` })
        await makeIn(root, target)
        changed(server)
      }),

    move: (server: string, paths: string[], target: string, name: string | null) =>
      calm(async () => {
        const root = rootOf(server)
        const folder = lexical(root, target)
        await makeIn(root, target)
        for (const path of paths) {
          const from = lexical(root, path)
          if (isRoot(root, path)) throw new Refusal(400, m`Der Hauptordner lässt sich nicht verschieben`)
          const last = name && paths.length === 1 ? nameOnly(name) : basename(from)
          const to = join(folder, last)
          if (to === from) continue
          if (to.startsWith(from + sep)) throw new Refusal(400, m`Ein Ordner passt nicht in sich selbst`)
          if (await existsIn(root, join(target, last)))
            throw new Refusal(409, m`${last} gibt es dort schon`, { name: m`Das gibt es schon` })
          await renameIn(root, path, join(target, last))
        }
        changed(server)
      }),

    copy: (server: string, path: string) =>
      calm(async () => {
        const root = rootOf(server)
        if (isRoot(root, path)) throw new Refusal(403, m`Der Hauptordner bleibt, wo er ist`)
        const [, stem, end] = /^(.*?)(\.[^./]*)?$/.exec(basename(lexical(root, path)))!
        let to = ''
        for (let count = 1; !to || (await existsIn(root, to)); count++)
          to = join(path, '..', `${stem} Kopie${count > 1 ? ` ${count}` : ''}${end ?? ''}`)
        await copyIn(root, path, to)
        changed(server)
      }),

    remove: (server: string, paths: string[]) =>
      calm(async () => {
        const root = rootOf(server)
        for (const path of paths) {
          if (isRoot(root, path)) throw new Refusal(400, m`Der Hauptordner lässt sich nicht löschen`)
          await removeIn(root, path)
        }
        changed(server)
      }),

    save: (server: string, path: string, body: ReadableStream<Uint8Array> | null) =>
      calm(async () => {
        const root = rootOf(server)
        if (isRoot(root, path)) throw new Refusal(400, m`Dieser Name geht nicht`)
        nameOnly(basename(lexical(root, path)))
        await writeIn(root, path, body ? Readable.fromWeb(body as never) : '')
        changed(server)
      }),

    async keepUpload(name: string, body: ReadableStream<Uint8Array> | null): Promise<string> {
      const id = `${randomUUID()}${/\.(?:tar\.gz|tar\.zst|[a-z0-9]{2,7})$/i.exec(name)?.[0].toLowerCase() ?? ''}`
      const place = join(temp, id)
      await mkdir(temp, { recursive: true })
      await pipeline(body ? Readable.fromWeb(body as never) : Readable.from([]), createWriteStream(place)).catch(async (error: unknown) => {
        await rm(place, { force: true })
        throw refused(error)
      })
      return id
    },
    upload(id: string): string {
      if (!/^[\da-f-]{36}(?:\.[a-z0-9.]+)?$/.test(id)) throw new Refusal(400, m`Diese hochgeladene Datei gibt es nicht`)
      return join(temp, id)
    },

    unpack(server: string, path: string) {
      if (!isArchive(path)) throw new Refusal(400, m`Dieses Archiv kennt Headland nicht. Es gehen ZIP und TAR.`)
      return jobs.start(server, m`Archiv entpacken`, (job) =>
        calm(() =>
          unpackIn(rootOf(server), path, join(path, '..'), (done, total) => job.step(basename(path), total > 0 ? done / total : null)),
        ).finally(() => changed(server)),
      )
    },

    download: (server: string, paths: string[]): Promise<{ name: string; size: number | null; body: Readable }> =>
      calm(async () => {
        const root = rootOf(server)
        const nameOf = (path: string) => (isRoot(root, path) ? servers.need(server).stored.name : basename(lexical(root, path)))
        const found = await Promise.all(
          paths.map(async (path) => {
            const info = await statIn(root, path)
            if (!info) throw missingFile()
            return { path, info, name: nameOf(path) }
          }),
        )
        const [first] = found
        if (found.length === 1 && first!.info.isFile()) {
          const { path, info, name } = first!
          return { name, size: info.size, body: Readable.from(bytesOf(root, path, info.size)) }
        }
        const packings = async function* (): AsyncGenerator<Packing> {
          for (const { path, info, name } of found) {
            if (info.isFile()) {
              yield { name, root, from: path, at: info.mtimeMs }
              continue
            }
            const { files } = await filesBelow(root, () => false, path)
            for (const file of files) yield { name: `${name}/${file.path}`, root, from: join(path, file.path), at: file.at }
          }
        }
        const name = found.length === 1 ? first!.name : servers.need(server).stored.name
        return { name: `${name}.zip`, size: null, body: Readable.from(zipParts(packings())) }
      }),
  }
}
