import {
  ENDLESS_SINCE,
  type Gift,
  giveCommand,
  type Kit,
  SCORE_IDS,
  SCORES,
  type ScoreKind,
  type Scores,
  showsScores,
  TIMES,
} from '../shared/gifts.ts'
import { atLeast, SOFTWARE_INFO } from '../shared/software.ts'
import { m, packText } from '../shared/speech.ts'
import { type Setting, SILENT_ANSWER } from '../shared/stage.ts'
import type { Database } from './db.ts'
import { missing, reasonOf, Refusal } from './errors.ts'
import type { Players } from './players.ts'
import type { Servers, Unit } from './servers.ts'
import { inOwn } from './speech.ts'
import { PLAYER_NAME, type Stage } from './stage.ts'

const HOUR = 3_600_000
const TICK = 5000
const FEED = 120_000
const NEWCOMER = 90_000
const PATIENCE = 2500
const NO =
  /^(?:Can't give more|No player was found|No entity was found|Unknown |Incorrect argument|Expected |Invalid |Malformed|Unable to apply|Whilst parsing)|<--\[HERE\]/
const YES = /^(?:Gave |Applied |Removed |Set |Clock |Target |The difficulty|Changed )/
const ANSWER = new RegExp(`${YES.source}|${NO.source}`)
const NOISE = new RegExp(
  `^(?:Created new objective|Set display slot|Set \\[|Removed objective|Reset |Nothing changed\\. That display slot|Changed the render type|Unknown scoreboard objective|An objective already exists|Set .+ for .+ to -?\\d+$)|${SILENT_ANSWER.source}`,
)

interface Board {
  shown: string
  since: number
  fed: number
  turn: number
  turned: number
  sent: Map<string, Map<string, number>>
}

export type Master = ReturnType<typeof createMaster>
export type Sky = { time: keyof typeof TIMES } | { weather: string } | { difficulty: string }

const objectiveOf = (kind: ScoreKind | 'health') => `hl.${kind}`
const kindsOf = ({ side, tab, under }: Scores) => new Set([...side, ...(tab ? [tab] : []), ...(under ? [under] : [])])

export function createMaster({ db, players, servers, stage }: { db: Database; players: Players; servers: Servers; stage: Stage }) {
  const boards = new Map<string, Board>()

  const say = async (server: string, line: string) => {
    const answers = await servers.ask(server, line, ANSWER, ANSWER, PATIENCE)
    const problem = answers.find((answer) => NO.test(answer))
    if (problem) throw new Refusal(409, m`Der Server lehnt das ab: ${problem}`)
  }
  const targets = (unit: Unit, to: string) => {
    if (unit.online.size === 0) throw new Refusal(409, m`Gerade spielt niemand`)
    if (to !== '@a' && !unit.online.has(to)) throw new Refusal(409, m`${to} spielt gerade nicht`)
    return to
  }
  const give = async (server: string, to: string, gifts: Gift[]) => {
    const unit = stage.ready(server)
    targets(unit, to)
    for (const gift of gifts) await say(server, giveCommand(unit.stored.version, to, gift))
  }
  const kitOf = (unit: Unit, id: string) => {
    const kit = unit.stored.settings.kits.find((entry) => entry.id === id)
    if (!kit) throw missing(m`Dieses Kit`)
    return kit
  }
  const remember = (server: string, uuid: string, kit: string) =>
    db.run(
      'INSERT INTO fetched (server_id, uuid, kit, at) VALUES (?, ?, ?, ?) ON CONFLICT (server_id, uuid, kit) DO UPDATE SET at = excluded.at',
      server,
      uuid,
      kit,
      Date.now(),
    )
  const fetchedAt = (server: string, uuid: string, kit: string) =>
    db.get<{ at: number }>('SELECT at FROM fetched WHERE server_id = ? AND uuid = ? AND kit = ?', server, uuid, kit)?.at ?? null
  const troubled = (unit: Unit) => (error: unknown) => console.error(`${unit.stored.name}:`, packText(reasonOf(error)))

  const collect = async (unit: Unit, player: string, kit: Kit) => {
    const { id } = unit.stored
    const { uuid } = unit.online.get(player)!
    const last = fetchedAt(id, uuid, kit.id)
    if (last !== null && kit.wait === 0) return stage.whisper(id, player, inOwn(m`Das Kit ${kit.name} gibt es nur einmal.`), 'gray')
    const left = last === null ? 0 : last + kit.wait * HOUR - Date.now()
    if (left > 0) {
      const wait =
        left > HOUR
          ? { n: Math.ceil(left / HOUR), one: m`Stunde¦eine`, many: m`Stunden¦mehrere` }
          : { n: Math.ceil(left / 60_000), one: m`Minute`, many: m`Minuten` }
      return stage.whisper(id, player, inOwn(m`Das Kit ${kit.name} gibt es wieder in ${wait}.`), 'gray')
    }
    remember(id, uuid, kit.id)
    await give(id, player, kit.items)
    stage.whisper(id, player, inOwn(m`Hier ist dein Kit ${kit.name}.`), 'green')
  }
  servers.bus.on('chatted', (unit, player, said) => {
    const [, word = ''] = /^!kits?(?:\s+(\S+))?$/i.exec(said.trim()) ?? [null, null]
    if (word === null || !unit.online.has(player) || !PLAYER_NAME.test(player)) return
    const open = unit.stored.settings.kits.filter((kit) => kit.open)
    if (open.length === 0) return
    const kit = open.find(({ name }) => name.toLowerCase() === word.toLowerCase())
    if (kit) void collect(unit, player, kit).catch(troubled(unit))
    else stage.whisper(unit.stored.id, player, inOwn(m`Diese Kits gibt es: ${open.map(({ name }) => `!kit ${name}`).join(', ')}`))
  })
  servers.bus.on('joined', (unit, player) => {
    const kits = unit.stored.settings.kits.filter(({ first }) => first)
    if (kits.length === 0 || !PLAYER_NAME.test(player)) return
    servers.later(3000, () => {
      const guest = unit.online.get(player)
      if (!guest || unit.state !== 'running') return
      const known = db.get<{ first_at: number }>(
        'SELECT first_at FROM players WHERE server_id = ? AND uuid = ?',
        unit.stored.id,
        guest.uuid,
      )
      if (!known || known.first_at < Date.now() - NEWCOMER) return
      for (const kit of kits)
        if (fetchedAt(unit.stored.id, guest.uuid, kit.id) === null) {
          remember(unit.stored.id, guest.uuid, kit.id)
          void give(unit.stored.id, player, kit.items).catch(troubled(unit))
        }
    })
  })

  const quietly = (server: string, commands: string[]) =>
    commands.length > 0 ? servers.ask(server, commands, NOISE, commands.length, 4000) : Promise.resolve([])
  const under = (unit: Unit) => (atLeast(unit.stored.version, '1.20.2') || unit.stored.version === '' ? 'below_name' : 'belowName')

  const raise = async (unit: Unit, scores: Scores): Promise<Board> => {
    const { id } = unit.stored
    const commands: string[] = []
    for (const kind of kindsOf(scores)) {
      const name = objectiveOf(kind)
      const title =
        kind === 'health'
          ? { text: '♥', color: 'red' }
          : { text: inOwn(scores.under === kind ? SCORES[kind].title : SCORES[kind].short), color: 'gold', bold: true }
      commands.push(`scoreboard objectives remove ${name}`)
      commands.push(`scoreboard objectives add ${name} ${kind === 'health' ? 'health' : 'dummy'} ${JSON.stringify(title)}`)
      if (kind === 'health') commands.push(`scoreboard objectives modify ${name} rendertype hearts`)
    }
    if (scores.tab) commands.push(`scoreboard objectives setdisplay list ${objectiveOf(scores.tab)}`)
    if (scores.under) commands.push(`scoreboard objectives setdisplay ${under(unit)} ${objectiveOf(scores.under)}`)
    await quietly(id, commands)
    return { shown: JSON.stringify(scores), since: unit.startedAt ?? 0, fed: 0, turn: -1, turned: 0, sent: new Map() }
  }
  const lower = (unit: Unit, before: Scores, keep: Set<string>) =>
    quietly(
      unit.stored.id,
      [...kindsOf(before)].filter((kind) => !keep.has(kind)).map((kind) => `scoreboard objectives remove ${objectiveOf(kind)}`),
    )
  const feed = async (unit: Unit, board: Board, scores: Scores) => {
    const { id } = unit.stored
    const online = new Set(unit.online.keys())
    const settings: Setting[] = []
    const gone: string[] = []
    for (const kind of kindsOf(scores)) {
      if (kind === 'health') continue
      const next = await players.tops(id, kind, online)
      const sent = board.sent.get(kind) ?? new Map<string, number>()
      for (const [name, value] of next)
        if (sent.get(name) !== value && PLAYER_NAME.test(name)) settings.push({ player: name, objective: objectiveOf(kind), value })
      for (const name of sent.keys()) if (!next.has(name)) gone.push(`scoreboard players reset ${name} ${objectiveOf(kind)}`)
      board.sent.set(kind, next)
    }
    await quietly(id, [...stage.settings(unit, settings), ...gone])
  }
  const tend = async (unit: Unit, now = Date.now()) => {
    const { id, settings, software } = unit.stored
    const { scores } = settings
    if (unit.state !== 'running' || SOFTWARE_INFO[software].proxy) return void boards.delete(id)
    let board = boards.get(id)
    const shown = JSON.stringify(scores)
    if (board && board.since === (unit.startedAt ?? 0) && board.shown !== shown) {
      await lower(unit, JSON.parse(board.shown) as Scores, new Set(kindsOf(scores)))
      board = undefined
      boards.delete(id)
    }
    if (!showsScores(scores)) return
    if (!board || board.since !== (unit.startedAt ?? 0)) {
      board = await raise(unit, scores)
      boards.set(id, board)
    }
    if (unit.online.size > 0 && now - board.fed >= FEED) {
      board.fed = now
      await feed(unit, board, scores)
    }
    if (stage.claimed(id)) return void Object.assign(board, { turn: -1, turned: 0 })
    if (scores.side.length > 0 && (board.turn < 0 || (scores.side.length > 1 && now - board.turned >= scores.seconds * 1000))) {
      board.turn = (board.turn + 1) % scores.side.length
      board.turned = now
      await quietly(id, [`scoreboard objectives setdisplay sidebar ${objectiveOf(scores.side[board.turn]!)}`])
    }
  }
  let busy = false
  const round = async () => {
    if (busy) return
    busy = true
    try {
      for (const unit of servers.units.values()) await tend(unit).catch(troubled(unit))
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void round(), TICK)
  timer.unref()

  return {
    give,
    round,
    async effect(server: string, wish: { to: string; effect: string | null; seconds: number | null; level: number; hidden: boolean }) {
      const unit = stage.ready(server)
      const to = targets(unit, wish.to)
      if (!wish.effect) return say(server, `effect clear ${to}`)
      if (wish.seconds === null && !atLeast(unit.stored.version, ENDLESS_SINCE))
        throw new Refusal(409, m`Ohne Ende geht es erst ab Minecraft 1.19.4`)
      const id = wish.effect.includes(':') ? wish.effect : `minecraft:${wish.effect}`
      await say(server, `effect give ${to} ${id} ${wish.seconds ?? 'infinite'} ${wish.level - 1} ${wish.hidden}`)
    },
    async tops(server: string): Promise<Record<ScoreKind, [name: string, value: number][]>> {
      servers.need(server)
      const found = await Promise.all(SCORE_IDS.map(async (kind) => [kind, [...(await players.tops(server, kind, new Set()))]] as const))
      return Object.fromEntries(found) as Record<ScoreKind, [name: string, value: number][]>
    },
    async sky(server: string, wish: Sky) {
      stage.ready(server)
      if ('time' in wish) await say(server, `time set ${TIMES[wish.time]}`)
      else if ('weather' in wish) await say(server, `weather ${wish.weather}`)
      else await say(server, `difficulty ${wish.difficulty}`)
    },
    async handOut(server: string, id: string, to: string): Promise<Kit> {
      const unit = stage.ready(server)
      const kit = kitOf(unit, id)
      await give(server, to, kit.items)
      return kit
    },
    close: () => clearInterval(timer),
  }
}
