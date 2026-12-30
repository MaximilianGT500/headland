import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { Agent, request } from 'node:https'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { WebSocketLike } from '@hono/node-server'
import { WebSocket, type RawData } from 'ws'
import { m, type Text } from '../shared/speech.ts'
import {
  STOPPED,
  type ErrorBody,
  type Host,
  type Job,
  type NodeHello,
  type NodeInfo,
  type NodeOrders,
  type Server,
} from '../shared/types.ts'
import type { Access } from '../shared/rights.ts'
import type { Who } from './auth.ts'
import type { Database } from './db.ts'
import type { Drive, DriveAct } from './drive.ts'
import { missing, Refusal, textOf } from './errors.ts'
import type { Live } from './live.ts'
import { sameTicket, ticketOf } from './parcel.ts'
import type { Told } from './push.ts'
import { clientWire, newSecret, SYSTEM, WHO, wrap } from './wire.ts'

const FIRST_DELAY = 1000
const LAST_DELAY = 15_000
const SILENCE = 60_000
const PULSE = 15_000
const FRESH = 1500
const PATIENCE = 4000
const FULL = 4 * 1024 * 1024
const KEEP_JOBS = 60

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

export function createNodes({ db, live, orders }: { db: Database; live: Live; orders: () => Omit<NodeOrders, 'name' | 'address'> }) {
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
  const holder = (server: string) => [...links.values()].find(({ servers }) => servers.has(server)) ?? null
  const away = ({ row }: Link) => new Refusal(503, m`${row.name} ist gerade nicht erreichbar`)

  const call = (link: Link, method: string, path: string, { who = SYSTEM, body, headers, signal }: Call = {}) =>
    new Promise<IncomingMessage>((done, fail) => {
      const asked = request(
        {
          host: link.row.address,
          port: link.row.port,
          agent: link.agent,
          method,
          path: `/api/${path}`,
          headers: { ...headers, [WHO]: wrap(who), ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
          ...(signal ? { signal } : {}),
        },
        done,
      )
      asked.on('error', () => fail(signal?.aborted ? signal.reason : away(link)))
      if (body && typeof body !== 'string') pipeline(body, asked).catch(() => asked.destroy())
      else asked.end(body ?? undefined)
    })

  const bytes = async (link: Link, method: string, path: string, sent: Call = {}): Promise<Buffer> => {
    const answer = await call(link, method, path, sent)
    const parts: Buffer[] = []
    for await (const part of answer) parts.push(part as Buffer)
    const all = Buffer.concat(parts)
    const status = answer.statusCode ?? 502
    if (status < 400) return all
    const text = all.toString('utf8')
    const { text: reason, fields } = (text.startsWith('{') ? JSON.parse(text) : {}) as Partial<ErrorBody>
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

  const keep = (link: Link, list: Server[]) => {
    const before = link.servers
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
    const { ch, d, first } = JSON.parse(String(data)) as { ch: string; d?: unknown[]; first?: unknown[] }
    if (ch === 'jobs') {
      for (const job of (first ?? d ?? []) as Job[]) tellJob(link, job)
      return
    }
    if (ch === 'told') {
      for (const told of (d ?? []) as Told[]) for (const listener of hearers) listener(told)
      return
    }
    for (const area of (d ?? []) as string[]) {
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

  const greet = async (link: Link) => {
    const { version, host, hooks } = await json<NodeHello>(link, 'GET', 'node')
    Object.assign(link, { version, host, hooks })
    await push(link)
    await refresh(link)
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
      greet(link).catch((error: unknown) => {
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
    for (const link of links.values())
      if (link.up)
        json<NodeHello>(link, 'GET', 'node', undefined, { signal: AbortSignal.timeout(PATIENCE) }).then(
          ({ version, host, hooks }) => Object.assign(link, { version, host, hooks }),
          () => undefined,
        )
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
      const link = holder(server)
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
          if (browser.readyState !== 1) return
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
