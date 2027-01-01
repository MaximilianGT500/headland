import { randomInt } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { constants, existsSync } from 'node:fs'
import { copyFile, mkdir, readlink, rm, symlink, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { NO_SCORES } from '../shared/gifts.ts'
import { NO_GATE } from '../shared/gate.ts'
import { NO_PAGE } from '../shared/meeting.ts'
import { atLeast, SOFTWARE_INFO, type Software } from '../shared/software.ts'
import { WHOLE, type Access } from '../shared/rights.ts'
import { inner, m } from '../shared/speech.ts'
import type {
  FarMember,
  Generating,
  LiveStats,
  PackInfo,
  PowerAction,
  Problem,
  Realm,
  Server,
  ServerDetail,
  ServerSettings,
  ServerState,
} from '../shared/types.ts'
import type { Config } from './config.ts'
import { createConsole, readLine, readRoll, readSignal, ROLL, type Console, type Signal } from './console.ts'
import type { Database } from './db.ts'
import { diagnose } from './diagnose.ts'
import { demux, DockerError, type Docker } from './docker.ts'
import { KNOCK, openDoor, type DoorPlan } from './door.ts'
import { missing, reasonOf, Refusal, textOf } from './errors.ts'
import { listIn, openIn, readIn, readInSync, readTextIn, within, writeIn } from './fence.ts'
import { emptyUuid, type History } from './history.ts'
import type { Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import { readProperties, writeProperties } from './properties.ts'
import { containerOf, heapFor, INNER_PORT, javaCommand, LABEL, type Runtime, type Start } from './runtime.ts'
import type { Launch } from './software.ts'
import { inOwn } from './speech.ts'
import { inParallel } from './web.ts'

export const DRAWN = 'karten-4'

const LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789'
const HOUR = 60 * 60 * 1000
const STOP_AFTER = 90 * 1000
const BUSY_WAIT = 1000
const CRASHES_PER_HOUR = 5
const ROLL_EVERY = 5 * 60 * 1000
const LONGEST_TEXT = 4 * 1024 * 1024
const LARGEST_ICON = 1024 * 1024
const SENT_ICON = 23_000
const PNG = 0x89504e47
const HELD = '/proc/self/fd'
const HOLDS = process.platform === 'linux' && existsSync(HELD)

export interface Stored {
  id: string
  name: string
  createdAt: number
  software: Software
  version: string
  loader: string | null
  build: string | null
  java: number
  launch: Launch
  ready: boolean
  locked?: boolean
  settings: ServerSettings
  pack: (PackInfo & { files: Record<string, string> }) | null
  proxy: string | null
  open?: boolean
  far?: FarMember[]
  notice?: string
  generate?: { radius: number; realm: Realm; begun: boolean }
  wanted: 'up' | 'down' | 'sleep' | 'closed'
}

export interface Guest {
  uuid: string
  ip: string | null
  at: number
  visit: number
}

export interface Unit {
  stored: Stored
  state: ServerState
  container: string | null
  input: Duplex | null
  console: Console
  online: Map<string, Guest>
  uuids: Map<string, string>
  ips: Map<string, string>
  startedAt: number | null
  problem: Problem | null
  crashes: number[]
  emptySince: number | null
  then: 'start' | 'sleep' | 'close' | null
  timer: NodeJS.Timeout | null
  stats: LiveStats | null
  slots: number
  door: { close: () => Promise<void> } | null
  generating: Generating | null
  rolledAt: number
}

export type GenerateSignal = Extract<Signal, { kind: 'generating' | 'generated' | 'held' | 'dropped' }>

export interface ServerEvents {
  ready: [Unit]
  stopped: [Unit]
  crashed: [Unit]
  joined: [Unit, string]
  left: [Unit, string]
  chatted: [Unit, string, string]
  died: [Unit, string, string]
  achieved: [Unit, string, string]
  behind: [Unit, number]
  refused: [Unit, string, string | null]
  generating: [Unit, GenerateSignal]
}

export type Servers = ReturnType<typeof createServers>

export const newId = (length = 8) => Array.from({ length }, () => LETTERS[randomInt(LETTERS.length)]).join('')

export const defaults = (name: string, port: number, memory: number): ServerSettings => ({
  name,
  group: null,
  port,
  extraPorts: [],
  memory,
  cpus: 0,
  cores: '',
  java: null,
  profile: 'steady',
  flags: '',
  autostart: true,
  crash: 'always',
  sleep: 0,
  autoUpdate: false,
  backupOnStop: false,
  keepLast: 10,
  keepDaily: 7,
  keepWeekly: 4,
  skipInBackup: '',
  buttons: [],
  listed: 'no',
  note: '',
  macros: [],
  replies: [],
  rewards: [],
  kits: [],
  scores: NO_SCORES,
  post: false,
  page: NO_PAGE,
  gate: NO_GATE,
})

const NO_DOOR = { close: () => Promise.resolve() }
const GUEST_NAME = /^\w{1,16}$/
const CALLER_NAME = /^[.*]?\w{1,16}$/

export const isUp = (state: ServerState) => state === 'running' || state === 'starting' || state === 'stopping'

const isPicture = (image: Buffer) => image.length > 8 && image.readUInt32BE(0) === PNG
const slotsIn = (text: string | undefined, usual: number) => {
  const count = text === undefined || text.trim() === '' ? NaN : Number(text)
  return Number.isSafeInteger(count) ? count : usual
}

export async function copyFileIn(root: string, path: string, target: string) {
  const handle = await openIn(root, path)
  try {
    const { atime, mtime } = await handle.stat()
    await copyFile(HOLDS ? `${HELD}/${handle.fd}` : join(root, path), target, constants.COPYFILE_FICLONE)
    await utimes(target, atime, mtime)
  } finally {
    await handle.close()
  }
}

async function copyTree(root: string, path: string, target: string, wanted: (path: string) => boolean): Promise<void> {
  await mkdir(target, { recursive: true })
  const insideOf = (name: string) => (path ? `${path}/${name}` : name)
  const entries = (await listIn(root, path)).filter(({ name }) => wanted(insideOf(name)))
  await inParallel(entries, 8, async (entry) => {
    const [inside, place] = [insideOf(entry.name), join(target, entry.name)]
    if (entry.isFile()) return copyFileIn(root, inside, place)
    if (entry.isSymbolicLink()) await symlink(await within(root, inside, (link) => readlink(link), { link: true }), place)
  })
  for (const entry of entries) if (entry.isDirectory()) await copyTree(root, insideOf(entry.name), join(target, entry.name), wanted)
}

export function createServers(tools: {
  config: Config
  db: Database
  docker: Docker
  runtime: Runtime
  live: Live
  jobs: Jobs
  history: History
}) {
  const { config, db, docker, runtime, live, jobs, history } = tools
  const units = new Map<string, Unit>()
  const bus = new EventEmitter<ServerEvents>()
  let closing = false
  let beforeStart: ((unit: Unit) => Promise<void>) | null = null
  let beforeRemove: ((id: string) => Promise<void>) | null = null
  bus.setMaxListeners(50)

  const folderOf = (id: string) => join(config.folders.servers, id)
  const need = (id: string) => {
    const unit = units.get(id)
    if (!unit) throw missing(m`Den Server`)
    return unit
  }
  const save = (unit: Unit) =>
    void db.run('UPDATE servers SET name = ?, record = ? WHERE id = ?', unit.stored.name, JSON.stringify(unit.stored), unit.stored.id)

  const describe = (unit: Unit, { level, areas, owner }: Access): Server => ({
    id: unit.stored.id,
    name: unit.stored.name,
    software: unit.stored.software,
    version: unit.stored.version,
    loader: unit.stored.loader,
    state: unit.state,
    port: unit.stored.settings.port,
    memory: unit.stored.settings.memory,
    group: unit.stored.settings.group,
    level,
    areas,
    owner,
    held: unit.stored.locked ? 'locked' : null,
    online: [...unit.online.keys()],
    slots: unit.slots,
    cpu: unit.stats?.cpu ?? null,
    used: unit.stats?.used ?? null,
    tick: unit.stats?.tick ?? null,
    startedAt: unit.startedAt,
    proxy: unit.stored.proxy,
    pack: unit.stored.pack?.title ?? null,
    task: jobs.of(unit.stored.id)?.title ?? null,
    node: null,
    address: '',
    listed: unit.stored.settings.listed,
    page: unit.stored.settings.page.on ? unit.stored.settings.page.slug : null,
    generating: unit.generating,
  })
  const tell = (unit: Unit) => {
    const { level: _level, areas: _areas, owner: _owner, held: _held, node: _node, address: _address, ...rest } = describe(unit, WHOLE)
    live.publish(`server:${unit.stored.id}`, rest)
  }
  const move = (unit: Unit, state: ServerState) => {
    unit.state = state
    tell(unit)
    live.changed(`servers/${unit.stored.id}`)
  }

  const startOf = (stored: Stored): Start => ({
    java: stored.settings.java ?? stored.java,
    memory: stored.settings.memory,
    profile: stored.settings.profile,
    flags: stored.settings.flags,
    launch: stored.launch,
    proxy: SOFTWARE_INFO[stored.software].proxy,
  })

  const detail = (unit: Unit, access: Access): ServerDetail => {
    const { stored } = unit
    const { files: _files, ...packInfo } = stored.pack ?? { files: {} }
    return {
      ...describe(unit, access),
      settings: stored.settings,
      installed: {
        build: stored.build,
        java: stored.settings.java ?? stored.java,
        neededJava: stored.java,
        heap: heapFor(stored.settings.memory),
        command: javaCommand(startOf(stored)).join(' '),
        createdAt: stored.createdAt,
      },
      packInfo: stored.pack ? (packInfo as PackInfo) : null,
      problem: unit.problem,
    }
  }

  const makeUnit = (stored: Stored): Unit => {
    stored.settings = { ...defaults(stored.name, stored.settings.port, stored.settings.memory), ...stored.settings }
    const unit: Unit = {
      stored,
      state: stored.ready ? 'stopped' : 'broken',
      container: null,
      input: null,
      console: createConsole(
        (line) => {
          live.publish(`console:${stored.id}`, line)
          listen(unit, line.text)
        },
        (text) => listen(unit, text),
      ),
      online: new Map(),
      uuids: new Map(),
      ips: new Map(),
      startedAt: null,
      problem: null,
      crashes: [],
      emptySince: null,
      then: null,
      timer: null,
      stats: null,
      slots: 20,
      door: null,
      generating: null,
      rolledAt: Date.now(),
    }
    units.set(stored.id, unit)
    return unit
  }

  const adopt = (stored: Stored) => {
    db.run(
      'INSERT INTO servers (id, name, record, created_at) VALUES (?, ?, ?, ?)',
      stored.id,
      stored.name,
      JSON.stringify(stored),
      stored.createdAt,
    )
    return makeUnit(stored)
  }

  const welcome = (unit: Unit, name: string) => {
    const { id, software } = unit.stored
    const uuid = unit.uuids.get(name) ?? (SOFTWARE_INFO[software].proxy ? history.uuidOf(name) : null) ?? emptyUuid(name)
    const ip = unit.ips.get(name) ?? null
    const open = history.openVisits(id).find((visit) => visit.uuid === uuid)
    unit.online.set(name, { uuid, ip, at: open?.joined_at ?? Date.now(), visit: open?.id ?? history.join(id, uuid, name, ip) })
    unit.emptySince = null
  }

  const arrive = (unit: Unit, name: string) => {
    if (unit.online.has(name)) return
    const { id } = unit.stored
    welcome(unit, name)
    history.write(id, 'join', name, '')
    tell(unit)
    live.changed(`servers/${id}/players`)
    bus.emit('joined', unit, name)
  }

  const depart = (unit: Unit, name: string) => {
    const guest = unit.online.get(name)
    if (!guest) return
    const { id } = unit.stored
    unit.online.delete(name)
    history.leave(id, guest.uuid, guest.visit)
    history.write(id, 'leave', name, '')
    if (unit.online.size === 0) unit.emptySince = Date.now()
    tell(unit)
    live.changed(`servers/${id}/players`)
    bus.emit('left', unit, name)
  }

  const listen = (unit: Unit, text: string) => {
    const signal = readSignal(text, (name) => unit.online.has(name))
    if (signal) hear(unit, signal)
  }

  const hear = (unit: Unit, signal: Signal) => {
    const { id } = unit.stored
    switch (signal.kind) {
      case 'ready':
        if (unit.state !== 'starting') return
        unit.emptySince = Date.now()
        move(unit, 'running')
        history.write(id, 'start', null, m`${inner(SOFTWARE_INFO[unit.stored.software].title)} ${unit.stored.version}`)
        bus.emit('ready', unit)
        return
      case 'uuid':
        unit.uuids.set(signal.player, signal.uuid)
        return
      case 'login': {
        if (signal.ip) unit.ips.set(signal.player, signal.ip)
        const guest = unit.online.get(signal.player)
        if (!guest) return arrive(unit, signal.player)
        if (!signal.ip || guest.ip === signal.ip) return
        guest.ip = signal.ip
        history.cameFrom(id, guest.uuid, signal.ip)
        return
      }
      case 'join':
        return arrive(unit, signal.player)
      case 'leave':
        return depart(unit, signal.player)
      case 'generating':
      case 'generated':
      case 'held':
      case 'dropped':
        bus.emit('generating', unit, signal)
        return
      case 'behind':
        bus.emit('behind', unit, signal.ms)
        return
      case 'refused':
        bus.emit('refused', unit, signal.player, signal.uuid ?? unit.uuids.get(signal.player) ?? null)
        return
      case 'chat':
        history.write(id, 'chat', signal.player, signal.text)
        bus.emit('chatted', unit, signal.player, signal.text)
        return
      default:
        history.write(id, signal.kind, signal.player, signal.text)
        if (signal.kind === 'death') bus.emit('died', unit, signal.player, signal.text)
        if (signal.kind === 'advancement') bus.emit('achieved', unit, signal.player, signal.text)
    }
  }

  const contentFiles = async (stored: Stored) => {
    const { folder } = SOFTWARE_INFO[stored.software]
    if (!folder) return []
    const entries = await listIn(folderOf(stored.id), folder).catch(() => [])
    return entries.filter(({ name }) => name.endsWith('.jar')).map(({ name }) => `${folder}/${name}`)
  }

  const finish = async (unit: Unit, code: number | null, outOfMemory: boolean) => {
    const { stored } = unit
    const asked = unit.state === 'stopping'
    const wasReady = unit.state === 'running'
    if (unit.timer) clearTimeout(unit.timer)
    unit.timer = null
    unit.container = null
    unit.input = null
    unit.stats = null
    unit.startedAt = null
    unit.emptySince = null
    unit.console.reset()
    for (const [, guest] of unit.online) history.leave(stored.id, guest.uuid, guest.visit)
    unit.online.clear()

    const next = unit.then
    unit.then = null
    if (asked || (wasReady && code === 0)) {
      history.write(stored.id, 'stop', null, '')
      if (next !== 'start') {
        stored.wanted = next === 'sleep' ? 'sleep' : next === 'close' ? 'closed' : 'down'
        save(unit)
      }
      move(unit, 'stopped')
      unit.console.note(next === 'sleep' ? m`Niemand ist da, der Server schläft jetzt.` : m`Der Server ist gestoppt.`)
      bus.emit('stopped', unit)
      if (closing) return
      if (next === 'start') await start(stored.id).catch((error: unknown) => refuse(unit, error))
      if (next === 'sleep') await sleep(unit).catch((error: unknown) => unit.console.note(textOf(error)))
      if (next === 'close') await shutFor(unit).catch((error: unknown) => unit.console.note(textOf(error)))
      return
    }

    unit.problem = diagnose(unit.console.text(600), {
      code,
      outOfMemory,
      memory: stored.settings.memory,
      port: stored.settings.port,
      java: stored.settings.java ?? stored.java,
      files: await contentFiles(stored),
    })
    move(unit, 'crashed')
    unit.console.note(m`Der Server hat sich beendet: ${inner(unit.problem.title)}.`)
    history.write(stored.id, 'crash', null, unit.problem.title)
    bus.emit('crashed', unit)
    if (closing || !wasReady) return
    unit.crashes = [...unit.crashes.filter((at) => at > Date.now() - HOUR), Date.now()]
    const again = stored.settings.crash === 'always' ? CRASHES_PER_HOUR : stored.settings.crash === 'once' ? 1 : 0
    if (unit.crashes.length > again) return
    unit.console.note(m`In fünf Sekunden startet er neu.`)
    unit.timer = setTimeout(() => startWhenFree(unit, 'crashed'), 5000)
  }

  const startWhenFree = (unit: Unit, from: 'crashed' | 'sleeping') => {
    const { id } = unit.stored
    if (closing || units.get(id) !== unit || unit.state !== from) return
    if (unit.timer) clearTimeout(unit.timer)
    unit.timer = null
    const busy = jobs.of(id)
    if (busy && !busy.quiet) unit.timer = setTimeout(() => startWhenFree(unit, from), BUSY_WAIT)
    else start(id).catch((error: unknown) => refuse(unit, error))
  }

  const refuse = (unit: Unit, error: unknown) => {
    unit.problem = { title: m`Der Start ist gescheitert`, text: textOf(error), line: null, fix: null, at: Date.now() }
    unit.console.note(textOf(error))
    move(unit, 'crashed')
  }

  const ended = async (unit: Unit, container: string) => {
    for (;;) {
      await new Promise((done) => setTimeout(done, 200))
      if (closing || unit.container !== container) return
      const info = await docker.container(container).catch((error: unknown) => {
        console.error('Docker:', reasonOf(error))
        return undefined
      })
      if (info === undefined) {
        await new Promise((done) => setTimeout(done, 2000))
        continue
      }
      if (info?.State.Running) return attach(unit, container)
      return finish(unit, info?.State.ExitCode ?? null, info?.State.OOMKilled ?? false)
    }
  }

  const attach = async (unit: Unit, container: string) => {
    try {
      const socket = await docker.attach(container)
      unit.input = socket
      socket.on(
        'data',
        demux((chunk) => unit.console.feed(chunk)),
      )
      socket.on('error', () => undefined)
      socket.on('close', () => void ended(unit, container))
    } catch {
      void ended(unit, container)
    }
  }

  const prepareFolder = async (unit: Unit) => {
    const { stored } = unit
    const folder = folderOf(stored.id)
    await mkdir(folder, { recursive: true })
    if (SOFTWARE_INFO[stored.software].proxy) {
      const before = await readTextIn(folder, 'velocity.toml', LONGEST_TEXT).catch(() => null)
      const after = before?.replace(/^[ \t]*bind[ \t]*=.*$/m, `bind = "0.0.0.0:${INNER_PORT}"`)
      if (after !== undefined && after !== before) await writeIn(folder, 'velocity.toml', after)
      unit.slots = slotsIn(/^[ \t]*show-max-players[ \t]*=[ \t]*(\d+)/m.exec(before ?? '')?.[1], 500)
      return
    }
    await writeProperties(folder, { 'server-port': String(INNER_PORT), 'server-ip': '', 'enable-jmx-monitoring': 'true' })
    unit.slots = slotsIn((await readProperties(folder))['max-players'], 20)
  }

  const portTaken = (port: number, protocol: 'tcp' | 'udp', except: string | null) =>
    [...units.values()].find(
      ({ stored }) =>
        stored.id !== except &&
        ((protocol === 'tcp' && stored.settings.port === port) ||
          stored.settings.extraPorts.some((entry) => entry.port === port && entry.protocol === protocol)),
    )

  const freePort = () => {
    for (let port = config.firstPort; port <= config.lastPort; port++)
      if (port !== config.port && port !== config.sftpPort && !portTaken(port, 'tcp', null)) return port
    throw new Refusal(409, m`Zwischen ${String(config.firstPort)} und ${String(config.lastPort)} ist kein Port mehr frei`)
  }

  const nextPort = () => {
    try {
      return freePort()
    } catch {
      return null
    }
  }

  const checkStart = (unit: Unit) => {
    if (units.get(unit.stored.id) !== unit) throw missing(m`Den Server`)
    if (unit.stored.locked) throw new Refusal(409, m`Der Server ist gesperrt`)
  }

  const start = async (id: string) => {
    const unit = need(id)
    const { stored } = unit
    if (!stored.ready || unit.state === 'installing') throw new Refusal(409, m`Der Server ist noch nicht eingerichtet`)
    checkStart(unit)
    if (unit.state === 'moving') throw new Refusal(409, m`Der Server zieht gerade um`)
    if (isUp(unit.state)) throw new Refusal(409, unit.state === 'stopping' ? m`Der Server stoppt gerade noch` : m`Der Server läuft schon`)
    if (unit.timer) clearTimeout(unit.timer)
    unit.timer = null
    unit.problem = null
    unit.then = null
    unit.stats = null
    unit.console.clear()
    live.publish(`console:${id}`, { seq: 0, text: '' })
    move(unit, 'starting')
    const door = unit.door
    unit.door = null
    try {
      await door?.close()
      await beforeStart?.(unit)
      const image = runtime.imageFor(stored.settings.java ?? stored.java)
      if (!(await docker.image(image)))
        await jobs.start(id, m`Java laden`, (job) => runtime.ensureImage(image, job), true).done.finally(() => tell(unit))
      checkStart(unit)
      await prepareFolder(unit)
      await docker.remove(containerOf(id))
      const container = await runtime.create({
        id,
        start: startOf(stored),
        port: stored.proxy && !stored.open ? null : stored.settings.port,
        extraPorts: stored.settings.extraPorts,
        cpus: stored.settings.cpus,
        cores: stored.settings.cores,
      })
      checkStart(unit)
      unit.container = container
      stored.wanted = 'up'
      save(unit)
      await attach(unit, container)
      await docker.start(container)
      unit.startedAt = Date.now()
      tell(unit)
    } catch (error) {
      const message = textOf(error)
      unit.container = null
      await docker.remove(containerOf(id)).catch(() => undefined)
      if (units.get(id) !== unit) throw error
      const free = nextPort()
      const taken = /port is already allocated|address already in use|ports are not available/i.test(inOwn(message))
      unit.problem = taken
        ? {
            title: m`Port ${String(stored.settings.port)} ist schon belegt`,
            text: m`Ein anderes Programm auf dem Rechner benutzt ihn.`,
            line: inOwn(message),
            fix: free === null ? null : { kind: 'port', port: free, label: m`Port ${String(free)} nehmen` },
            at: Date.now(),
          }
        : { title: m`Der Start ist gescheitert`, text: message, line: null, fix: null, at: Date.now() }
      unit.console.note(unit.problem.title)
      move(unit, 'crashed')
      throw error instanceof DockerError || error instanceof Refusal ? new Refusal(409, taken ? unit.problem.title : message) : error
    }
  }

  const send = (id: string, text: string) => {
    const unit = need(id)
    if (!unit.input || !isUp(unit.state)) throw new Refusal(409, m`Der Server läuft gerade nicht`)
    unit.input.write(`${text.replace(/[\r\n]+/g, ' ')}\n`)
  }

  const stop = async (id: string, then: Unit['then'] = null) => {
    const unit = need(id)
    if (unit.state === 'sleeping' || unit.state === 'closed') {
      const door = unit.door
      unit.door = null
      await door?.close()
      unit.stored.wanted = 'down'
      save(unit)
      move(unit, 'stopped')
      return
    }
    if (unit.state === 'crashed' && unit.timer) {
      clearTimeout(unit.timer)
      unit.timer = null
    }
    if (!unit.container || unit.state === 'stopping') throw new Refusal(409, m`Der Server läuft gerade nicht`)
    const { container } = unit
    const early = unit.state === 'starting'
    unit.then = then
    move(unit, 'stopping')
    if (early) void docker.stop(container, 30).catch(() => undefined)
    else unit.input?.write(SOFTWARE_INFO[unit.stored.software].proxy ? 'end\n' : 'stop\n')
    unit.timer = setTimeout(() => {
      unit.console.note(m`Der Server reagiert nicht und wird beendet.`)
      void docker.stop(container, 20).catch(() => undefined)
    }, STOP_AFTER)
  }

  const ask = async (id: string, command: string | string[], hides: RegExp, ends: RegExp | number = hides, wait = 1500) => {
    const unit = need(id)
    if (unit.state !== 'running') return []
    const answer = unit.console.ask(hides, ends, wait)
    for (const line of [command].flat()) send(id, line)
    return answer
  }

  const echo = async (id: string, command: string, wait = 1000) => {
    const { console: screen } = need(id)
    const before = screen.tail(1)[0]?.seq ?? 0
    send(id, command)
    await new Promise((done) => setTimeout(done, wait))
    return screen
      .tail()
      .filter(({ seq }) => seq > before)
      .map(({ text }) => readLine(text).text)
  }

  const rollCall = async (unit: Unit) => {
    const { id, software, version } = unit.stored
    unit.rolledAt = Date.now()
    if (SOFTWARE_INFO[software].proxy || software === 'custom' || !atLeast(version, '1.13')) return
    const command = SOFTWARE_INFO[software].content === 'plugin' ? 'minecraft:list uuids' : 'list uuids'
    const present = readRoll((await ask(id, command, ROLL, ROLL, 3000))[0] ?? '')
    if (!present) return
    for (const [name, uuid] of present) {
      unit.uuids.set(name, uuid)
      arrive(unit, name)
    }
    for (const name of [...unit.online.keys()]) if (!present.has(name)) depart(unit, name)
  }

  const later = (wait: number, work: () => void) =>
    void setTimeout(() => {
      if (!closing) work()
    }, wait).unref()

  const settled = (id: string, wait: number): Promise<ServerState> =>
    new Promise((done) => {
      const unit = need(id)
      const until = Date.now() + wait
      const look = () => {
        if (!isUp(unit.state) || Date.now() > until) done(unit.state)
        else setTimeout(look, 150)
      }
      look()
    })

  const answerFor = async (
    unit: Unit,
    state: 'sleeping' | 'closed',
    plan: Pick<DoorPlan, 'label' | 'motd' | 'names' | 'waking' | 'refused'>,
  ) => {
    const { stored } = unit
    const folder = folderOf(stored.id)
    const whole: DoorPlan = {
      ...plan,
      port: stored.settings.port,
      slots: slotsIn((await readProperties(folder))['max-players'], 20),
      icon: await readIn(folder, 'server-icon.png', SENT_ICON).then(
        (image) => (isPicture(image) ? `data:image/png;base64,${image.toString('base64')}` : null),
        () => null,
      ),
    }
    const wake = (name: string) => {
      if (unit.state !== 'sleeping') return
      unit.console.note(CALLER_NAME.test(name) ? m`${name} hat den Server geweckt.` : m`Jemand hat den Server geweckt.`)
      startWhenFree(unit, 'sleeping')
    }
    const turnedAway = (name: string) => {
      if (unit.state === 'sleeping' && GUEST_NAME.test(name)) bus.emit('refused', unit, name, null)
    }
    const opening = config.demo
      ? Promise.resolve(NO_DOOR)
      : runtime.canListen()
        ? openDoor(whole, wake, turnedAway)
        : doorContainer(stored.id, whole, wake, turnedAway)
    unit.door = await opening.catch((error: unknown) => {
      throw new Refusal(409, m`Auf Port ${String(whole.port)} kann Headland gerade nicht antworten: ${inner(textOf(error))}`)
    })
    stored.wanted = state === 'closed' ? 'closed' : 'sleep'
    save(unit)
    move(unit, state)
  }

  const sleep = async (unit: Unit) => {
    const { name, id } = unit.stored
    const folder = folderOf(id)
    const names =
      (await readProperties(folder))['white-list'] === 'true'
        ? await readTextIn(folder, 'whitelist.json', LONGEST_TEXT)
            .then((text) => (JSON.parse(text) as ({ name?: unknown } | null)[]).map((entry) => entry?.name))
            .then((list) => list.filter((entry) => typeof entry === 'string'))
            .catch(() => [])
        : null
    await answerFor(unit, 'sleeping', {
      names,
      label: inOwn(m`Schläft`),
      motd: inOwn(m`§7${name} schläft. Tritt bei, um ihn zu wecken.`),
      waking: inOwn(m`${name} wacht gerade auf. Versuch es in einer halben Minute noch einmal.`),
      refused: inOwn(m`${name} schläft, und du stehst nicht auf der Whitelist.`),
    })
  }

  const shutFor = async (unit: Unit) => {
    const text = unit.stored.notice || inOwn(m`${unit.stored.name} wird gerade gewartet. Bald geht es weiter.`)
    await answerFor(unit, 'closed', { names: [], label: inOwn(m`Wartung`), motd: `§e${text}`, waking: '', refused: text })
  }

  const maintain = async (id: string, notice: string) => {
    const unit = need(id)
    if (!unit.stored.ready) throw new Refusal(409, m`Der Server ist noch nicht eingerichtet`)
    if (unit.stored.proxy) throw new Refusal(409, m`Hinter einem Proxy geht das nicht. Nimm dafür den Proxy selbst.`)
    unit.stored.notice = notice
    save(unit)
    if (isUp(unit.state)) return stop(id, 'close')
    const { door } = unit
    unit.door = null
    await door?.close()
    await shutFor(unit)
  }

  const doorContainer = async (id: string, plan: DoorPlan, wake: (name: string) => void, turnedAway: (name: string) => void) => {
    const name = `${containerOf(id)}-schlaf`
    await docker.remove(name)
    const { Id } = await docker.create(name, {
      Image: runtime.ownImage()!,
      Entrypoint: ['node'],
      Cmd: ['server/door.ts'],
      User: `${config.uid}:${config.gid}`,
      Env: [`DOOR=${JSON.stringify({ ...plan, port: INNER_PORT })}`],
      Labels: { [`${LABEL}.door`]: id },
      ExposedPorts: { [`${INNER_PORT}/tcp`]: {} },
      HostConfig: {
        PortBindings: { [`${INNER_PORT}/tcp`]: [{ HostPort: String(plan.port) }] },
        Memory: 96 * 1024 * 1024,
        ReadonlyRootfs: true,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges:true'],
        RestartPolicy: { Name: 'no' },
      },
    })
    let open = true
    const output = await docker.attach(Id).catch(() => null)
    output?.on('error', () => undefined)
    output?.on(
      'data',
      demux((chunk) => {
        for (const line of chunk.toString('utf8').split('\n')) if (line.startsWith(KNOCK)) turnedAway(line.slice(KNOCK.length).trim())
      }),
    )
    await docker.start(Id)
    void docker.wait(Id).then(
      ({ StatusCode }) => {
        if (open && StatusCode === 0) wake('')
      },
      () => undefined,
    )
    return {
      close: async () => {
        open = false
        output?.destroy()
        await docker.remove(Id)
      },
    }
  }

  const resume = async (unit: Unit) => {
    const { stored } = unit
    if (!stored.ready) return
    const info = await docker.container(containerOf(stored.id))
    if (info?.State.Running) {
      unit.container = info.Id
      unit.startedAt = Date.parse(info.State.StartedAt)
      const log = await docker.logs(info.Id, 2000)
      for (const visit of history.openVisits(stored.id)) unit.uuids.set(visit.name, visit.uuid)
      unit.state = 'running'
      const quiet = createConsole((line) => {
        const signal = readSignal(line.text, () => false)
        if (signal?.kind === 'uuid') unit.uuids.set(signal.player, signal.uuid)
        if (signal?.kind === 'login' && signal.ip) unit.ips.set(signal.player, signal.ip)
        if (signal?.kind === 'ready') ready = true
        if (signal?.kind === 'join' || signal?.kind === 'login') present.add(signal.player)
        if (signal?.kind === 'leave') present.delete(signal.player)
      })
      const present = new Set<string>()
      let ready = Date.now() - unit.startedAt > 10 * 60 * 1000
      quiet.fill(log)
      for (const visit of history.openVisits(stored.id))
        if (present.has(visit.name) || (ready && !log.includes(`${visit.name} left the game`))) present.add(visit.name)
        else history.leave(stored.id, visit.uuid, visit.id)
      for (const name of present) welcome(unit, name)
      if (unit.online.size === 0) unit.emptySince = Date.now()
      unit.state = 'starting'
      const earlier = createConsole(() => undefined)
      earlier.fill(log)
      if (ready) unit.state = 'running'
      for (const line of earlier.tail()) unit.console.recall(line.text)
      unit.slots = slotsIn((await readProperties(folderOf(stored.id)))['max-players'], 20)
      await attach(unit, info.Id)
      if (ready) void rollCall(unit).catch(() => undefined)
      return
    }
    for (const visit of history.openVisits(stored.id)) history.leave(stored.id, visit.uuid, visit.id)
    if (stored.wanted === 'sleep') await sleep(unit)
    else if (stored.wanted === 'closed') await shutFor(unit)
    else if (stored.wanted === 'up' && stored.settings.autostart) await start(stored.id)
  }

  const ticker = setInterval(() => {
    for (const unit of units.values()) {
      const minutes = unit.stored.settings.sleep
      if (
        minutes > 0 &&
        unit.state === 'running' &&
        unit.emptySince &&
        Date.now() - unit.emptySince > minutes * 60_000 &&
        !unit.stored.proxy &&
        !(unit.generating && ['preparing', 'running'].includes(unit.generating.state))
      )
        void stop(unit.stored.id, 'sleep').catch(() => undefined)
      if (unit.state === 'running' && unit.online.size > 0 && Date.now() - unit.rolledAt > ROLL_EVERY)
        void rollCall(unit).catch(() => undefined)
    }
  }, 5000)
  ticker.unref()

  live.opens('console', (id) => units.get(id)?.console.tail() ?? [])

  return {
    bus,
    units,
    need,
    save,
    folderOf,
    describe,
    detail,
    tell,
    start,
    stop,
    send,
    later,
    settled,
    maintain,
    freePort,
    nextPort,
    portTaken,
    startOf,

    know() {
      for (const row of db.all<{ record: string }>('SELECT record FROM servers ORDER BY created_at'))
        makeUnit(JSON.parse(row.record) as Stored)
    },
    async load() {
      await Promise.all(
        [...units.values()].map((unit) => resume(unit).catch((error: unknown) => console.error(`${unit.stored.name}:`, reasonOf(error)))),
      )
    },

    async lock(id: string, on: boolean) {
      const unit = need(id)
      unit.stored.locked = on
      save(unit)
      tell(unit)
      if (!on) return
      if (unit.state === 'stopping') unit.then = null
      else if (isUp(unit.state) || unit.state === 'sleeping' || unit.state === 'closed') await stop(id)
    },
    async power(id: string, action: PowerAction) {
      const unit = need(id)
      const busy = jobs.of(id)
      if (busy && action !== 'kill') throw new Refusal(409, m`Gerade läuft „${inner(busy.title)}“. Warte, bis das fertig ist.`)
      if (action === 'start') return start(id)
      if (action === 'stop') return stop(id)
      if (action === 'restart') return isUp(unit.state) ? stop(id, 'start') : start(id)
      if (!unit.container) throw new Refusal(409, m`Der Server läuft gerade nicht`)
      if (unit.state !== 'stopping') move(unit, 'stopping')
      await docker.kill(unit.container)
    },

    ask,
    echo,

    add(input: { name: string; software: Software; version: string; memory: number; port: number }): Unit {
      if (portTaken(input.port, 'tcp', null))
        throw new Refusal(409, m`Den Port benutzt schon ein anderer Server`, { port: m`Schon vergeben` })
      const stored: Stored = {
        id: newId(),
        name: input.name,
        createdAt: Date.now(),
        software: input.software,
        version: input.version,
        loader: null,
        build: null,
        java: 21,
        launch: { kind: 'jar', file: 'server.jar' },
        ready: false,
        settings: defaults(input.name, input.port, input.memory),
        pack: null,
        proxy: null,
        wanted: 'down',
      }
      return adopt(stored)
    },

    async reseat(id: string) {
      const unit = need(id)
      const { door } = unit
      if (unit.state !== 'sleeping' || !door) return
      unit.door = null
      await door.close()
      if (unit.state === 'sleeping') await sleep(unit)
    },

    adopt,
    setState: move,
    refuse,
    onStart: (work: (unit: Unit) => Promise<void>) => void (beforeStart = work),
    onRemove: (work: (id: string) => Promise<void>) => void (beforeRemove = work),

    async clone(id: string, name: string, withWorlds: boolean, skip: (path: string) => boolean): Promise<Unit> {
      const source = need(id).stored
      const unit = this.add({ name, software: source.software, version: source.version, memory: source.settings.memory, port: freePort() })
      const { stored } = unit
      const { loader, build, java, launch, pack, settings } = structuredClone(source)
      Object.assign(stored, { loader, build, java, launch, pack })
      stored.settings = { ...settings, name, port: stored.settings.port, extraPorts: [] }
      move(unit, 'installing')
      jobs.start(stored.id, m`Server kopieren`, async () => {
        const original = need(id)
        const still = () => {
          if (isUp(original.state)) throw new Refusal(409, m`Stopp den Server, bevor du ihn kopierst`)
          return true
        }
        try {
          await copyTree(folderOf(id), '', folderOf(stored.id), (path) => still() && (withWorlds || !skip(path)))
          still()
          stored.ready = true
          save(unit)
          move(unit, 'stopped')
        } catch (error) {
          unit.problem = { title: m`Die Einrichtung ist gescheitert`, text: textOf(error), line: null, fix: null, at: Date.now() }
          move(unit, 'broken')
          throw error
        }
      })
      return unit
    },

    async remove(id: string, keepRights = false) {
      const unit = need(id)
      if (unit.timer) clearTimeout(unit.timer)
      unit.container = null
      unit.state = 'stopped'
      await unit.door?.close()
      await docker.remove(containerOf(id))
      await beforeRemove?.(id)
      units.delete(id)
      db.run('DELETE FROM servers WHERE id = ?', id)
      if (!keepRights) for (const table of ['access', 'keys']) db.run(`DELETE FROM ${table} WHERE server_id = ?`, id)
      for (const other of units.values())
        if (other.stored.proxy === id) {
          other.stored.proxy = null
          save(other)
        }
      for (const folder of [
        folderOf(id),
        join(config.folders.run, id),
        join(config.folders.run, `${id}-probe`),
        join(config.folders.backups, id),
        join(config.folders.cache, DRAWN, id),
      ])
        await rm(folder, { recursive: true, force: true })
      live.changed('servers')
    },

    icon(id: string): Buffer | null {
      try {
        const image = readInSync(folderOf(need(id).stored.id), 'server-icon.png', LARGEST_ICON)
        return isPicture(image) ? image : null
      } catch {
        return null
      }
    },

    async close() {
      closing = true
      clearInterval(ticker)
      for (const unit of units.values()) {
        if (unit.timer) clearTimeout(unit.timer)
        unit.input?.destroy()
        if (runtime.canListen()) await unit.door?.close()
      }
    },
  }
}
