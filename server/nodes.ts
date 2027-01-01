import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { Agent, request } from 'node:https'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { WebSocketLike } from '@hono/node-server'
import { WebSocket, type RawData } from 'ws'
import { z } from 'zod'
import { m, type Text } from '../shared/speech.ts'
import { SOFTWARE } from '../shared/software.ts'
import {
  NOTIFY_EVENT,
  SERVER_STATE,
  STOPPED,
  type ErrorBody,
  type Host,
  type Job,
  type NodeHello,
  type NodeInfo,
  type NodeOrders,
  type NotifyEvent,
  type Server,
  type ServerState,
} from '../shared/types.ts'
import type { Access } from '../shared/rights.ts'
import type { Who } from './auth.ts'
import type { Database } from './db.ts'
import type { Drive, DriveAct } from './drive.ts'
import { missing, Refusal, textOf } from './errors.ts'
import type { Live } from './live.ts'
import { sameTicket, ticketOf } from './parcel.ts'
import type { Told } from './push.ts'
import { spoken } from './runtime.ts'
import { clientWire, newSecret, NOTES, SYSTEM, WHO, wrap } from './wire.ts'

const FIRST_DELAY = 1000
const LAST_DELAY = 15_000
const SILENCE = 60_000
const PULSE = 15_000
const FRESH = 1500
const PATIENCE = 4000
const FULL = 4 * 1024 * 1024
const KEEP_JOBS = 60
const LONGEST_HEAD = 256 * 1024
const LONGEST_ANSWER = 64 * 1024 * 1024
const MOST_NOTES = 50
const HARMLESS = /^(?:application\/(?:json|octet-stream)|image\/(?:png|jpeg|gif|webp)|text\/(?:plain|calendar))(?:\s*;|$)/i
const ABOUT_ITSELF = new Set<NotifyEvent>(['resources', 'update', 'backup'])

const ID = /^[a-z0-9]{8}$/
const words = z.string().max(4000)
const number = z.number()
const maybe = number.nullable().catch(null)
const choice = <T extends string>(names: readonly T[]) => z.custom<T>((value) => names.includes(value as T))
const serverShape = z.looseObject({
  id: z.string().regex(ID),
  name: words,
  software: z.enum(SOFTWARE),
  version: words,
  loader: words.nullable().catch(null),
  state: choice(Object.keys(SERVER_STATE) as ServerState[]),
  port: number.int().min(1).max(65535),
  memory: number.min(0),
  group: words.nullable().catch(null),
  held: z.enum(['locked', 'paused']).nullable().catch(null),
  online: z.array(words).max(10_000),
  slots: number.catch(0),
  cpu: maybe,
  used: maybe,
  tick: maybe,
  startedAt: maybe,
  proxy: words.nullable().catch(null),
  pack: words.nullable().catch(null),
  task: spoken.nullable().catch(null),
  listed: z.enum(['no', 'count', 'names']).catch('no'),
  page: words.nullable().catch(null),
})
const hostShape = z.looseObject({
  cpus: number,
  cpu: maybe,
  uptime: number,
  system: words,
  memory: number,
  used: number,
  reserved: number,
  disk: number,
  diskUsed: number,
  docker: words.nullable().catch(null),
  problem: spoken.nullable().catch(null),
  address: words.nullable().catch(null),
})
const helloShape = z.object({
  version: z.string().max(40),
  host: hostShape,
  hooks: z.record(z.string(), spoken.nullable()).catch({}),
})
const jobShape = z.looseObject({
  id: z.string().min(1).max(60),
  server: z.string().regex(ID).nullable(),
  title: spoken,
  state: z.enum(['running', 'done', 'failed']),
  quiet: z.boolean().catch(false),
  step: spoken,
  progress: maybe,
  startedAt: number,
  endedAt: maybe,
  error: spoken.nullable().catch(null),
})
const toldShape = z.object({
  event: choice(Object.keys(NOTIFY_EVENT) as NotifyEvent[]),
  server: z.object({ id: z.string().regex(ID), name: words }).nullable(),
  title: words,
  text: words,
  player: words.nullish(),
  face: words.nullish(),
  ref: words.nullish(),
})
const noteShape = z.object({ action: spoken, detail: spoken, server: z.string().regex(ID).nullable() })
const refusalShape = z.object({
  text: spoken.optional().catch(undefined),
  fields: z.record(z.string(), spoken).optional().catch(undefined),
})
const frameShape = z.looseObject({ ch: z.string(), d: z.array(z.unknown()).optional(), first: z.unknown().optional() })

const parsed = <T>(shape: z.ZodType<T>, text: string): T | null => {
  try {
    return shape.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}
const sound = <T>(shape: z.ZodType<T>, list: readonly unknown[]): T[] => list.flatMap((item) => shape.safeParse(item).data ?? [])

interface Row {
  id: string
  name: string
  address: string
  port: number
  players: string
  secret: string
  created_at: number
  place: string
  open: number
  paused: number
  cap: number
}

export interface NodeInput {
  name: string
  address: string
  port: number
  players: string
  place: string
  open: boolean
  paused: boolean
  cap: number
}

export interface Link {
  row: Row
  agent: Agent
  socket: WebSocket | null
  up: boolean
  closed: boolean
  problem: Text | null
  version: string | null
  host: Host | null
  hooks: Record<string, Text | null>
  servers: Map<string, Server>
  freshAt: number
  jobs: Map<string, Job>
  delay: number
  timer: NodeJS.Timeout | null
}

interface Call {
  who?: Who
  body?: Readable | string | null
  headers?: Record<string, string>
  signal?: AbortSignal
}

export type Nodes = ReturnType<typeof createNodes>

const idle = (server: Server): Server => ({
  ...server,
  state: 'away',
  online: [],
  cpu: null,
  used: null,
  tick: null,
  startedAt: null,
  task: null,
})

function explain(error: unknown): Text {
  const { code = '', message = '' } = error as NodeJS.ErrnoException
  if (code === 'ECONNREFUSED') return m`Unter dieser Adresse antwortet nichts`
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return m`Diese Adresse gibt es nicht`
  if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || /timed out/i.test(message))
    return m`Der Rechner antwortet nicht`
  if (/wrong version number|packet length too long|http request/i.test(message)) return m`Dort läuft kein Node von Headland`
  if (/alert|decrypt|mac|handshake|psk/i.test(message)) return m`Der Schlüssel passt nicht`
  return textOf(error)
}

export function createNodes({
  db,
  live,
  orders,
  taken,
}: {
  db: Database
  live: Live
  orders: () => Omit<NodeOrders, 'name' | 'address'>
  taken: (server: string) => boolean
}) {
  const links = new Map<string, Link>()
  const risen = new Set<(id: string) => void>()
  const hearers = new Set<(told: Told) => void>()
  const missed = new Map<string, NodeJS.Timeout | 'told'>()
  let turned: (name: string, up: boolean, problem: Text | null) => void = () => undefined

  const hostOf = ({ address }: Row) => (address.includes(':') ? `[${address}]` : address)
  const agentFor = ({ secret }: Row) => new Agent({ keepAlive: true, maxSockets: 48, ...clientWire(secret) })
  const linkOf = (row: Row): Link => ({
    row,
    agent: agentFor(row),
    socket: null,
    up: false,
    closed: false,
    problem: null,
    version: null,
    host: null,
    hooks: {},
    servers: new Map(
      db
        .all<{ server_id: string; record: string }>('SELECT server_id, record FROM remote WHERE node_id = ?', row.id)
        .map((entry) => [entry.server_id, JSON.parse(entry.record) as Server]),
    ),
    freshAt: 0,
    jobs: new Map(),
    delay: FIRST_DELAY,
    timer: null,
  })
  const find = (id: string) => {
    const link = links.get(id)
    if (!link) throw missing(m`Diesen Node`)
    return link
  }
  const keeperOf = (server: string) => [...links.values()].find(({ servers }) => servers.has(server)) ?? null
  const holder = (server: string) => (taken(server) ? null : keeperOf(server))
  const mayClaim = (link: Link, server: string) => !taken(server) && (keeperOf(server) ?? link) === link
  const away = ({ row }: Link) => new Refusal(503, m`${row.name} ist gerade nicht erreichbar`)

  const receive = (link: Link, answer: IncomingMessage) => {
    const { headers } = answer
    const notes = headers[NOTES]
    if (headers['content-type'] && !HARMLESS.test(headers['content-type'])) headers['content-type'] = 'application/octet-stream'
    if (notes === undefined) return answer
    const list = parsed(z.array(z.unknown()).max(MOST_NOTES), Buffer.from(String(notes), 'base64url').toString('utf8')) ?? []
    headers[NOTES] = wrap(sound(noteShape, list).filter(({ server }) => server === null || mayClaim(link, server)))
    return answer
  }
  const call = (link: Link, method: string, path: string, { who = SYSTEM, body, headers, signal }: Call = {}) =>
    new Promise<IncomingMessage>((done, fail) => {
      const asked = request(
        {
          host: link.row.address,
          port: link.row.port,
          agent: link.agent,
          method,
          path: `/api/${path}`,
          maxHeaderSize: LONGEST_HEAD,
          headers: { ...headers, [WHO]: wrap(who), ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
          ...(signal ? { signal } : {}),
        },
        (answer) => done(receive(link, answer)),
      )
      asked.on('error', () => fail(signal?.aborted ? signal.reason : away(link)))
      if (body && typeof body !== 'string') pipeline(body, asked).catch(() => asked.destroy())
      else asked.end(body ?? undefined)
    })

  const bytes = async (link: Link, method: string, path: string, sent: Call = {}): Promise<Buffer> => {
    const answer = await call(link, method, path, sent)
    const parts: Buffer[] = []
    let size = 0
    for await (const part of answer) {
      size += (part as Buffer).length
      if (size > LONGEST_ANSWER) throw new Refusal(413, m`Das ist zu viel auf einmal`)
      parts.push(part as Buffer)
    }
    const all = Buffer.concat(parts)
    const status = answer.statusCode ?? 502
    if (status < 400) return all
    const { text: reason, fields } = (parsed(refusalShape, all.toString('utf8')) ?? {}) as Partial<ErrorBody>
    throw new Refusal(status as Refusal['status'], reason ?? m`${link.row.name} antwortet mit ${status}`, fields)
  }
  const json = async <T>(
    link: Link,
    method: string,
    path: string,
    value?: unknown,
    { stream, ...rest }: Omit<Call, 'body'> & { stream?: Readable } = {},
  ): Promise<T> => {
    const text = (
      await bytes(link, method, path, { ...rest, body: stream ?? (value === undefined ? null : JSON.stringify(value)) })
    ).toString('utf8')
    return (text ? JSON.parse(text) : null) as T
  }

  const driveOf = (link: Link, server: string): Drive => {
    const act = (name: DriveAct, values: unknown[], body?: Buffer) =>
      bytes(link, 'POST', `node/drive/${server}/${name}?values=${encodeURIComponent(JSON.stringify(values))}`, {
        body: body ? Readable.from([body], { objectMode: false }) : null,
      })
    const told = async <T>(name: DriveAct, ...values: unknown[]) => JSON.parse((await act(name, values)).toString('utf8')) as T
    return {
      list: (path) => told('list', path),
      look: (path) => told('look', path),
      open: (path, wish) => told('open', path, wish),
      inspect: (handle) => told('inspect', handle),
      read: (handle, at, length) => act('read', [handle, at, length]),
      write: async (handle, at, data) => void (await act('write', [handle, at], data)),
      close: (handle) => told('close', handle),
      stamp: (path, changedAt, size) => told('stamp', path, changedAt, size),
      folder: (path) => told('folder', path),
      remove: (path, folder) => told('remove', path, folder),
      move: (path, to, over) => told('move', path, to, over),
    }
  }

  const keep = (link: Link, given: Server[]) => {
    const before = link.servers
    const list = (Array.isArray(given) ? sound(serverShape, given) : []).filter(({ id }) => mayClaim(link, id)) as unknown as Server[]
    link.servers = new Map(list.map((server) => [server.id, server]))
    link.freshAt = Date.now()
    const { id } = link.row
    db.tx(() => {
      for (const known of before.keys())
        if (!link.servers.has(known)) db.run('DELETE FROM remote WHERE server_id = ? AND node_id = ?', known, id)
      for (const server of list) {
        const known = before.get(server.id)
        const record = JSON.stringify(idle(server))
        if (known && JSON.stringify(idle(known)) === record) continue
        db.run('INSERT OR REPLACE INTO remote (server_id, node_id, record) VALUES (?, ?, ?)', server.id, id, record)
      }
    })
  }
  const refresh = async (link: Link) =>
    keep(link, await json<Server[]>(link, 'GET', 'servers', undefined, { signal: AbortSignal.timeout(PATIENCE) }))
  const fresh = async () => {
    await Promise.all(
      [...links.values()]
        .filter(({ up, freshAt }) => up && Date.now() - freshAt > FRESH)
        .map((link) => refresh(link).catch(() => undefined)),
    )
  }

  const push = (link: Link) =>
    json(link, 'PUT', 'node/settings', {
      ...orders(),
      name: link.row.name,
      address: link.row.players || link.row.address,
    } satisfies NodeOrders)

  const tellJob = (link: Link, job: Job) => {
    link.jobs.set(job.id, job)
    for (const old of [...link.jobs.values()].filter(({ state }) => state !== 'running').slice(0, -KEEP_JOBS)) link.jobs.delete(old.id)
    live.publish('jobs', job)
  }

  const take = (link: Link, data: RawData) => {
    const frame = parsed(frameShape, String(data))
    if (!frame) return
    const { ch, d = [], first } = frame
    if (ch === 'jobs') {
      for (const job of sound(jobShape, Array.isArray(first) ? first : d))
        if (job.server === null || mayClaim(link, job.server)) tellJob(link, job as unknown as Job)
      return
    }
    if (ch === 'told') {
      for (const told of sound(toldShape, d) as Told[])
        if (told.server ? mayClaim(link, told.server.id) : ABOUT_ITSELF.has(told.event)) for (const listener of hearers) listener(told)
      return
    }
    for (const area of d) {
      if (typeof area !== 'string' || area.length > 200) continue
      if (area === 'servers' || /^servers\/\w+$/.test(area)) link.freshAt = 0
      live.changed(area)
    }
  }

  const announce = (link: Link) => live.changed('servers', 'nodes', 'host', ...[...link.servers.keys()].map((id) => `servers/${id}`))

  const lost = (link: Link) => {
    link.socket = null
    if (link.closed) return
    const was = link.up
    link.up = false
    for (const job of link.jobs.values()) if (job.state === 'running') live.publish('jobs', { ...job, state: 'failed', error: STOPPED })
    link.jobs.clear()
    link.timer = setTimeout(() => connect(link), link.delay)
    link.delay = Math.min(LAST_DELAY, link.delay * 1.7)
    if (was) announce(link)
    else live.changed('nodes')
    if (!was || missed.has(link.row.id)) return
    const timer = setTimeout(() => {
      missed.set(link.row.id, 'told')
      turned(link.row.name, false, link.problem)
    }, SILENCE)
    timer.unref()
    missed.set(link.row.id, timer)
  }
  const found = ({ row }: Link) => {
    const timer = missed.get(row.id)
    missed.delete(row.id)
    if (timer === 'told') turned(row.name, true, null)
    else clearTimeout(timer)
  }

  const meet = async (link: Link, signal?: AbortSignal) => {
    const { data } = helloShape.safeParse(await json<NodeHello>(link, 'GET', 'node', undefined, signal ? { signal } : {}))
    if (!data) throw new Refusal(502, m`Dort läuft kein Node von Headland`)
    Object.assign(link, data)
  }

  const greet = async (link: Link, socket: WebSocket) => {
    await meet(link)
    if (link.closed) return
    await push(link)
    await refresh(link)
    if (link.closed || link.socket !== socket) return
    link.up = true
    link.problem = null
    link.delay = FIRST_DELAY
    found(link)
    announce(link)
    for (const listener of risen) listener(link.row.id)
  }

  function connect(link: Link) {
    if (link.closed) return
    link.timer = null
    const { row } = link
    if (!URL.canParse(`wss://${hostOf(row)}:${row.port}`)) {
      link.problem = m`Diese Adresse gibt es nicht`
      return live.changed('nodes')
    }
    const socket = new WebSocket(`wss://${hostOf(row)}:${row.port}/api/live`, {
      ...clientWire(row.secret),
      headers: { [WHO]: wrap(SYSTEM) },
      handshakeTimeout: PATIENCE,
    })
    link.socket = socket
    let answered = true
    const pulse = setInterval(() => {
      if (!answered) return socket.terminate()
      answered = false
      socket.ping()
    }, PULSE)
    pulse.unref()
    socket.on('pong', () => (answered = true))
    socket.on('message', (data) => take(link, data))
    socket.on('error', (error) => (link.problem = explain(error)))
    socket.on('open', () => {
      for (const channel of ['jobs', 'changed', 'told']) socket.send(JSON.stringify({ sub: channel }))
      greet(link, socket).catch((error: unknown) => {
        link.problem = textOf(error)
        socket.terminate()
      })
    })
    socket.on('close', () => {
      clearInterval(pulse)
      if (link.socket === socket) lost(link)
    })
  }

  const shut = (link: Link) => {
    link.closed = true
    if (link.timer) clearTimeout(link.timer)
    const timer = missed.get(link.row.id)
    if (timer !== 'told') clearTimeout(timer)
    missed.delete(link.row.id)
    link.socket?.terminate()
    link.agent.destroy()
  }

  const watcher = setInterval(() => {
    for (const link of links.values()) if (link.up) meet(link, AbortSignal.timeout(PATIENCE)).catch(() => undefined)
  }, 30_000)
  watcher.unref()

  const describe = (link: Link, server: Server, access: Access): Server => ({
    ...(link.up ? server : idle(server)),
    ...access,
    held: server.held ?? (link.row.paused ? 'paused' : null),
    node: { id: link.row.id, name: link.row.name },
    address: link.row.players || link.row.address,
  })
  const inform = ({ row, up, problem, version, servers, host }: Link): NodeInfo => ({
    id: row.id,
    name: row.name,
    address: row.address,
    port: row.port,
    players: row.players,
    place: row.place,
    open: row.open === 1,
    paused: row.paused === 1,
    cap: row.cap,
    up,
    problem: up ? null : problem,
    version,
    servers: servers.size,
    host: up ? host : null,
  })
  const checkName = (name: string, except: string | null) => {
    if ([...links.values()].some(({ row }) => row.id !== except && row.name.toLowerCase() === name.toLowerCase()))
      throw new Refusal(409, m`Den Namen gibt es schon`, { name: m`Den Namen gibt es schon` })
  }

  return {
    call,
    json,
    driveOf,
    find,
    fresh,
    refresh,
    holder,
    describe,
    list: () => [...links.values()].map(inform),
    up: () => [...links.values()].filter(({ up }) => up),
    has: (server: string) => holder(server) !== null,
    nameOf: (server: string) => holder(server)?.servers.get(server)?.name ?? null,
    servers: () => [...links.values()].flatMap((link) => [...link.servers.values()].map((server) => ({ link, server }))),
    jobs: () => [...links.values()].flatMap(({ jobs }) => [...jobs.values()]),
    jobHolder: (job: string) => [...links.values()].find(({ jobs }) => jobs.has(job)) ?? null,
    onTold: (work: (told: Told) => void) => void hearers.add(work),
    onTurn: (work: typeof turned) => void (turned = work),
    hookProblem: (hook: string) => [...links.values()].map(({ hooks }) => hooks[hook]).find(Boolean) ?? null,

    open() {
      for (const row of db.all<Row>('SELECT * FROM nodes ORDER BY name')) {
        const link = linkOf(row)
        links.set(row.id, link)
        connect(link)
      }
    },
    add(input: NodeInput) {
      checkName(input.name, null)
      const row: Row = {
        ...input,
        open: input.open ? 1 : 0,
        paused: input.paused ? 1 : 0,
        id: randomUUID(),
        secret: newSecret(),
        created_at: Date.now(),
      }
      db.run(
        'INSERT INTO nodes (id, name, address, port, players, secret, created_at, place, open, paused, cap) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        row.id,
        row.name,
        row.address,
        row.port,
        row.players,
        row.secret,
        row.created_at,
        row.place,
        row.open,
        row.paused,
        row.cap,
      )
      const link = linkOf(row)
      links.set(row.id, link)
      connect(link)
      live.changed('nodes')
      return { id: row.id, secret: row.secret }
    },
    knows: (ticket: string) => [...links.values()].some(({ row }) => sameTicket(ticketOf(row.secret), ticket)),
    change(id: string, input: Partial<NodeInput> & { secret?: string }) {
      const before = find(id)
      if (input.name) checkName(input.name, id)
      const { open = before.row.open === 1, paused = before.row.paused === 1, ...rest } = input
      const row: Row = { ...before.row, ...rest, open: open ? 1 : 0, paused: paused ? 1 : 0 }
      db.run(
        'UPDATE nodes SET name = ?, address = ?, port = ?, players = ?, secret = ?, place = ?, open = ?, paused = ?, cap = ? WHERE id = ?',
        row.name,
        row.address,
        row.port,
        row.players,
        row.secret,
        row.place,
        row.open,
        row.paused,
        row.cap,
        id,
      )
      if ((['address', 'port', 'secret'] as const).every((key) => row[key] === before.row[key])) {
        before.row = row
        if (before.up) push(before).catch(() => undefined)
        return announce(before)
      }
      shut(before)
      const link = linkOf(row)
      links.set(id, link)
      connect(link)
      announce(link)
    },
    renew(id: string) {
      const secret = newSecret()
      this.change(id, { secret })
      return secret
    },
    remove(id: string) {
      const link = find(id)
      shut(link)
      links.delete(id)
      db.tx(() => {
        for (const server of link.servers.keys())
          for (const table of ['access', 'keys']) db.run(`DELETE FROM ${table} WHERE server_id = ?`, server)
        db.run('DELETE FROM nodes WHERE id = ?', id)
      })
      announce(link)
    },
    adopt(link: Link, server: Server) {
      keep(link, [...link.servers.values()].filter(({ id }) => id !== server.id).concat(server))
      link.freshAt = 0
      live.changed('servers', `servers/${server.id}`)
    },
    release(server: string) {
      const link = keeperOf(server)
      if (link)
        keep(
          link,
          [...link.servers.values()].filter(({ id }) => id !== server),
        )
    },
    forget(server: string) {
      this.release(server)
      for (const table of ['access', 'keys']) db.run(`DELETE FROM ${table} WHERE server_id = ?`, server)
      live.changed('servers')
    },
    pushAll() {
      for (const link of links.values()) if (link.up) push(link).catch(() => undefined)
    },

    relay(browser: WebSocketLike & { bufferedAmount?: number }) {
      const lines = new Map<string, { socket: WebSocket | null; channels: Set<string> }>()
      let ended = false
      const open = (id: string) => {
        const line = lines.get(id)
        const link = links.get(id)
        if (ended || !line || !link?.up || line.socket || line.channels.size === 0) return
        const socket = new WebSocket(`wss://${hostOf(link.row)}:${link.row.port}/api/live`, {
          ...clientWire(link.row.secret),
          headers: { [WHO]: wrap(SYSTEM) },
          handshakeTimeout: PATIENCE,
        })
        line.socket = socket
        socket.on('open', () => {
          for (const channel of line.channels) socket.send(JSON.stringify({ sub: channel }))
        })
        socket.on('message', (data) => {
          const channel = /^\{"ch":"([\w:]{1,80})"/.exec(String(data).slice(0, 100))?.[1]
          if (browser.readyState !== 1 || !channel || !line.channels.has(channel)) return
          if ((browser.bufferedAmount ?? 0) > FULL) return browser.close(1013, 'zu langsam')
          browser.send(String(data))
        })
        socket.on('error', () => undefined)
        socket.on('close', () => {
          line.socket = null
          setTimeout(() => open(id), FIRST_DELAY).unref()
        })
      }
      risen.add(open)
      return {
        message(link: Link, call: { sub?: string; unsub?: string }) {
          const { id } = link.row
          const line = lines.get(id) ?? { socket: null, channels: new Set<string>() }
          lines.set(id, line)
          if (call.sub !== undefined) line.channels.add(call.sub)
          if (call.unsub !== undefined) line.channels.delete(call.unsub)
          if (line.socket?.readyState === WebSocket.OPEN) line.socket.send(JSON.stringify(call))
          else open(id)
        },
        close() {
          ended = true
          risen.delete(open)
          for (const { socket } of lines.values()) socket?.terminate()
        },
      }
    },
    close() {
      clearInterval(watcher)
      for (const link of links.values()) shut(link)
    },
  }
}
