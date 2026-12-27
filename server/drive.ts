import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, rename, rmdir, stat, unlink, utimes, type FileHandle } from 'node:fs/promises'
import { basename } from 'node:path'
import type { Stats } from 'node:fs'
import { m } from '../shared/speech.ts'
import { Refusal } from './errors.ts'
import type { Files } from './files.ts'

const IDLE = 15 * 60 * 1000
const MOST = 2000

export interface DriveEntry {
  name: string
  folder: boolean
  size: number
  changedAt: number
}

export interface OpenWish {
  read: boolean
  write: boolean
  append: boolean
  create: boolean
  empty: boolean
  sole: boolean
}

export interface Drive {
  list(path: string): Promise<DriveEntry[]>
  look(path: string): Promise<DriveEntry>
  open(path: string, wish: OpenWish): Promise<string>
  inspect(handle: string): Promise<DriveEntry>
  read(handle: string, at: number, length: number): Promise<Buffer>
  write(handle: string, at: number, data: Buffer): Promise<void>
  close(handle: string): Promise<void>
  stamp(path: string, changedAt: number | null, size: number | null): Promise<void>
  folder(path: string): Promise<void>
  remove(path: string, folder: boolean): Promise<void>
  move(path: string, to: string, over: boolean): Promise<void>
}

export const DRIVE_ACTS = ['list', 'look', 'open', 'inspect', 'read', 'close', 'stamp', 'folder', 'remove', 'move', 'write'] as const
export type DriveAct = (typeof DRIVE_ACTS)[number]

const entryOf = (name: string, info: Stats): DriveEntry => ({
  name,
  folder: info.isDirectory(),
  size: info.isDirectory() ? 0 : info.size,
  changedAt: Math.round(info.mtimeMs),
})

function refused(error: unknown): unknown {
  const { code } = error as NodeJS.ErrnoException
  if (code === 'ENOENT' || code === 'ENOTDIR') return new Refusal(404, m`Diese Datei gibt es nicht mehr`)
  if (code === 'EEXIST') return new Refusal(409, m`Das gibt es schon`)
  if (code === 'ENOTEMPTY') return new Refusal(409, m`Der Ordner ist nicht leer`)
  if (code === 'EACCES' || code === 'EPERM') return new Refusal(403, m`Dafür fehlt Headland das Recht im Dateisystem`)
  if (code === 'ENOSPC') return new Refusal(409, m`Der Speicherplatz ist voll`)
  return error
}

export type Drives = ReturnType<typeof createDrives>

export function createDrives(files: Files) {
  const opened = new Map<string, { file: FileHandle; server: string; name: string; wrote: boolean; usedAt: number }>()
  const take = (id: string, server: string) => {
    const entry = opened.get(id)
    if (!entry || entry.server !== server) throw new Refusal(404, m`Diese Datei ist nicht mehr geöffnet`)
    entry.usedAt = Date.now()
    return entry
  }
  const shut = async (id: string) => {
    const entry = opened.get(id)
    if (!entry) return
    opened.delete(id)
    await entry.file.close()
    if (entry.wrote) files.changed(entry.server)
  }
  const sweeper = setInterval(() => {
    for (const [id, { usedAt }] of opened) if (usedAt < Date.now() - IDLE) void shut(id).catch(() => undefined)
  }, 60_000)
  sweeper.unref()

  const on = (server: string): Drive => {
    const place = (path: string) => files.place(server, path)
    const inner = async (path: string) => {
      const target = await place(path)
      if (target === (await place(''))) throw new Refusal(403, m`Der Hauptordner bleibt, wo er ist`)
      return target
    }
    const drive: Drive = {
      list: async (path) => (await files.list(server, path)).map(({ text: _text, ...entry }) => entry),
      async look(path) {
        const target = await place(path)
        return entryOf(basename(target), await stat(target))
      },
      async open(path, { read, write, append, create, empty, sole }) {
        if (opened.size >= MOST) throw new Refusal(429, m`Es sind zu viele Dateien gleichzeitig geöffnet`)
        const target = write ? await inner(path) : await place(path)
        const flags =
          (write ? (read ? constants.O_RDWR : constants.O_WRONLY) : constants.O_RDONLY) |
          (append ? constants.O_APPEND : 0) |
          (create ? constants.O_CREAT : 0) |
          (empty && write ? constants.O_TRUNC : 0) |
          (sole ? constants.O_EXCL : 0)
        const file = await open(target, flags, 0o644)
        if (!(await file.stat()).isFile()) {
          await file.close()
          throw new Refusal(400, m`Das ist keine Datei`)
        }
        const id = randomUUID()
        opened.set(id, { file, server, name: basename(target), wrote: write && (create || empty), usedAt: Date.now() })
        return id
      },
      async inspect(handle) {
        const { file, name } = take(handle, server)
        return entryOf(name, await file.stat())
      },
      async read(handle, at, length) {
        const { bytesRead, buffer } = await take(handle, server).file.read(Buffer.allocUnsafe(length), 0, length, at)
        return buffer.subarray(0, bytesRead)
      },
      async write(handle, at, data) {
        const entry = take(handle, server)
        entry.wrote = true
        for (let done = 0; done < data.length;) done += (await entry.file.write(data, done, data.length - done, at + done)).bytesWritten
      },
      close: shut,
      async stamp(path, changedAt, size) {
        const target = await inner(path)
        if (size !== null) {
          const file = await open(target, 'r+')
          await file.truncate(size).finally(() => file.close())
        }
        if (changedAt !== null) await utimes(target, new Date(), new Date(changedAt))
        files.changed(server)
      },
      async folder(path) {
        await mkdir(await inner(path))
        files.changed(server)
      },
      async remove(path, folder) {
        await (folder ? rmdir : unlink)(await inner(path))
        files.changed(server)
      },
      async move(path, to, over) {
        const [from, target] = [await inner(path), await inner(to)]
        if (!over && (await stat(target).catch(() => null))) throw new Refusal(409, m`Das gibt es schon`)
        await rename(from, target)
        files.changed(server)
      },
    }
    return Object.fromEntries(
      DRIVE_ACTS.map((act) => [
        act,
        async (...values: never[]) => {
          try {
            return await (drive[act] as (...values: never[]) => Promise<unknown>)(...values)
          } catch (error) {
            throw refused(error)
          }
        },
      ]),
    ) as unknown as Drive
  }

  return {
    on,
    async close() {
      clearInterval(sweeper)
      await Promise.all([...opened.keys()].map((id) => shut(id).catch(() => undefined)))
    },
  }
}
