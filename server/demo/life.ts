import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OLD_PLUGIN, TROUBLE } from './brain.ts'
import type { FakeContainer, Play, Stage } from './docker.ts'
import { clockOf, coresOf, lastRestart, loadOf, memoryShareOf, MINUTE, NAP } from './past.ts'
import { addressOf, idOf, PEOPLE, spotOf, takeFrom } from './people.ts'
import { either } from './words.ts'
import { createWorld } from './world.ts'

const TICK = 1000
const LAND = 320
const BUILDINGS: Record<string, [x: number, z: number]> = {
  '#minecraft:village': [8, 8],
  'minecraft:desert_pyramid': [-62, 58],
  'minecraft:trial_chambers': [-214, -36],
  'minecraft:stronghold': [122, 208],
  '#minecraft:mineshaft': [-118, -74],
  'minecraft:igloo': [-196, 214],
  '#minecraft:shipwreck': [128, 6],
  '#minecraft:ruined_portal': [214, -126],
  'minecraft:swamp_hut': [-250, 90],
  '#minecraft:abandoned_camp': [-168, -152],
  'minecraft:fortress': [92, -118],
  'minecraft:bastion_remnant': [-104, 76],
}
const MOST_LINES = 2000

const TALK: [name: string, text: string][] = [
  ['Mia', either('Wer hat die Tür offen gelassen?', 'Who left the door open?')],
  ['Lea', either('Ich nicht', 'Not me')],
  ['Emi', either('Die Mühle läuft wieder', 'The mill is running again')],
  ['Emily', either('Hat jemand Kohle übrig?', 'Does anyone have coal to spare?')],
  ['Emi', either('In der Truhe am Brunnen liegt welche', 'There is some in the chest by the well')],
  ['Emily', either('Danke', 'Thanks')],
  ['Mia', either('Baut ihr heute noch an der Brücke?', 'Are you still working on the bridge today?')],
  ['Lea', either('Ja, ich hole gerade Steine', 'Yes, just getting some stone')],
]
const HAPPENINGS: [name: string, text: string][] = [
  ['Mia', 'was blown up by Creeper'],
  ['Emi', either('has made the advancement [Stein der Weisen]', 'has made the advancement [A Stone at Last]')],
  ['Emily', 'tried to swim in lava'],
  ['Lea', either('has made the advancement [Schau mal, wer da kommt]', 'has made the advancement [Look Who Is Here]')],
  ['Emi', either('has completed the challenge [Zwei auf einen Streich]', 'has completed the challenge [Two at One Stroke]')],
]

interface State {
  since: number
  load: number
  cpu: number
  at: number
  received: number
  sent: number
  saying: number
  next: number
  timers: Set<NodeJS.Timeout>
}

const listOf = (folder: string, file: string) =>
  existsSync(join(folder, file)) ? (JSON.parse(readFileSync(join(folder, file), 'utf8')) as { uuid: string; name: string }[]) : []

function measure(folder: string, seconds: number, load: number) {
  const samples = seconds * 100
  const jars = ['plugins', 'mods'].flatMap((place) =>
    existsSync(join(folder, place)) ? readdirSync(join(folder, place)).filter((name) => name.endsWith('.jar')) : [],
  )
  const part = (share: number) => Math.round((samples * load * share) / 50)
  const shares = [
    { kind: 'game', name: 'entities', count: part(0.36), methods: [['net.minecraft.world.entity.LivingEntity.travel', part(0.21)]] },
    {
      kind: 'game',
      name: 'blocks',
      count: part(0.16),
      methods: [['net.minecraft.world.level.block.entity.HopperBlockEntity.tryMoveItems', part(0.12)]],
    },
    { kind: 'game', name: 'growth', count: part(0.07), methods: [['net.minecraft.server.level.ServerLevel.tickChunk', part(0.07)]] },
    { kind: 'game', name: 'other', count: part(0.05), methods: [['net.minecraft.server.MinecraftServer.tickChildren', part(0.03)]] },
    ...jars.slice(0, 8).map((name, index) => ({
      kind: 'jar',
      name,
      count: part(0.19 / 1.9 ** index),
      methods: [[`example.${name.replace(/[^a-z]/gi, '').toLowerCase()}.Takt.arbeite`, part(0.15 / 1.9 ** index)]],
    })),
  ].filter(({ count }) => count > 0)
  return { every: 10, samples, idle: Math.max(0, samples - shares.reduce((sum, { count }) => sum + count, 0)), shares }
}

const { biomeOf } = createWorld(77)
function climateNear(dimension: string, x: number, z: number, wanted: string): [number, number] | null {
  let best: [number, number] | null = null
  for (let atX = -LAND; atX <= LAND; atX += 16)
    for (let atZ = -LAND; atZ <= LAND; atZ += 16) {
      if (Math.hypot(atX, atZ) > LAND || biomeOf(dimension as 'overworld', atX, atZ) !== wanted) continue
      if (!best || Math.hypot(atX - x, atZ - z) < Math.hypot(best[0] - x, best[1] - z)) best = [atX, atZ]
    }
  return best
}

export function createLife(): Play & { close: () => void } {
  const states = new WeakMap<FakeContainer, State>()
  const known = new Set<string>()
  const running = new Set<{ container: FakeContainer; stage: Stage }>()
  const isProxy = (container: FakeContainer, stage: Stage) => existsSync(join(stage.folderOf(container), 'velocity.toml'))
  const runFolder = (container: FakeContainer) =>
    container.spec.HostConfig.Binds!.find((bind) => bind.endsWith(':/headland'))!.slice(0, -':/headland'.length)

  const join_ = (container: FakeContainer, name: string, stage: Stage, at = Date.now()) => {
    if (container.online.has(name)) return
    const [x, z] = spotOf(name)
    container.online.add(name)
    for (const [thread, text] of [
      ['User Authenticator #1', `UUID of player ${name} is ${idOf(name)}`],
      ['Server thread', `System chat: ${name} joined the game`],
      [
        'Server thread',
        `${name}[/${addressOf(name)}:51234] logged in with entity id ${100 + PEOPLE.indexOf(name as never)} at ([minecraft:overworld]${x}.5, 68.0, ${z}.5)`,
      ],
    ])
      stage.print(container, `[${clockOf(at)}] [${thread}/INFO]: ${text}`)
  }
  const leave = (container: FakeContainer, name: string, stage: Stage) => {
    if (!container.online.delete(name)) return
    stage.info(container, `${name} lost connection: Disconnected`)
    stage.tell(container, `${name} left the game`)
  }
  const edit = (container: FakeContainer, file: string, stage: Stage, change: (list: { uuid: string; name: string }[]) => object[]) => {
    const folder = stage.folderOf(container)
    writeFileSync(join(folder, file), JSON.stringify(change(listOf(folder, file)), null, 2))
  }
  const without = (list: { uuid: string; name: string }[], name: string) => list.filter((entry) => entry.name !== name)

  const happen = (container: FakeContainer, state: State, stage: Stage) => {
    const online = [...container.online]
    const away = PEOPLE.filter((name) => ![...running].some((entry) => entry.container.online.has(name)))
    const lot = Math.random()
    if (away.length > 0 && (online.length < 2 || lot < 0.12)) return join_(container, away[Math.floor(Math.random() * away.length)]!, stage)
    if (online.length > 2 && lot < 0.2) return leave(container, online[Math.floor(Math.random() * online.length)]!, stage)
    const scene = lot < 0.75 ? TALK : HAPPENINGS
    const [name, text] = scene[state.saying++ % scene.length]!
    if (!container.online.has(name)) return
    if (scene === TALK) stage.info(container, `<${name}> ${text}`)
    else stage.tell(container, `${name} ${text}`)
  }

  const look = () => {
    for (const entry of running) {
      const { container, stage } = entry
      if (container.state !== 'running') {
        running.delete(entry)
        continue
      }
      const state = states.get(container)!
      const now = Date.now()
      if (container.log.length > MOST_LINES) container.log.splice(0, container.log.length - MOST_LINES)
      state.load += (loadOf(container.online.size) + Math.sin(now / 90_000) * 2 - state.load) * 0.2 + (Math.random() - 0.5)
      const folder = runFolder(container)
      const heap = container.spec.HostConfig.Memory! * 0.7
      if (!isProxy(container, stage))
        writeFileSync(
          join(folder, 'stand'),
          JSON.stringify({
            at: now,
            tick: Math.round(state.load * 100) / 100,
            worst: Math.round(state.load * (1.7 + Math.random()) * 100) / 100,
            heap: Math.round(heap * (0.45 + ((now / 1000) % 40) / 110)),
            max: Math.round(heap),
            pause: Math.random() < 0.2 ? Math.round(Math.random() * 14) : 0,
          }),
        )
      const question = join(folder, 'frage')
      if (existsSync(question)) {
        const [id, seconds] = readFileSync(question, 'utf8').split(' ')
        rmSync(question)
        const timer = setTimeout(
          () => {
            state.timers.delete(timer)
            const target = join(folder, 'antwort')
            writeFileSync(`${target}.neu`, JSON.stringify({ id, ...measure(stage.folderOf(container), Number(seconds), state.load) }))
            renameSync(`${target}.neu`, target)
          },
          Number(seconds) * 1000,
        )
        state.timers.add(timer)
      }
      const contest = ['hl.way', 'hl.contest']
        .map((id) => container.objectives.get(id))
        .find((entry) => entry && entry.criterion !== 'dummy')
      if (contest && container.online.size > 0 && Math.random() < 0.22) {
        const name = [...container.online][Math.floor(Math.random() * container.online.size)]!
        const more = contest.criterion.endsWith('_cm') ? 400 + Math.round(Math.random() * 1800) : 1
        contest.values.set(name, (contest.values.get(name) ?? 0) + more)
      }
      if (now > state.next && !isProxy(container, stage)) {
        state.next = now + 5000 + Math.random() * 14_000
        happen(container, state, stage)
      }
    }
  }
  const timer = setInterval(look, TICK)
  timer.unref()

  return {
    begin(container, stage) {
      const home = stage.folderOf(container)
      const again = known.has(home)
      known.add(home)
      const begun = again ? Date.now() : lastRestart()
      const state: State = {
        since: begun,
        load: 9,
        cpu: 0,
        at: Date.now(),
        received: 0,
        sent: 0,
        saying: 0,
        next: Date.now() + 9000,
        timers: new Set(),
      }
      states.set(container, state)
      container.online.clear()
      const proxy = isProxy(container, stage)
      const version = proxy ? '' : '26.4.1'
      const lines: [after: number, text: string][] = proxy
        ? [
            [150, 'Booting up Velocity 3.5.1...'],
            [500, 'Listening on /[0:0:0:0:0:0:0:0]:25565'],
            [700, 'Done (0.62s)!'],
          ]
        : [
            [200, `Starting minecraft server version ${version}`],
            [350, 'Loading properties'],
            [360, 'Default game type: SURVIVAL'],
            [500, 'Starting Minecraft server on *:25565'],
            [900, 'Preparing level "world"'],
            [1700, 'Preparing start region for dimension minecraft:overworld'],
            [2600, 'Time elapsed: 874 ms'],
            [2700, 'Done (2.418s)! For help, type "help"'],
          ]
      const pace = again ? 1 : 0.05
      const [first, ...trail] = existsSync(join(home, 'plugins', OLD_PLUGIN)) ? TROUBLE : []
      const spoken = lines.map(([after, text]): [number, string[]] => [after, [`[Server thread/INFO]: ${text}`]])
      if (first) spoken.push([2200, [`[Server thread/ERROR]: ${first}`, ...trail]])
      for (const [after, [head, ...rest]] of spoken) {
        const wait = setTimeout(() => {
          state.timers.delete(wait)
          if (container.state !== 'running') return
          for (const text of [`[${clockOf(begun + after)}] ${head}`, ...rest]) stage.print(container, text)
        }, after * pace)
        state.timers.add(wait)
      }
      running.add({ container, stage })
    },
    obey(container, line, stage) {
      const quest = /^execute in minecraft:(\S+) positioned (-?\d+) \S+ (-?\d+) run locate (structure|biome) (\S+)$/.exec(line)
      if (quest) {
        const [, dimension, fromX, fromZ, kind, id] = quest
        const [x, z] = [Number(fromX), Number(fromZ)]
        const spot = kind === 'structure' ? BUILDINGS[id!] : climateNear(dimension!, x, z, id!.replace('minecraft:', ''))
        if (!spot)
          stage.tell(container, `Could not find a ${kind} of type "${id}" ${kind === 'biome' ? 'within a reasonable distance' : 'nearby'}`)
        else {
          const far = Math.round(Math.hypot(spot[0] - x, spot[1] - z))
          stage.tell(container, `The nearest ${id} is at [${spot[0]}, ${kind === 'biome' ? 70 : '~'}, ${spot[1]}] (${far} blocks away)`)
        }
        return true
      }
      const [, person = '', place = ''] = /^item replace entity (\w+) (\S+) with minecraft:air$/.exec(line) ?? []
      if (person) {
        void takeFrom(join(stage.folderOf(container), 'world'), person, place).then((done) =>
          stage.tell(container, done ? `Replaced a slot on ${person} with [Air]` : 'No entity was found'),
        )
        return true
      }
      const [first = '', name = '', ...rest] = line.replace(/^\//, '').split(' ')
      const text = rest.join(' ')
      switch (first) {
        case 'demo-join':
          join_(container, name, stage, Date.now() - Number(text) * MINUTE)
          return true
        case 'kill':
          stage.tell(container, 'No entity was found')
          return true
        case 'demo-rest':
          stage.print(container, `[${clockOf(lastRestart() + NAP)}] [Server thread/INFO]: Stopping server`)
          setTimeout(() => stage.exit(container, 0), 5)
          return true
        case 'kick':
          stage.tell(container, `Kicked ${name}: ${text || 'Kicked by an operator'}`)
          leave(container, name, stage)
          return true
        case 'ban':
          edit(container, 'banned-players.json', stage, (list) => [
            ...without(list, name),
            {
              uuid: idOf(name),
              name,
              created: `${new Date().toISOString().slice(0, 19).replace('T', ' ')} +0000`,
              source: 'Server',
              expires: 'forever',
              reason: text || 'Banned by an operator.',
            },
          ])
          stage.tell(container, `Banned ${name}: ${text || 'Banned by an operator.'}`)
          leave(container, name, stage)
          return true
        case 'pardon':
          edit(container, 'banned-players.json', stage, (list) => without(list, name))
          stage.tell(container, `Unbanned ${name}`)
          return true
        case 'op':
        case 'deop':
          edit(container, 'ops.json', stage, (list) => [
            ...without(list, name),
            ...(first === 'op' ? [{ uuid: idOf(name), name, level: 4, bypassesPlayerLimit: false }] : []),
          ])
          stage.tell(container, first === 'op' ? `Made ${name} a server operator` : `Made ${name} no longer a server operator`)
          return true
        case 'whitelist':
          if (name === 'add' || name === 'remove') {
            edit(container, 'whitelist.json', stage, (list) => [
              ...without(list, text),
              ...(name === 'add' ? [{ uuid: idOf(text), name: text }] : []),
            ])
            stage.tell(container, name === 'add' ? `Added ${text} to the whitelist` : `Removed ${text} from the whitelist`)
          } else stage.tell(container, `Whitelist is now turned ${name}`)
          return true
        case 'time':
          stage.tell(container, `Set the time to ${{ day: 1000, noon: 6000, night: 13_000, midnight: 18_000 }[text] ?? text}`)
          return true
        case 'weather':
          stage.tell(container, `Set the weather to ${{ clear: 'clear', rain: 'rain', thunder: 'rain & thunder' }[name] ?? name}`)
          return true
        case 'difficulty':
          stage.tell(container, `The difficulty has been set to ${name}`)
          return true
        case 'seed':
          stage.tell(container, 'Seed: [77]')
          return true
        case 'help':
          for (const entry of ['/ban', '/gamemode', '/give', '/kick', '/list', '/say', '/time', '/weather', '/whitelist'])
            stage.tell(container, entry)
          return true
        default:
          return false
      }
    },
    usage(container) {
      const state = states.get(container)
      if (!state) return { cpu: 0, memory: 0, received: 0, sent: 0 }
      const now = Date.now()
      const passed = now - state.at
      const starting = now - state.since < 6000
      state.at = now
      state.cpu += passed * 1e6 * (starting ? 1.8 : coresOf(state.load))
      state.received += passed * (0.3 + container.online.size * 1.4)
      state.sent += passed * (0.9 + container.online.size * 11)
      const limit = container.spec.HostConfig.Memory!
      return {
        cpu: Math.round(state.cpu),
        memory: Math.round(limit * memoryShareOf(state.load)),
        received: Math.round(state.received),
        sent: Math.round(state.sent),
      }
    },
    close() {
      clearInterval(timer)
      for (const { container } of running) for (const wait of states.get(container)?.timers ?? []) clearTimeout(wait)
    },
  }
}
