import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { cp, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { m } from '../shared/speech.ts'
import type { FileContent, FileEntry } from '../shared/types.ts'
import { type Backups, filesBelow } from './backups.ts'
import { Refusal } from './errors.ts'
import type { Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import type { Servers } from './servers.ts'
import { isArchive, unpack } from './archive.ts'
import { zipParts, type Packing } from './zip.ts'

const EDITABLE = 2 * 1024 * 1024
const BINARY =
  /\.(?:jar|zip|gz|tgz|zst|tar|mca|mcr|mcc|dat|dat_old|nbt|schem|schematic|png|jpe?g|webp|gif|ico|ogg|mp3|wav|class|so|dll|exe|db|sqlite|mrpack|lock|bin|hprof|jfr)$/i

export type Files = ReturnType<typeof createFiles>

export async function inside(root: string, path: string): Promise<string> {
  if (path.includes('\0')) throw new Refusal(400, m`Dieser Pfad geht nicht`)
  const target = resolve(root, `./${path}`)
  if (target !== root && !target.startsWith(root + sep)) throw new Refusal(403, m`Dieser Pfad liegt außerhalb des Servers`)
  let existing = target
  while (existing !== root) {
    const real = await realpath(existing).catch(() => null)
    if (real !== null) {
      const base = await realpath(root)
      if (real !== base && !real.startsWith(base + sep)) throw new Refusal(403, m`Diese Verknüpfung führt aus dem Server heraus`)
      break
    }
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
  const exists = (path: string) =>
    lstat(path).then(
      () => true,
      () => false,
    )
  const missingFile = () => new Refusal(404, m`Diese Datei gibt es nicht mehr`)

  return {
    place,
    changed,
    async list(server: string, path: string): Promise<FileEntry[]> {
      const folder = await place(server, path)
      const entries = await readdir(folder, { withFileTypes: true }).catch(() => {
        throw new Refusal(404, m`Diesen Ordner gibt es nicht mehr`)
      })
      const listed = await Promise.all(
        entries.map(async (entry): Promise<FileEntry | null> => {
          const info = await stat(join(folder, entry.name)).catch(() => null)
          if (!info) return null
          const isFolder = info.isDirectory()
          return {
            name: entry.name,
            folder: isFolder,
            size: isFolder ? 0 : info.size,
            changedAt: Math.round(info.mtimeMs),
            text: !isFolder && info.size <= EDITABLE && !BINARY.test(entry.name),
          }
        }),
      )
      return listed
        .filter((entry) => entry !== null)
        .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, 'de', { numeric: true }))
    },

    async read(server: string, path: string): Promise<FileContent> {
      const file = await place(server, path)
      const info = await stat(file).catch(() => null)
      if (!info?.isFile()) throw missingFile()
      if (info.size > EDITABLE) throw new Refusal(413, m`Die Datei ist zu groß zum Bearbeiten. Lad sie stattdessen herunter.`)
      const data = await readFile(file)
      if (data.subarray(0, 8000).includes(0)) throw new Refusal(400, m`Das ist keine Textdatei`)
      return { path, text: data.toString('utf8'), size: info.size, changedAt: Math.round(info.mtimeMs) }
    },

    async past(server: string, backup: string, path: string): Promise<FileContent> {
      const found = await backups.file(server, backup, path)
      if (!found) throw missingFile()
      if (found.data.length > EDITABLE) throw new Refusal(413, m`Die Datei ist zu groß zum Bearbeiten. Lad sie stattdessen herunter.`)
      if (found.data.subarray(0, 8000).includes(0)) throw new Refusal(400, m`Das ist keine Textdatei`)
      return { path, text: found.data.toString('utf8'), size: found.data.length, changedAt: found.at }
    },
    async write(server: string, path: string, text: string, changedAt: number | null): Promise<FileContent> {
      const file = await place(server, path)
      const before = await stat(file).catch(() => null)
      if (before && changedAt === null) throw new Refusal(409, m`Das gibt es schon`, { name: m`Das gibt es schon` })
      if (before && Math.round(before.mtimeMs) !== changedAt)
        throw new Refusal(409, m`Die Datei wurde inzwischen geändert. Lad sie neu, bevor du speicherst.`)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(`${file}.neu`, text)
      await rename(`${file}.neu`, file)
      changed(server)
      return this.read(server, path)
    },

    async folder(server: string, path: string, name: string) {
      const target = await place(server, join(path, nameOnly(name)))
      if (await exists(target)) throw new Refusal(409, m`Das gibt es schon`, { name: m`Das gibt es schon` })
      await mkdir(target, { recursive: true })
      changed(server)
    },

    async move(server: string, paths: string[], target: string, name: string | null) {
      const folder = await place(server, target)
      await mkdir(folder, { recursive: true })
      for (const path of paths) {
        const from = await place(server, path)
        if (from === rootOf(server)) throw new Refusal(400, m`Der Hauptordner lässt sich nicht verschieben`)
        const to = join(folder, name && paths.length === 1 ? nameOnly(name) : basename(from))
        if (to === from) continue
        if (to.startsWith(from + sep)) throw new Refusal(400, m`Ein Ordner passt nicht in sich selbst`)
        if (await exists(to)) throw new Refusal(409, m`${basename(to)} gibt es dort schon`, { name: m`Das gibt es schon` })
        await rename(from, to)
      }
      changed(server)
    },

    async copy(server: string, path: string) {
      const from = await place(server, path)
      const [, stem, end] = /^(.*?)(\.[^./]*)?$/.exec(basename(from))!
      let to = ''
      for (let count = 1; !to || (await exists(to)); count++)
        to = join(dirname(from), `${stem} Kopie${count > 1 ? ` ${count}` : ''}${end ?? ''}`)
      await cp(from, to, { recursive: true, preserveTimestamps: true })
      changed(server)
    },

    async remove(server: string, paths: string[]) {
      for (const path of paths) {
        const target = await place(server, path)
        if (target === rootOf(server)) throw new Refusal(400, m`Der Hauptordner lässt sich nicht löschen`)
        await rm(target, { recursive: true, force: true })
      }
      changed(server)
    },

    async save(server: string, path: string, body: ReadableStream<Uint8Array> | null) {
      const target = await place(server, path)
      nameOnly(basename(target))
      await mkdir(dirname(target), { recursive: true })
      const waiting = `${target}.neu`
      try {
        await pipeline(body ? Readable.fromWeb(body as never) : Readable.from([]), createWriteStream(waiting))
        await rename(waiting, target)
      } catch (error) {
        await rm(waiting, { force: true })
        throw error
      }
      changed(server)
    },

    async keepUpload(name: string, body: ReadableStream<Uint8Array> | null): Promise<string> {
      const id = `${randomUUID()}${/\.(?:tar\.gz|tar\.zst|[a-z0-9]{2,7})$/i.exec(name)?.[0].toLowerCase() ?? ''}`
      await mkdir(temp, { recursive: true })
      await pipeline(body ? Readable.fromWeb(body as never) : Readable.from([]), createWriteStream(join(temp, id)))
      return id
    },
    upload(id: string): string {
      if (!/^[\da-f-]{36}(?:\.[a-z0-9.]+)?$/.test(id)) throw new Refusal(400, m`Diese hochgeladene Datei gibt es nicht`)
      return join(temp, id)
    },

    unpack(server: string, path: string) {
      if (!isArchive(path)) throw new Refusal(400, m`Dieses Archiv kennt Headland nicht. Es gehen ZIP und TAR.`)
      return jobs.start(server, m`Archiv entpacken`, async (job) => {
        const file = await place(server, path)
        const count = await unpack(file, dirname(file), (done, total) => job.step(basename(path), total > 0 ? done / total : null))
        changed(server)
        return count
      })
    },

    async download(server: string, paths: string[]): Promise<{ name: string; size: number | null; body: Readable }> {
      const [only] = paths
      const single = paths.length === 1 ? await place(server, only!) : null
      const info = single ? await stat(single).catch(() => null) : null
      if (single && !info) throw missingFile()
      if (single && info!.isFile())
        return { name: basename(single), size: info!.size, body: createReadStream(single, { highWaterMark: 512 * 1024 }) }
      const root = rootOf(server)
      const places = await Promise.all(paths.map((path) => place(server, path)))
      const packings = async function* (): AsyncGenerator<Packing> {
        for (const [index, folder] of places.entries()) {
          const name = basename(folder === root ? servers.need(server).stored.name : paths[index]!)
          const own = await stat(folder)
          if (own.isFile()) {
            yield { name, from: folder, at: own.mtimeMs }
            continue
          }
          const { files } = await filesBelow(folder)
          for (const file of files) yield { name: `${name}/${file.path}`, from: join(folder, file.path), at: file.at }
        }
      }
      const name = single ? (single === root ? servers.need(server).stored.name : basename(single)) : servers.need(server).stored.name
      return { name: `${name}.zip`, size: null, body: Readable.from(zipParts(packings())) }
    },

    async tail(server: string, path: string, bytes = 256 * 1024): Promise<string> {
      const handle = await open(await place(server, path), 'r').catch(() => null)
      if (!handle) throw missingFile()
      try {
        const { size } = await handle.stat()
        const length = Math.min(size, bytes)
        const data = Buffer.alloc(length)
        await handle.read(data, 0, length, size - length)
        return data.toString('utf8')
      } finally {
        await handle.close()
      }
    },
  }
}
