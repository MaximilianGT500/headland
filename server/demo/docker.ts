import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import type { Duplex } from 'node:stream'
import { spotOf } from './people.ts'
import { uuidOf } from './services.ts'
import { createMaria } from './maria.ts'

interface Spec {
  Image: string
  Cmd?: string[]
  Labels?: Record<string, string>
  User?: string
  HostConfig: {
    Binds?: string[]
    Memory?: number
    PortBindings?: Record<string, { HostPort: string }[]>
    CapDrop?: string[]
    ReadonlyRootfs?: boolean
    NetworkMode?: string
  }
}

interface Command {
  container: FakeContainer
  Cmd: string[]
  Env: string[]
  AttachStdin: boolean
  code: number | null
}

export interface FakeContainer {
  id: string
  name: string
  spec: Spec
  state: 'created' | 'running' | 'exited'
  code: number
  outOfMemory: boolean
  startedAt: string
  log: string[]
  sockets: Set<Duplex>
  waiting: ((code: number) => void)[]
  online: Set<string>
  cpu: number
  loaded: string[]
  objectives: Map<string, Objective>
  bars: Map<string, Record<string, string>>
  slots: Map<string, string>
  storage: Map<string, number>
  heard: string[]
  chunky: { world: string; radius: number; done: number; state: 'off' | 'on' | 'held'; pending: (() => void) | null }
}

const TASK_FILE = '.chunky-aufgabe.json'
const VOICE_JAR = /^voicechat.*\.jar$/
const VOICE_SETTINGS: [key: string, value: string, note: string][] = [
  ['port', '24454', 'The UDP port for voices'],
  ['max_voice_distance', '48.0', 'How many blocks away a voice can be heard'],
  ['whisper_distance', '24.0', 'How many blocks away a whisper can be heard'],
  ['enable_groups', 'true', 'Whether players can talk in groups'],
  ['allow_recording', 'true', 'Whether players can record voices'],
  ['spectator_interaction', 'false', 'Whether spectators can talk to players'],
  ['force_voice_chat', 'false', 'Whether only players with the mod can join'],
]

function settleVoice(folder: string) {
  const plugins = join(folder, 'plugins')
  const place = existsSync(plugins) && readdirSync(plugins).some((jar) => VOICE_JAR.test(jar)) ? 'plugins' : 'config'
  const file = join(folder, place, 'voicechat', 'voicechat-server.properties')
  const kept = new Map(
    (existsSync(file) ? readFileSync(file, 'utf8') : '')
      .split('\n')
      .filter((line) => /^\w+=/.test(line))
      .map((line) => line.split('=') as [string, string]),
  )
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, VOICE_SETTINGS.map(([key, value, note]) => `# ${note}\n${key}=${kept.get(key) ?? value}\n`).join('\n'))
}

const frame = (text: string, stream = 1) => {
  const body = Buffer.from(text)
  const head = Buffer.alloc(8)
  head[0] = stream
  head.writeUInt32BE(body.length, 4)
  return Buffer.concat([head, body])
}

const dashed = (id: string) => id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
interface Objective {
  title: string
  criterion: string
  values: Map<string, number>
}
const FAILED = /^(?:Nothing changed|No bossbar exists|Unknown |An objective already|A bossbar already|Can't |No player was|Could not )/
const scores = (board: Map<string, Objective>, slots: Map<string, string>, line: string): string => {
  const [, group = '', action = '', name = '', ...rest] = line.split(' ')
  const at = (id: string | undefined) => board.get(id ?? '')
  const unknown = (id: string | undefined) => `Unknown scoreboard objective '${id}'`
  if (group === 'objectives') {
    if (action === 'add') {
      if (at(name)) return 'An objective already exists by that name'
      const title = /"text":"([^"]*)"/.exec(line)?.[1] ?? name
      board.set(name, { title, criterion: rest[0]!, values: new Map() })
      return `Created new objective [${title}]`
    }
    if (action === 'setdisplay') {
      if (!at(rest[0])) return unknown(rest[0])
      if (slots.get(name) === rest[0]) return 'Nothing changed. That display slot is already showing that objective'
      slots.set(name, rest[0]!)
      return `Set display slot ${name} to show objective [${at(rest[0])!.title}]`
    }
    const objective = at(name)
    if (!objective) return unknown(name)
    if (action === 'modify') return `Changed the render type of objective [${objective.title}]`
    board.delete(name)
    for (const [slot, shown] of slots) if (shown === name) slots.delete(slot)
    return `Removed objective [${objective.title}]`
  }
  const objective = at(rest[0])
  if (!objective) return unknown(rest[0])
  const { title, values } = objective
  if (action === 'reset') {
    values.delete(name)
    return `Reset [${title}] for ${name}`
  }
  if (action === 'get')
    return values.has(name) ? `${name} has ${values.get(name)} [${title}]` : `Can't get value of ${rest[0]} for ${name}; none is set`
  const value = (action === 'add' ? (values.get(name) ?? 0) : 0) + Number(rest[1])
  values.set(name, value)
  return action === 'add' ? `Added ${rest[1]} to [${title}] for ${name} (now ${value})` : `Set [${title}] for ${name} to ${value}`
}
const bars = (known: Map<string, Record<string, string>>, line: string, online: Set<string>): string => {
  const [, action = '', id = '', key = '', ...rest] = line.split(' ')
  const bar = known.get(id)
  if (action === 'add') {
    if (bar) return `A bossbar already exists with the ID '${id}'`
    known.set(id, {})
    return `Created custom bossbar [${id}]`
  }
  if (!bar) return `No bossbar exists with the ID '${id}'`
  if (action === 'remove') {
    known.delete(id)
    return `Removed custom bossbar [${id}]`
  }
  const next = key === 'players' ? [...online].join(', ') : rest.join(' ')
  const same = bar[key] === next
  bar[key] = next
  if (key === 'players')
    return same
      ? 'Nothing changed. Those players are already on the bossbar with nobody to add or remove'
      : `Custom bossbar [${id}] now has ${online.size} player(s): ${next}`
  if (same) return `Nothing changed. That's already the ${key} of this bossbar`
  return key === 'name' ? `Custom bossbar [${id}] has been renamed` : `Custom bossbar [${id}] has changed ${key} to ${next}`
}
const whereabouts = (id: string): [x: number, z: number] | null => {
  if (/mushroom|mansion/.test(id)) return null
  const mixed = [...id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 99_991, 7)
  return [(mixed % 1600) - 800, ((mixed * 7) % 1600) - 800]
}

export interface Stage {
  info: (container: FakeContainer, text: string) => void
  tell: (container: FakeContainer, text: string) => void
  print: (container: FakeContainer, line: string) => void
  exit: (container: FakeContainer, code: number) => void
  folderOf: (container: FakeContainer) => string
}

export interface Play {
  begin: (container: FakeContainer, stage: Stage) => void
  obey: (container: FakeContainer, line: string, stage: Stage) => boolean
  usage: (container: FakeContainer) => { cpu: number; memory: number; received: number; sent: number }
}

export type FakeDocker = Awaited<ReturnType<typeof startDocker>>

export async function startDocker(
  socketPath: string,
  {
    images = ['eclipse-temurin:25-jre', 'eclipse-temurin:21-jre', 'eclipse-temurin:17-jre'],
    play = null,
    judge = null,
  }: { images?: string[]; play?: Play | null; judge?: ((line: string) => boolean) | null } = {},
) {
  const refused: string[] = []
  const settings: { fault: ((loaded: string[], container: FakeContainer) => string[] | null) | null } = { fault: null }
  const containers = new Map<string, FakeContainer>()
  const networks = new Set(['bridge', 'host'])
  const known = new Set(images)
  const pulled: string[] = []
  const commands = new Map<string, Command>()
  const maria = createMaria()

  const find = (id: string) => containers.get(id) ?? [...containers.values()].find(({ name }) => name === id)
  const clock = () => new Date().toTimeString().slice(0, 8)
  const print = (container: FakeContainer, line: string) => {
    container.log.push(line)
    for (const socket of container.sockets) socket.write(frame(`${line}\n`))
  }
  const info = (container: FakeContainer, text: string) => print(container, `[${clock()}] [Server thread/INFO]: ${text}`)
  const tell = (container: FakeContainer, text: string) => info(container, `System chat: ${text}`)

  const folderOf = (container: FakeContainer) =>
    container.spec.HostConfig.Binds!.find((bind) => bind.endsWith(':/server'))!.slice(0, -':/server'.length)

  const exit = (container: FakeContainer, code: number) => {
    if (container.state !== 'running') return
    container.state = 'exited'
    container.code = code
    const { world, radius, done, state } = container.chunky
    if (state !== 'off') writeFileSync(join(folderOf(container), TASK_FILE), JSON.stringify({ world, radius, done }))
    for (const socket of container.sockets) socket.end()
    container.sockets.clear()
    for (const done of container.waiting.splice(0)) done(code)
  }

  const stage: Stage = { info, tell, print, exit, folderOf }

  const run = (container: FakeContainer) => {
    if (container.spec.Image.startsWith('mariadb:')) return
    const command = container.spec.Cmd ?? []
    const folder = folderOf(container)
    if (command.includes('--installServer') || command.includes('install')) {
      const target = readFileSync(join(folder, 'installer.jar'), 'latin1').match(
        /(?:libraries\/net\/\S+?unix_args\.txt|quilt-server-launch\.jar)/,
      )?.[0]
      print(container, 'Downloading libraries')
      if (!target) return exit(container, 1)
      mkdirSync(dirname(join(folder, target)), { recursive: true })
      writeFileSync(join(folder, target), 'args')
      return void setTimeout(() => exit(container, 0), 5)
    }
    const program = command.at(-1) === 'nogui' ? command.at(-2)! : command.at(-1)!
    if (!existsSync(join(folder, program.replace(/^@/, '')))) {
      print(container, `Error: Unable to access jarfile ${program}`)
      return void setTimeout(() => exit(container, 1), 5)
    }
    container.loaded = ['plugins', 'mods'].flatMap((place) => (existsSync(join(folder, place)) ? readdirSync(join(folder, place)) : []))
    const said = settings.fault?.(container.loaded, container)
    if (said) {
      for (const line of said) print(container, line)
      if (!said.some((line) => /^Could not load/.test(line))) return void setTimeout(() => exit(container, 1), 5)
    }
    if (container.loaded.some((jar) => VOICE_JAR.test(jar))) settleVoice(folder)
    const saved = join(folder, TASK_FILE)
    if (existsSync(saved)) Object.assign(container.chunky, { ...JSON.parse(readFileSync(saved, 'utf8')), state: 'held' })
    if (play) return play.begin(container, stage)
    setTimeout(() => {
      if (container.state !== 'running') return
      info(container, 'Starting minecraft server version 26.4.1')
      if (!existsSync(join(folder, 'velocity.toml')) && !readFileSync(join(folder, 'eula.txt'), 'utf8').includes('eula=true')) {
        info(container, 'You need to agree to the EULA in order to run the server. Go to eula.txt for more info.')
        return exit(container, 0)
      }
      if (existsSync(join(folder, 'mods', 'kaputt.jar'))) {
        print(container, `[${clock()}] [main/ERROR]: Incompatible mods found!`)
        print(container, '\t - Install fabric-api, any version.')
        print(container, 'net.fabricmc.loader.impl.FormattedException: Some of your mods are incompatible with the game or each other!')
        print(container, "\t - Mod 'Kaputt' (kaputt) 1.0.0 requires any version of fabric-api, which is missing!")
        return exit(container, 1)
      }
      info(container, 'Done (0.010s)! For help, type "help"')
    }, 10)
  }

  const chunky = (container: FakeContainer, [action = '', value = '', ...more]: string[]) => {
    const task = container.chunky
    const reply = (text: string) => info(container, `[Chunky] ${text}`)
    const total = Math.ceil((task.radius * 2) / 16) ** 2
    const round = () => {
      if (container.state !== 'running' || task.state !== 'on') return
      task.done = Math.min(total, task.done + (play ? Math.ceil(total / 90) : 2000))
      const share = ((task.done / total) * 100).toFixed(2)
      if (task.done >= total) {
        task.state = 'off'
        return reply(`Task finished for ${task.world}. Processed: ${total} chunks (100.00%), Total time: 0:00:12`)
      }
      const rate = (total / 90).toFixed(1)
      const left = Math.round((total - task.done) / (total / 90))
      const eta = `0:${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`
      reply(`Task running for ${task.world}. Processed: ${task.done} chunks (${share}%), ETA: ${eta}, Rate: ${rate} cps, Current: 4, -9`)
      setTimeout(round, play ? 1000 : 30).unref()
    }
    const go = (text: string) => {
      task.state = 'on'
      reply(text)
      setTimeout(round, play ? 1000 : 30).unref()
    }
    const begin = () => {
      task.done = 0
      go(`Task started in ${task.world} for the square region centered at 0, 0 with radius ${task.radius}.`)
    }
    switch (action) {
      case 'progress':
        return reply('No tasks running.')
      case 'world': {
        const realm = /_nether$/.test(value) ? 'the_nether' : /_end$/.test(value) ? 'the_end' : 'overworld'
        if (realm === 'the_end' && existsSync(join(folderOf(container), 'ohne-ende')))
          return reply(`World ${[value, ...more].join(' ')} not found. Available worlds: overworld, the_nether`)
        task.world = `minecraft:${realm}`
        return reply(`World changed to ${task.world}.`)
      }
      case 'shape':
        return reply(`Shape changed to ${value}.`)
      case 'center':
        return reply(`Center changed to ${value}, ${more[0]}.`)
      case 'radius':
        task.radius = Number(value)
        return reply(`Radius changed to ${value}.`)
      case 'start':
        if (task.state === 'on') return reply(`Task already started for ${task.world}!`)
        if (task.state === 'off') return begin()
        task.pending = begin
        return reply(
          "A task was already started for this world. To continue running it, type '/chunky continue'. To start a new task, type '/chunky confirm'.",
        )
      case 'pause':
        if (task.state !== 'on') return reply('No tasks to pause.')
        task.state = 'held'
        reply(`Task paused for ${task.world}.`)
        return reply(`Task stopped for ${task.world}.`)
      case 'continue':
        return task.state === 'held' ? go(`Task continuing for ${task.world}.`) : reply('No tasks to continue.')
      case 'cancel':
        if (task.state === 'off') return reply('No tasks to cancel.')
        task.pending = () => {
          task.state = 'off'
          reply('Cancelling all tasks.')
          reply(`Task stopped for ${task.world}.`)
        }
        return reply("Cancelled tasks cannot be continued. If you are sure you want to cancel, type '/chunky confirm'.")
      case 'confirm':
        if (!task.pending) return reply('Nothing to confirm!')
        task.pending()
        task.pending = null
    }
  }

  const unknown = (container: FakeContainer, line: string) => {
    tell(container, 'Unknown or incomplete command. See below for error')
    print(container, `${line}<--[HERE]`)
  }
  const shout = (container: FakeContainer, text: string) => {
    if (!FAILED.test(text)) container.heard.push(text)
    tell(container, text)
  }
  const store = ({ bars: known, objectives, storage }: FakeContainer, line: string): string | null => {
    const match =
      /^execute store (?:success|result) (?:storage (\S+ \S+) int (\S+)|score (\S+) (\S+)|bossbar (\S+) value) run data get storage (\S+)(?: (\S+) (\S+))?$/.exec(
        line,
      )
    if (!match) return null
    const [, into, scale, player, objective, bar, from, path, times] = match
    const found = storage.get(`${from} ${path}`)
    const value = path === undefined ? 1 : found === undefined ? 0 : Math.floor(found * Number(times))
    if (objective && !objectives.has(objective)) return `Unknown scoreboard objective '${objective}'`
    if (bar && !known.has(bar)) return `No bossbar exists with the ID '${bar}'`
    if (into) storage.set(into, value * Number(scale))
    if (objective) objectives.get(objective)!.values.set(player!, value)
    if (bar) known.get(bar)!.value = String(value)
    if (path === undefined) return `Storage ${from} has the following contents: {}`
    if (found === undefined) return `Found no elements matching ${path}`
    return `${path} in storage ${from} after scale factor of ${Number(times).toFixed(2)} is ${value}`
  }
  const obey = (container: FakeContainer, line: string) => {
    if (play?.obey(container, line, stage)) return
    const [first = '', name = '', ...rest] = line.split(' ')
    if (first === 'chunky' && container.loaded.some((jar) => /^chunky.*\.jar$/i.test(jar))) return chunky(container, [name, ...rest])
    if (judge && !/^(?:test|demo-|chunky|end$)/.test(first) && !judge(line)) {
      refused.push(line)
      return unknown(container, line)
    }
    const seen = /^execute as @a run data get entity @s (Pos|Dimension)$/.exec(line)?.[1]
    if (seen) {
      for (const player of container.online) {
        const [x, z] = spotOf(player)
        const data = seen === 'Pos' ? `[${x}.5d, 68.0d, ${z}.5d]` : '"minecraft:overworld"'
        tell(container, `${player} has the following entity data: ${data}`)
      }
      return
    }
    if (first === 'tellraw') return
    if (first === 'title')
      return shout(container, rest[0] === 'times' ? `Changed title display times for ${name}` : `Showing new ${rest[0]} for ${name}`)
    if (first === 'bossbar') return shout(container, bars(container.bars, line, container.online))
    const kept = store(container, line)
    if (kept !== null) return tell(container, kept)
    const each = /^execute as @a run scoreboard players get @s (\S+)$/.exec(line)?.[1]
    if (each) {
      for (const player of container.online) {
        const text = scores(container.objectives, container.slots, `scoreboard players get ${player} ${each}`)
        if (!FAILED.test(text)) tell(container, text)
      }
      return
    }
    if (first === 'playsound') return shout(container, `Played sound ${name} to ${container.online.size} players`)
    if (first === 'teststat') {
      for (const { criterion, values } of container.objectives.values())
        if (criterion === rest[0]) values.set(name, (values.get(name) ?? 0) + Number(rest[1]))
      return
    }
    if (first === 'execute' && line.includes(' run tp ')) return tell(container, `Teleported ${line.split(' run tp ')[1]!.split(' ')[0]}`)
    const quest = /^execute in \S+ positioned (-?\d+) \S+ (-?\d+) run locate (structure|biome) (\S+)$/.exec(line)
    if (quest) {
      const [, fromX, fromZ, kind, id] = quest
      const place = whereabouts(id!)
      if (!place)
        return tell(container, `Could not find a ${kind} of type "${id}" ${kind === 'biome' ? 'within a reasonable distance' : 'nearby'}`)
      const [x, z] = place
      const far = Math.round(Math.hypot(x - Number(fromX), z - Number(fromZ)))
      const title = id!.startsWith('#') ? `${id} (${id!.slice(1)}_plains)` : id
      return tell(container, `The nearest ${title} is at [${x}, ${kind === 'biome' ? 70 : '~'}, ${z}] (${far} blocks away)`)
    }
    const fence = /^execute in \S+ run worldborder (center|set) (.+)$/.exec(line)
    if (fence)
      return tell(
        container,
        fence[1] === 'center'
          ? `Set the center of the world border to ${fence[2]!.replace(' ', ', ')}`
          : `Set the world border to ${fence[2]} block(s) wide`,
      )
    if (first === 'give') {
      if (container.online.size === 0) return tell(container, 'No player was found')
      const [, id = '', amount = '1'] = /^give \S+ (?:minecraft:)?([a-z0-9_]+)(?:[[{].*[\]}])?(?: (\d+))?$/.exec(line) ?? []
      const item = id.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
      if (Number(amount) > (/sword|pickaxe|helmet|boots|elytra/.test(id) ? 100 : 6400))
        return tell(container, `Can't give more than ${/sword/.test(id) ? 100 : 6400} of [${item}]`)
      return tell(
        container,
        `Gave ${amount} [${item}] to ${name === '@a' && container.online.size > 1 ? `${container.online.size} players` : name}`,
      )
    }
    if (first === 'effect')
      return tell(container, name === 'clear' ? `Removed every effect from ${rest[0]}` : `Applied 1 effect(s) to ${rest[0]}`)
    if (first === 'difficulty') return tell(container, `The difficulty has been set to ${name.charAt(0).toUpperCase()}${name.slice(1)}`)
    if (first === 'scoreboard') {
      const text = scores(container.objectives, container.slots, line)
      return line.startsWith('scoreboard players get ') ? tell(container, text) : shout(container, text)
    }
    if (first === 'tp') return tell(container, `Teleported ${name} to ${rest.join(', ')}`)
    if (first === 'time') return tell(container, `Set the time to ${rest.join(' ')}`)
    if (first === 'weather') return tell(container, `Set the weather to ${name}`)
    if (first === 'kill') return tell(container, 'No entity was found')
    if (first === 'testchat') return info(container, `<${name}> ${rest.join(' ')}`)
    if (first === 'stop' || first === 'end') {
      info(container, 'Stopping server')
      for (const player of container.online) {
        info(container, `${player} lost connection: Server closed`)
        tell(container, `${player} left the game`)
      }
      setTimeout(() => exit(container, 0), 5)
    } else if (first === 'testjoin') {
      container.online.add(name)
      print(container, `[${clock()}] [User Authenticator #1/INFO]: UUID of player ${name} is ${dashed(uuidOf(name))}`)
      tell(container, `\u001b[93m${name} joined the game\u001b[0m`)
      info(container, `${name}[/203.0.113.7:51234] logged in with entity id 5 at ([minecraft:overworld]0.5, 64.0, 0.5)`)
    } else if (first === 'testleave') {
      container.online.delete(name)
      info(container, `${name} lost connection: Disconnected`)
      tell(container, `\u001b[93m${name} left the game\u001b[0m`)
    } else if (first === 'testline') info(container, line.slice(9))
    else if (first === 'testcrash') {
      print(container, 'java.lang.OutOfMemoryError: Java heap space')
      exit(container, 1)
    } else if (first === 'testhang') return
    else if (first === 'list' || first === 'minecraft:list') {
      const names = [...container.online].map((player) => (name === 'uuids' ? `${player} (${dashed(uuidOf(player))})` : player))
      tell(container, `There are ${names.length} of a max of 20 players online: ${names.join(', ')}`)
    } else if (first === 'say') info(container, `[Not Secure] [Server] ${line.slice(4)}`)
    else if (first === 'save-off') tell(container, 'Automatic saving is now disabled')
    else if (first === 'save-on') tell(container, 'Automatic saving is now enabled')
    else if (first === 'save-all') {
      tell(container, 'Saving the game (this may take a moment!)')
      tell(container, 'Saved the game')
    } else if (first === 'gamerule') tell(container, `Game rule ${name} is now set to ${rest.join(' ')}`)
    else if (first === 'item') {
      const [kind, player = '', , , item = ''] = rest
      const there = name === 'replace' && kind === 'entity' && container.online.has(player)
      tell(container, there ? `Replaced a slot on ${player} with [${item === 'minecraft:air' ? 'Air' : item}]` : 'No entity was found')
    } else if (first === 'whitelist' && name === 'reload') tell(container, 'Reloaded the whitelist')
    else if (first === 'whitelist' && (name === 'add' || name === 'remove')) {
      const [player = ''] = rest
      const file = join(folderOf(container), 'whitelist.json')
      const list = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { uuid: string; name: string }[]) : []
      const known = list.some((entry) => entry.name === player)
      if (known === (name === 'add')) return tell(container, known ? 'Player is already whitelisted' : 'Player is not whitelisted')
      const next = known ? list.filter((entry) => entry.name !== player) : [...list, { uuid: dashed(uuidOf(player)), name: player }]
      writeFileSync(file, JSON.stringify(next, null, 2))
      tell(container, known ? `Removed ${player} from the whitelist` : `Added ${player} to the whitelist`)
    } else if (first === 'whitelist') tell(container, `Whitelist is now turned ${name}`)
    else if (first === 'kick') {
      if (!container.online.delete(name)) return tell(container, 'No player was found')
      info(container, `${name} lost connection: ${rest.join(' ')}`)
      tell(container, `${name} left the game`)
      tell(container, `Kicked ${name}: ${rest.join(' ')}`)
    } else if (first === 'testrefuse') {
      print(container, `[${clock()}] [User Authenticator #1/INFO]: UUID of player ${name} is ${dashed(uuidOf(name))}`)
      info(container, `Disconnecting ${name} (/203.0.113.7:51234): You are not white-listed on this server!`)
      info(container, `${name} (/203.0.113.7:51234) lost connection: You are not white-listed on this server!`)
    } else if (first === 'ban') tell(container, `Banned ${name}: ${rest.join(' ') || 'Banned by an operator.'}`)
    else unknown(container, line)
  }

  const portsOf = ({ spec }: FakeContainer) =>
    Object.entries(spec.HostConfig.PortBindings ?? {}).flatMap(([inside, list]) =>
      list.map(({ HostPort }) => `${HostPort}/${inside.split('/')[1]}`),
    )

  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url!, 'http://docker')
    const path = url.pathname.replace(/^\/v1\.\d+/, '')
    const parts: Buffer[] = []
    for await (const part of request) parts.push(part as Buffer)
    const body = parts.length > 0 ? (JSON.parse(Buffer.concat(parts).toString('utf8')) as Record<string, unknown>) : {}
    const send = (status: number, value?: unknown) => {
      response.writeHead(status, value === undefined ? {} : { 'content-type': 'application/json' })
      response.end(value === undefined ? undefined : JSON.stringify(value))
    }
    const missing = (what: string) => send(404, { message: `No such ${what}` })
    if (path === '/version') return send(200, { Version: '29.0.0', Os: 'linux', Arch: 'amd64' })
    if (path === '/info') return send(200, { NCPU: 8, MemTotal: 32 * 1024 ** 3, OperatingSystem: 'Test' })
    const image = /^\/images\/(.+)\/json$/.exec(path)?.[1]
    if (image) return known.has(decodeURIComponent(image)) ? send(200, { Id: 'sha256:1' }) : missing('image')
    if (path === '/images/create') {
      const name = `${url.searchParams.get('fromImage')}:${url.searchParams.get('tag') ?? 'latest'}`
      response.writeHead(200, { 'content-type': 'application/json' })
      if (!/^(?:eclipse-temurin|mariadb):/.test(name))
        return response.end(`${JSON.stringify({ error: `manifest for ${name} not found` })}\n`)
      response.write(`${JSON.stringify({ status: 'Downloading', id: 'a1', progressDetail: { current: 5, total: 10 } })}\n`)
      known.add(name)
      pulled.push(name)
      return response.end(`${JSON.stringify({ status: 'Pull complete' })}\n`)
    }
    if (path === '/networks/create') {
      if (networks.has(String(body.Name))) return send(409, { message: `network with name ${String(body.Name)} already exists` })
      networks.add(String(body.Name))
      return send(201, { Id: String(body.Name) })
    }
    const network = /^\/networks\/([^/]+)$/.exec(path)?.[1]
    if (network) return networks.has(network) ? send(200, { Id: network }) : missing('network')
    if (path === '/containers/json') {
      const { label = [] } = JSON.parse(url.searchParams.get('filters') ?? '{}') as { label?: string[] }
      const found = [...containers.values()].filter(({ spec }) => label.every((name) => name in (spec.Labels ?? {})))
      return send(
        200,
        found.map(({ id }) => ({ Id: id })),
      )
    }
    if (path === '/containers/create') {
      const spec = body as unknown as Spec
      const name = url.searchParams.get('name') ?? ''
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(name)) return send(400, { message: `Invalid container name (${name})` })
      if (find(name)) return send(409, { message: `Conflict. The container name "/${name}" is already in use` })
      if (!known.has(spec.Image)) return missing(`image: ${spec.Image}`)
      if (spec.HostConfig.Memory && spec.HostConfig.Memory < 6 * 1024 * 1024)
        return send(400, { message: 'Minimum memory limit allowed is 6MB' })
      if (spec.HostConfig.NetworkMode && !networks.has(spec.HostConfig.NetworkMode))
        return missing(`network: ${spec.HostConfig.NetworkMode}`)
      const id = randomBytes(32).toString('hex')
      containers.set(id, {
        id,
        name,
        spec,
        state: 'created',
        code: 0,
        outOfMemory: false,
        startedAt: '',
        log: [],
        sockets: new Set(),
        waiting: [],
        online: new Set(),
        cpu: 0,
        loaded: [],
        objectives: new Map(),
        bars: new Map(),
        slots: new Map(),
        storage: new Map(),
        heard: [],
        chunky: { world: 'minecraft:overworld', radius: 500, done: 0, state: 'off', pending: null },
      })
      return send(201, { Id: id, Warnings: [] })
    }
    const command = commands.get(/^\/exec\/(\w+)\/json$/.exec(path)?.[1] ?? '')
    if (command) return send(200, { Running: command.code === null, ExitCode: command.code })
    const [, id = '', action = ''] = /^\/containers\/([^/]+)(?:\/(\w+))?$/.exec(path) ?? []
    const container = find(id)
    if (!container) return missing(`container: ${id}`)
    if (request.method === 'DELETE') {
      if (container.state === 'running' && url.searchParams.get('force') !== 'true') return send(409, { message: 'container is running' })
      exit(container, 137)
      containers.delete(container.id)
      return send(204)
    }
    switch (action) {
      case 'json':
        return send(200, {
          Id: container.id,
          Image: container.spec.Image,
          State: {
            Status: container.state,
            Running: container.state === 'running',
            OOMKilled: container.outOfMemory,
            ExitCode: container.code,
            StartedAt: container.startedAt,
          },
          Config: { Labels: container.spec.Labels ?? {}, Image: container.spec.Image },
          HostConfig: { NetworkMode: 'headland', Memory: container.spec.HostConfig.Memory },
          Mounts: [],
          NetworkSettings: { Networks: {} },
        })
      case 'start': {
        if (container.state === 'running') return send(304)
        const taken = portsOf(container).find((port) =>
          [...containers.values()].some((other) => other !== container && other.state === 'running' && portsOf(other).includes(port)),
        )
        if (taken)
          return send(500, {
            message: `failed to set up container networking: driver failed programming external connectivity: Bind for 0.0.0.0:${taken.split('/')[0]} failed: port is already allocated`,
          })
        container.state = 'running'
        container.startedAt = new Date().toISOString()
        send(204)
        return run(container)
      }
      case 'stop':
      case 'kill':
        if (container.state !== 'running')
          return send(action === 'kill' ? 409 : 304, action === 'kill' ? { message: 'is not running' } : undefined)
        exit(container, action === 'kill' ? 137 : 143)
        return send(204)
      case 'wait':
        if (container.state === 'exited') return send(200, { StatusCode: container.code })
        return void container.waiting.push((code) => send(200, { StatusCode: code }))
      case 'logs':
        response.writeHead(200)
        return response.end(
          Buffer.concat(container.log.slice(-Number(url.searchParams.get('tail') ?? 100)).map((line) => frame(`${line}\n`))),
        )
      case 'stats': {
        container.cpu += 4e8
        const { cpu, memory, received, sent } = play?.usage(container) ?? {
          cpu: container.cpu,
          memory: 800 * 1024 * 1024,
          received: 1000,
          sent: 2000,
        }
        return send(200, {
          cpu_stats: { cpu_usage: { total_usage: cpu } },
          memory_stats: {
            usage: memory + 100 * 1024 * 1024,
            limit: container.spec.HostConfig.Memory,
            stats: { inactive_file: 100 * 1024 * 1024 },
          },
          networks: { eth0: { rx_bytes: received, tx_bytes: sent } },
        })
      }
      case 'exec': {
        if (container.state !== 'running') return send(409, { message: `container ${container.name} is not running` })
        const id = randomBytes(32).toString('hex')
        commands.set(id, { container, code: null, ...(body as unknown as Pick<Command, 'Cmd' | 'Env' | 'AttachStdin'>) })
        return send(201, { Id: id })
      }
      case 'update':
        return send(200, { Warnings: [] })
      default:
        return missing('page')
    }
  }

  const server = createServer((request, response) => void answer(request, response))
  const execute = (command: Command, length: number, head: Buffer, socket: Duplex) => {
    const parts = [head]
    const finish = () => {
      const data = Buffer.concat(parts)
      const input = data.subarray(data.toString('utf8', 0, length).startsWith('{"Detach"') ? length : 0)
      const { code, out, err } = maria.run(command.Cmd, command.Env, input.toString('utf8'))
      if (out) socket.write(frame(out))
      if (err) socket.write(frame(err, 2))
      command.code = code
      socket.end()
    }
    socket.on('error', () => undefined)
    if (!command.AttachStdin) return finish()
    socket.on('data', (part: Buffer) => parts.push(part))
    socket.on('end', finish)
  }
  server.on('upgrade', (request, socket: Duplex, head: Buffer) => {
    const command = commands.get(/\/exec\/(\w+)\/start/.exec(request.url!)?.[1] ?? '')
    const container = find(/\/containers\/([^/]+)\/attach/.exec(request.url!)?.[1] ?? '')
    if (!container && !command) return socket.end('HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n')
    socket.write(
      'HTTP/1.1 101 UPGRADED\r\ncontent-type: application/vnd.docker.multiplexed-stream\r\nconnection: Upgrade\r\nupgrade: tcp\r\n\r\n',
    )
    if (command) return execute(command, Number(request.headers['content-length'] ?? 0), head, socket)
    if (!container) return
    container.sockets.add(socket)
    let rest = ''
    socket.on('data', (chunk: Buffer) => {
      rest += chunk.toString('utf8')
      const lines = rest.split('\n')
      rest = lines.pop()!
      for (const line of lines) if (container.state === 'running') obey(container, line)
    })
    socket.on('error', () => undefined)
    socket.on('close', () => container.sockets.delete(socket))
  })
  await new Promise<void>((done) => server.listen(socketPath, done))

  return {
    containers,
    networks,
    pulled,
    refused,
    settings,
    maria,
    of: (server: string) => find(`headland-${server}`),
    close: () =>
      new Promise<void>((done) => {
        for (const container of containers.values()) exit(container, 137)
        server.close(() => done())
        server.closeAllConnections()
      }),
  }
}
