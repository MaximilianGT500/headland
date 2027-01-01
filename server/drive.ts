import { randomUUID } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { mkdir, open, rename, rmdir, unlink, type FileHandle } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { m } from '../shared/speech.ts'
import { Refusal } from './errors.ts'
import { lexical, openIn, statIn, within } from './fence.ts'
import { existsIn, type Files, refused } from './files.ts'

const { O_APPEND, O_CREAT, O_EXCL, O_NOFOLLOW = 0, O_NONBLOCK = 0, O_RDONLY, O_RDWR, O_TRUNC, O_WRONLY } = constants
const IDLE = 15 * 60 * 1000
const MOST = 2000
const MOST_EACH = 500
const LARGEST = 1024 * 1024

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

export type Drives = ReturnType<typeof createDrives>

export function createDrives(files: Files) {
  const opened = new Map<string, { file: FileHandle; server: string; name: string; wrote: boolean; usedAt: number }>()
  const held = new Map<string, number>()
  const count = (server: string, by: number) => {
    const next = (held.get(server) ?? 0) + by
    if (next > 0) held.set(server, next)
    else held.delete(server)
  }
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
    count(entry.server, -1)
    await entry.file.close()
    if (entry.wrote) files.changed(entry.server)
  }
  const sweeper = setInterval(() => {
    for (const [id, { usedAt }] of opened) if (usedAt < Date.now() - IDLE) void shut(id).catch(() => undefined)
  }, 60_000)
  sweeper.unref()

  const on = (server: string): Drive => {
    const inner = (path: string) => {
      const root = files.rootOf(server)
      if (lexical(root, path) === resolve(root)) throw new Refusal(403, m`Der Hauptordner bleibt, wo er ist`)
      return root
    }
    const drive: Drive = {
      list: async (path) => (await files.list(server, path)).map(({ text: _text, ...entry }) => entry),
      async look(path) {
        const root = files.rootOf(server)
        const info = await statIn(root, path)
        if (!info) throw new Refusal(404, m`Diese Datei gibt es nicht mehr`)
        return entryOf(basename(lexical(root, path)), info)
      },
      async open(path, { read, write, append, create, empty, sole }) {
        const root = write ? inner(path) : files.rootOf(server)
        const all = [...held.values()].reduce((sum, each) => sum + each, 0)
        if (all >= MOST || (held.get(server) ?? 0) >= MOST_EACH) throw new Refusal(429, m`Es sind zu viele Dateien gleichzeitig geöffnet`)
        const flags =
          (write ? (read ? O_RDWR : O_WRONLY) : O_RDONLY) |
          (append ? O_APPEND : 0) |
          (create && write ? O_CREAT : 0) |
          (empty && write ? O_TRUNC : 0) |
          (sole && create && write ? O_EXCL : 0)
        count(server, 1)
        try {
          const file = await openIn(root, path, flags)
          const id = randomUUID()
          opened.set(id, { file, server, name: basename(lexical(root, path)), wrote: write && (create || empty), usedAt: Date.now() })
          return id
        } catch (error) {
          count(server, -1)
          throw error
        }
      },
      async inspect(handle) {
        const { file, name } = take(handle, server)
        return entryOf(name, await file.stat())
      },
      async read(handle, at, length) {
        const most = Math.min(Math.max(0, length), LARGEST)
        const { bytesRead, buffer } = await take(handle, server).file.read(Buffer.allocUnsafe(most), 0, most, at)
        return buffer.subarray(0, bytesRead)
      },
      async write(handle, at, data) {
        const entry = take(handle, server)
        entry.wrote = true
        for (let done = 0; done < data.length;) done += (await entry.file.write(data, done, data.length - done, at + done)).bytesWritten
      },
      close: shut,
      async stamp(path, changedAt, size) {
        const root = inner(path)
        if (size !== null) {
          const file = await openIn(root, path, O_RDWR)
          await file.truncate(size).finally(() => file.close())
        }
        if (changedAt !== null)
          await within(root, path, async (place) => {
            const file = await open(place, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
            await file.utimes(new Date(), new Date(changedAt)).finally(() => file.close())
          })
        files.changed(server)
      },
      async folder(path) {
        await within(inner(path), path, (place) => mkdir(place), { link: true })
        files.changed(server)
      },
      async remove(path, folder) {
        await within(inner(path), path, (place) => (folder ? rmdir(place) : unlink(place)), { link: true })
        files.changed(server)
      },
      async move(path, to, over) {
        const root = inner(path)
        inner(to)
        if (!over && (await existsIn(root, to))) throw new Refusal(409, m`Das gibt es schon`)
        await within(root, path, (from) => within(root, to, (target) => rename(from, target), { link: true }), { link: true })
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
