import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo, type Server as NetServer, type Socket } from 'node:net'
import { join, posix } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import ssh, { type Attributes, type AuthContext, type AuthenticationType, type Connection, type SFTPWrapper } from 'ssh2'
import { m, type Text } from '../shared/speech.ts'
import { may } from '../shared/rights.ts'
import type { Server, Sftp } from '../shared/types.ts'
import type { Audit } from './audit.ts'
import { printOf, type createAuth, type Who } from './auth.ts'
import type { Config } from './config.ts'
import type { Database } from './db.ts'
import type { Drive, DriveEntry, Drives } from './drive.ts'
import { Refusal, textOf } from './errors.ts'
import type { Nodes } from './nodes.ts'
import { inOwn } from './speech.ts'

const { OPEN_MODE, STATUS_CODE } = ssh.utils.sftp
const WAYS: AuthenticationType[] = ['publickey', 'password', 'keyboard-interactive']
const CIPHERS = ['aes128-gcm@openssh.com', 'aes256-gcm@openssh.com', 'aes128-ctr', 'aes192-ctr', 'aes256-ctr'] as const
const TRIES = 6
const PATIENCE = 60_000
const IDLE = 30 * 60 * 1000
const MOST_WAITING = 40
const MOST_OPEN = 200
const MOST_FROM_ONE = 20
const MOST_SEATS = 10
const MOST_HANDLES = 256
const MOST_AT_ONCE = 64
const MOST_PENDING = 10_000
const MOST_LOAD = 256 * 1024 * 1024
const FULL = 8 * 1024 * 1024
const PAGE = 100
const LARGEST = 256 * 1024
const QUIET = 30_000

const status = (error: unknown): number =>
  error instanceof Refusal && error.status === 404
    ? STATUS_CODE.NO_SUCH_FILE
    : error instanceof Refusal && error.status === 403
      ? STATUS_CODE.PERMISSION_DENIED
      : STATUS_CODE.FAILURE

const attributes = (entry: Pick<DriveEntry, 'folder' | 'size' | 'changedAt'>, { uid, gid }: Config): Attributes => ({
  mode: entry.folder ? 0o40755 : 0o100644,
  uid,
  gid,
  size: entry.size,
  atime: Math.floor(entry.changedAt / 1000),
  mtime: Math.floor(entry.changedAt / 1000),
})

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function longName({ name, folder, size, changedAt }: DriveEntry): string {
  const at = new Date(changedAt)
  const two = (value: number) => String(value).padStart(2, '0')
  const time = at.getFullYear() === new Date().getFullYear() ? `${two(at.getHours())}:${two(at.getMinutes())}` : ` ${at.getFullYear()}`
  const day = `${MONTHS[at.getMonth()]} ${String(at.getDate()).padStart(2)}`
  return `${folder ? 'drwxr-xr-x' : '-rw-r--r--'} 1 headland headland ${String(size).padStart(12)} ${day} ${time} ${name}`
}

export function folderNames(servers: Pick<Server, 'id' | 'name'>[]): Map<string, string> {
  const names = new Map<string, string>()
  const taken = new Set<string>()
  for (const { id, name } of servers) {
    const plain = name.replace(/[/\\\0]/g, '-').trim()
    const free = plain && !/^\.+$/.test(plain) && !taken.has(plain.toLowerCase())
    const chosen = free ? plain : `${plain} (${id})`
    taken.add(chosen.toLowerCase())
    names.set(chosen, id)
  }
  return names
}

interface Folder {
  entries: DriveEntry[]
  sent: number
}
interface File {
  server: string
  path: string
  drive: Drive
  handle: string
  wrote: boolean
}

interface Guest {
  socket: Socket
  ip: string
  who: Who | null
}

const seatOf = (address: string | undefined, port: number | undefined) => `${address ?? ''}:${port ?? 0}`

export type SftpDoor = ReturnType<typeof createSftp>

export function createSftp({
  config,
  db,
  auth,
  audit,
  drives,
  nodes,
  fleet,
}: {
  config: Config
  db: Database
  auth: ReturnType<typeof createAuth>
  audit: Audit
  drives: Drives
  nodes: Nodes
  fleet: () => Promise<Server[]>
}) {
  const guests = new Map<string, Guest>()
  let door: NetServer | null = null
  let print = ''
  let problem: Text | null = null

  const hostKey = async (): Promise<string> => {
    const file = join(config.data, 'sftp.key')
    if (!existsSync(file)) {
      const { private: made } = ssh.utils.generateKeyPairSync('ed25519', { comment: 'headland' })
      await writeFile(file, made, { mode: 0o600 })
    }
    const text = await readFile(file, 'utf8')
    const parsed = ssh.utils.parseKey(text)
    if (parsed instanceof Error) throw parsed
    print = printOf(parsed.getPublicSSH())
    return text
  }

  const letIn = (client: Connection, guest: Guest) => {
    const { ip } = guest
    let tries = 0
    let passed: Who | null = null
    const welcome = (ctx: AuthContext, who: Who, doorKey: string | null) => {
      guest.who = who
      auth.seen(who.id, doorKey)
      ctx.accept()
    }
    const ask = (ctx: AuthContext & { method: 'keyboard-interactive' }, question: Text, echo = false) =>
      new Promise<string>((done) => ctx.prompt([{ prompt: `${inOwn(question)}: `, echo }], (answers) => done(answers[0] ?? '')))

    client.on('authentication', (ctx) => {
      const refuse = (left: AuthenticationType[] = passed ? ['keyboard-interactive'] : WAYS, partly = false) => ctx.reject(left, partly)
      const attempt = async () => {
        if (ctx.method === 'publickey') {
          const found = auth.byDoorKey(ctx.username, ctx.key.data)
          if (!found) return refuse()
          if (!ctx.signature || !ctx.blob) return ctx.accept()
          const key = ssh.utils.parseKey(Buffer.from(`${ctx.key.algo} ${ctx.key.data.toString('base64')}`))
          if (key instanceof Error || key.verify(ctx.blob, ctx.signature, ctx.hashAlgo) !== true) return refuse()
          return welcome(ctx, found.who, found.key)
        }
        if (ctx.method !== 'password' && ctx.method !== 'keyboard-interactive') return refuse()
        if (++tries > TRIES) return client.end()
        if (!passed) {
          const password = ctx.method === 'password' ? ctx.password : await ask(ctx, m`Passwort`)
          const { who, second } = await auth.knock(ctx.username, password, ip)
          if (!second) return welcome(ctx, who, null)
          passed = who
          if (ctx.method === 'password') return refuse(['keyboard-interactive'], true)
        }
        if (ctx.method !== 'keyboard-interactive' || ctx.username.toLowerCase() !== passed.name.toLowerCase()) return refuse()
        if (!auth.confirm(passed.id, await ask(ctx, m`Code aus deiner App`, true), ip)) return refuse()
        return welcome(ctx, passed, null)
      }
      attempt().catch(() => refuse())
    })
  }

  const serve = (sftp: SFTPWrapper, who: Who, { ip, socket }: Guest) => {
    const handles = new Map<number, Folder | File>()
    const changes = new Map<string, Set<string>>()
    let count = 0
    let quiet: NodeJS.Timeout | null = null
    let known: { at: number; servers: Server[]; names: Map<string, string> } | null = null

    const report = () => {
      if (quiet) clearTimeout(quiet)
      quiet = null
      for (const [server, paths] of changes) {
        const shown = [...paths].slice(0, 5).join(', ')
        const more = paths.size - 5
        audit.write({
          user: who.name,
          ip,
          server,
          action: m`Dateien über SFTP geändert`,
          detail: (more > 0 ? m`${shown} und ${more} weitere` : m`${shown}`) as Exclude<Text, string>,
        })
      }
      changes.clear()
    }
    const changed = (server: string, path: string) => {
      changes.set(server, (changes.get(server) ?? new Set()).add(path))
      if (quiet) clearTimeout(quiet)
      quiet = setTimeout(report, QUIET)
    }

    const servers = async () => {
      if (!known || known.at < Date.now() - 3000) {
        const list = (await fleet()).filter(({ id }) => {
          const access = auth.accessOf(who, id)
          return access !== null && may(access, 'files')
        })
        known = { at: Date.now(), servers: list, names: folderNames(list) }
      }
      return known
    }
    const resolve = async (path: string) => {
      const [, first, ...rest] = posix.resolve('/', path).split('/')
      if (!first) return null
      const id = (await servers()).names.get(first)
      const access = id ? auth.accessOf(who, id) : null
      if (!id || !access || !may(access, 'files')) throw new Refusal(404, m`Diesen Server gibt es hier nicht`)
      const link = nodes.holder(id)
      return { server: id, path: rest.join('/'), drive: link ? nodes.driveOf(link, id) : drives.on(id) }
    }
    const within = async (path: string) => {
      const found = await resolve(path)
      if (!found?.path) throw new Refusal(403, m`Der Hauptordner bleibt, wo er ist`)
      return found
    }
    const top = { folder: true, size: 0, changedAt: Date.now() }
    const look = async (path: string) => {
      const found = await resolve(path)
      return found ? found.drive.look(found.path) : top
    }
    const needRoom = () => {
      if (handles.size >= MOST_HANDLES) throw new Refusal(429, m`Es sind zu viele Dateien gleichzeitig geöffnet`)
    }
    const keep = (id: number, entry: Folder | File) => {
      const handle = Buffer.alloc(4)
      handle.writeUInt32BE(count)
      handles.set(count++, entry)
      sftp.handle(id, handle)
    }
    const entryOf = (handle: Buffer) => handles.get(handle.length === 4 ? handle.readUInt32BE() : -1)
    const fileOf = (handle: Buffer) => {
      const entry = entryOf(handle)
      if (!entry || !('drive' in entry)) throw new Refusal(404, m`Diese Datei ist nicht mehr geöffnet`)
      const access = auth.accessOf(who, entry.server)
      if (!access || !may(access, 'files')) throw new Refusal(403, m`Dafür fehlt dir das Recht`)
      return entry
    }

    const pending: (() => void)[] = []
    let busy = 0
    let load = 0
    const isFull = () => {
      const unsent = (sftp as unknown as { _buffer?: Buffer[] })._buffer
      return !socket.destroyed && (socket.writableLength > FULL || (unsent?.length ?? 0) > MOST_AT_ONCE)
    }
    const answer = (id: number, work: () => Promise<unknown>, weight = 0) => {
      load += weight
      if (pending.length >= MOST_PENDING || load > MOST_LOAD) return void socket.destroy()
      const begin = async () => {
        busy++
        try {
          while (isFull()) await sleep(20)
          await work()
        } catch (error) {
          sftp.status(id, status(error), inOwn(textOf(error)))
        } finally {
          busy--
          load -= weight
          pending.shift()?.()
        }
      }
      const start = () => void begin().catch(() => undefined)
      if (busy < MOST_AT_ONCE) start()
      else pending.push(start)
    }
    const done = (id: number) => sftp.status(id, STATUS_CODE.OK)
    const stamp = async (path: string, sent: Partial<Attributes>) => {
      if (sent.size === undefined && sent.mtime === undefined) return
      const { drive, path: inside, server } = await within(path)
      await drive.stamp(inside, sent.mtime === undefined ? null : sent.mtime * 1000, sent.size ?? null)
      if (sent.size !== undefined) changed(server, inside)
    }

    sftp.on('REALPATH', (id: number, path: string) => {
      const filename = posix.resolve('/', path)
      sftp.name(id, [{ filename, longname: filename, attrs: attributes(top, config) }])
    })
    for (const event of ['STAT', 'LSTAT'])
      sftp.on(event, (id: number, path: string) => answer(id, async () => sftp.attrs(id, attributes(await look(path), config))))
    sftp.on('FSTAT', (id: number, handle: Buffer) =>
      answer(id, async () => {
        const entry = entryOf(handle)
        sftp.attrs(id, attributes(entry && 'entries' in entry ? top : await fileOf(handle).drive.inspect(fileOf(handle).handle), config))
      }),
    )
    sftp.on('OPENDIR', (id: number, path: string) =>
      answer(id, async () => {
        needRoom()
        const found = await resolve(path)
        const entries = found
          ? await found.drive.list(found.path)
          : [...(await servers()).names.keys()].map((name) => ({ name, folder: true, size: 0, changedAt: top.changedAt }))
        keep(id, { entries, sent: 0 })
      }),
    )
    sftp.on('READDIR', (id: number, handle: Buffer) =>
      answer(id, async () => {
        const entry = entryOf(handle)
        if (!entry || !('entries' in entry)) throw new Refusal(404, m`Diesen Ordner gibt es nicht mehr`)
        const part = entry.entries.slice(entry.sent, entry.sent + PAGE)
        entry.sent += part.length
        if (part.length === 0) return sftp.status(id, STATUS_CODE.EOF)
        sftp.name(
          id,
          part.map((item) => ({ filename: item.name, longname: longName(item), attrs: attributes(item, config) })),
        )
      }),
    )
    sftp.on('OPEN', (id: number, path: string, flags: number) =>
      answer(id, async () => {
        needRoom()
        const write = (flags & OPEN_MODE.WRITE) !== 0
        const { drive, path: inside, server } = await within(path)
        const handle = await drive.open(inside, {
          read: (flags & OPEN_MODE.READ) !== 0 || !write,
          write,
          append: (flags & OPEN_MODE.APPEND) !== 0,
          create: (flags & OPEN_MODE.CREAT) !== 0,
          empty: (flags & OPEN_MODE.TRUNC) !== 0,
          sole: (flags & OPEN_MODE.EXCL) !== 0,
        })
        keep(id, { server, path: inside, drive, handle, wrote: (flags & (OPEN_MODE.CREAT | OPEN_MODE.TRUNC)) !== 0 })
      }),
    )
    sftp.on('READ', (id: number, handle: Buffer, at: number, length: number) =>
      answer(id, async () => {
        const file = fileOf(handle)
        const data = await file.drive.read(file.handle, at, Math.min(length, LARGEST))
        if (data.length === 0) sftp.status(id, STATUS_CODE.EOF)
        else sftp.data(id, data)
      }),
    )
    sftp.on('WRITE', (id: number, handle: Buffer, at: number, data: Buffer) =>
      answer(
        id,
        async () => {
          const file = fileOf(handle)
          file.wrote = true
          await file.drive.write(file.handle, at, data)
          done(id)
        },
        data.length,
      ),
    )
    sftp.on('CLOSE', (id: number, handle: Buffer) =>
      answer(id, async () => {
        const entry = entryOf(handle)
        if (entry) handles.delete(handle.readUInt32BE())
        if (entry && 'drive' in entry) {
          await entry.drive.close(entry.handle)
          if (entry.wrote) changed(entry.server, entry.path)
        }
        done(id)
      }),
    )
    sftp.on('SETSTAT', (id: number, path: string, sent: Partial<Attributes>) =>
      answer(id, async () => {
        await stamp(path, sent)
        done(id)
      }),
    )
    sftp.on('FSETSTAT', (id: number, handle: Buffer, sent: Partial<Attributes>) =>
      answer(id, async () => {
        const { drive, path } = fileOf(handle)
        if (sent.mtime !== undefined || sent.size !== undefined)
          await drive.stamp(path, sent.mtime === undefined ? null : sent.mtime * 1000, sent.size ?? null)
        done(id)
      }),
    )
    sftp.on('MKDIR', (id: number, path: string) =>
      answer(id, async () => {
        const { drive, path: inside, server } = await within(path)
        await drive.folder(inside)
        changed(server, inside)
        done(id)
      }),
    )
    for (const [event, folder] of [
      ['REMOVE', false],
      ['RMDIR', true],
    ] as const)
      sftp.on(event, (id: number, path: string) =>
        answer(id, async () => {
          const { drive, path: inside, server } = await within(path)
          await drive.remove(inside, folder)
          changed(server, inside)
          done(id)
        }),
      )
    sftp.on('RENAME', (id: number, path: string, target: string) =>
      answer(id, async () => {
        const [from, to] = [await within(path), await within(target)]
        if (from.server !== to.server) throw new Refusal(409, m`Zwischen zwei Servern geht nur Kopieren`)
        await from.drive.move(from.path, to.path, false)
        changed(to.server, to.path)
        done(id)
      }),
    )
    for (const event of ['READLINK', 'SYMLINK', 'EXTENDED'])
      sftp.on(event, (id: number) => sftp.status(id, STATUS_CODE.OP_UNSUPPORTED, inOwn(m`Verknüpfungen gehen hier nicht`)))

    const leave = () => {
      pending.length = 0
      report()
      for (const entry of handles.values()) if ('drive' in entry) entry.drive.close(entry.handle).catch(() => undefined)
      handles.clear()
    }
    sftp.on('end', () => {
      leave()
      sftp.end()
    })
    return leave
  }

  const receive = (client: Connection, guest: Guest) => {
    const leaving: (() => void)[] = []
    letIn(client, guest)
    client.on('error', () => undefined)
    client.on('ready', () => {
      const { who, ip } = guest
      if (!who) return client.end()
      let seats = 0
      audit.write({ user: who.name, ip, server: null, action: m`Mit SFTP angemeldet`, detail: '' })
      client.on('session', (accept, refuse) => {
        if (++seats > MOST_SEATS) return void refuse()
        accept().once('sftp', (open) => leaving.push(serve(open(), who, guest)))
      })
    })
    client.on('close', () => {
      for (const leave of leaving) leave()
    })
  }

  const open = async () => {
    if (door) return
    const inner = new ssh.Server({ hostKeys: [await hostKey()], ident: 'Headland', algorithms: { cipher: [...CIPHERS] } })
    inner.on('connection', (client, info) => {
      const guest = guests.get(seatOf(info.ip, info.port))
      if (guest) receive(client, guest)
      else client.end()
    })
    const net = createServer({ noDelay: true, keepAlive: true }, (socket) => {
      const seat = seatOf(socket.remoteAddress, socket.remotePort)
      const ip = (socket.remoteAddress ?? '').replace(/^::ffff:/, '')
      const waitingHere = [...guests.values()].filter(({ who }) => !who)
      const fromOne = waitingHere.filter((guest) => guest.ip === ip).length
      if (guests.size >= MOST_OPEN || waitingHere.length >= MOST_WAITING || fromOne >= MOST_FROM_ONE) return socket.destroy()
      const guest: Guest = { socket, ip, who: null }
      guests.set(seat, guest)
      const waiting = setTimeout(() => guest.who ?? socket.destroy(), PATIENCE)
      socket.setTimeout(IDLE, () => socket.destroy())
      socket.on('error', () => undefined)
      socket.on('close', () => {
        clearTimeout(waiting)
        guests.delete(seat)
      })
      inner.injectSocket(socket)
    })
    await new Promise<void>((ready, fail) => {
      net.once('error', fail)
      net.listen(config.sftpPort, config.host, ready)
    })
    net.on('error', (error) => console.error('SFTP:', error.message))
    door = net
  }
  const shut = async () => {
    if (!door) return
    const net = door
    door = null
    for (const { socket } of guests.values()) socket.destroy()
    await new Promise<void>((done) => net.close(() => done()))
  }
  const wanted = () => db.readSetting<boolean>('sftp') === true
  const settle = async () => {
    problem = null
    if (!wanted()) return shut()
    await open().catch((error: unknown) => {
      problem =
        (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
          ? m`Port ${String(config.sftpPort)} ist schon belegt. Nimm mit SFTP_PORT einen anderen.`
          : textOf(error)
    })
  }

  return {
    state: (): Sftp => ({
      on: wanted(),
      port: door ? (door.address() as AddressInfo).port : config.sftpPort,
      print: door ? print : '',
      problem,
    }),
    open: settle,
    async turn(on: boolean) {
      db.writeSetting('sftp', on)
      await settle()
    },
    drop(user: string) {
      for (const { who, socket } of guests.values()) if (who?.id === user) socket.destroy()
    },
    close: shut,
  }
}
