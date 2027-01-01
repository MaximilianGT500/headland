import {
  amountOf,
  CENTIMETERS,
  type Contest,
  type Contests,
  type ContestWish,
  criterionOf,
  GAMES,
  placeOf,
  type Rank,
  ranked,
  scoreOf,
} from '../shared/contests.ts'
import { inner, m, packText, type Text } from '../shared/speech.ts'
import { clean, componentOf, type Setting, SILENT_ANSWER } from '../shared/stage.ts'
import type { Database } from './db.ts'
import type { Dictionary } from './dictionary.ts'
import { missing, reasonOf, Refusal } from './errors.ts'
import type { Live } from './live.ts'
import type { Master } from './master.ts'
import type { Notify } from './notify.ts'
import { newId, type Servers, type Unit } from './servers.ts'
import { inOwn, ownLanguage } from './speech.ts'
import { PLAYER_NAME, type Stage } from './stage.ts'

const SHOWN = 'hl.contest'
const WAY = 'hl.way'
const BAR = 'headland:contest'
const MARK = '#hl'
const MINUTE = 60_000
const KEPT = 40
const LONGEST = 40
const SETTLES = 3000
const CALLS = [5, 1]
const COUNTED = /^(.+) has (-?\d+) \[(.+)\]$/
const MARKED = new RegExp(`^Can't get value of hl\\.\\w+ for ${MARK}(\\d+); none is set$`)
const LOST = /^Unknown scoreboard objective 'hl\.\w+'$/
const NOISE = new RegExp(
  `^(?:Set \\[|Created new objective|Removed objective|Unknown scoreboard objective|Set display slot|Created custom bossbar|Removed custom bossbar|Custom bossbar |No bossbar exists|Nothing changed\\. )|${SILENT_ANSWER.source}`,
)
const SPOKEN = /^(?:\[Not Secure\]|<|\* )/
const WRONG = /^(?:Unknown criterion|Unknown or incomplete|Incorrect argument)|<--\[HERE\]/
const COLORS = ['#ffd23f', '#ff7a18']

interface Row {
  id: string
  server_id: string
  record: string
  state: Contest['state']
}
interface Due {
  uuid: string
  name: string
  kit: string
}
interface Stored extends Omit<Contest, 'id' | 'state'> {
  what: string
  since: number
  due: Due[]
}
interface Running {
  id: string
  server: string
  stored: Stored
  sent: Map<string, number>
  called: Set<number>
  label: string
  audience: string
  busy: boolean
  turn: Promise<void>
}

const headline = ({ title }: Pick<Stored, 'title'>) => clean(title).slice(0, LONGEST).trim()
const rawOf = ({ kind }: ContestWish['game']) => (GAMES[kind].way ? WAY : SHOWN)

export function readCounts(lines: string[], online: Iterable<string>, title: string): Map<string, number> {
  const names = [...online].sort((a, b) => b.length - a.length)
  const counts = new Map<string, number>()
  for (const line of lines) {
    const [, shown = '', value, of] = COUNTED.exec(line) ?? []
    if (of !== title || SPOKEN.test(shown)) continue
    const parts = shown.split(/([\w.*]+)/)
    if (parts.some((part, index) => names.includes(part) && /^\s*[:>»›→]/.test(parts[index + 1]!))) continue
    const name = names.find((entry) => entry === shown) ?? parts.findLast((part) => names.includes(part))
    if (name) counts.set(name, Number(value))
  }
  return counts
}

export type ContestDesk = ReturnType<typeof createContests>

export function createContests(tools: {
  db: Database
  dictionary: Dictionary
  live: Live
  master: Master
  notify: Notify
  servers: Servers
  stage: Stage
}) {
  const { db, dictionary, live, master, notify, servers, stage } = tools
  const active = new Map<string, Running>()
  const pace = { tick: 5000 }
  let timer: NodeJS.Timeout | null = null
  let closed = false
  let asked = 0

  const changed = (server: string) => live.changed(`servers/${server}/contests`)
  const quietly = (server: string, commands: string[]) =>
    commands.length > 0 ? servers.ask(server, commands, NOISE, commands.length, SETTLES) : Promise.resolve([])
  const show = ({ id, state, record }: Pick<Row, 'id' | 'state' | 'record'>): Contest => {
    const { title, minutes, game, startedAt, endsAt, ranks } = JSON.parse(record) as Stored
    return { id, state, title, minutes, game, startedAt, endsAt, ranks }
  }
  const save = ({ id, stored }: Running, state: Contest['state'] = 'running') =>
    closed || db.run('UPDATE contests SET record = ?, state = ? WHERE id = ?', JSON.stringify(stored), state, id)
  const troubled = (unit: Unit) => (error: unknown) => {
    if (!closed) console.error(`${unit.stored.name}:`, packText(reasonOf(error)))
  }

  const nameFor = async (server: string, { kind, what }: ContestWish['game']) => {
    const { needs } = GAMES[kind]
    if (!needs) return ''
    const words = await dictionary.words(server, ownLanguage()).catch(() => null)
    const key = what.replace(/^minecraft:/, '')
    const plain = key.replace(/^[\w.-]+:/, '').replaceAll('_', ' ')
    return words?.[needs][key] ?? words?.item[key] ?? words?.block[key] ?? plain.charAt(0).toUpperCase() + plain.slice(1)
  }
  const goalOf = ({ game, what }: Pick<Stored, 'game' | 'what'>): Text =>
    what ? m`${inner(GAMES[game.kind].title)}: ${what}` : GAMES[game.kind].title
  const minutesOf = (n: number) => ({ n, one: m`Minute`, many: m`Minuten` })
  const minutesLeft = (left: number) => minutesOf(Math.max(1, Math.ceil(left / MINUTE)))
  const labelFor = ({ title, minutes }: Stored, left: number) =>
    left > CALLS[0]! * MINUTE ? inOwn(m`${title}, ${minutesOf(minutes)}`) : inOwn(m`${title}, noch ${minutesLeft(left)}`)
  const secondsOf = (ms: number) => Math.max(1, Math.round(ms / 1000))
  const barFor = (unit: Unit, run: Running, left: number): string[] => {
    const label = labelFor(run.stored, left)
    const audience = [...unit.online.keys()].sort().join(' ')
    const commands = [
      ...(label === run.label ? [] : [`bossbar set ${BAR} name ${componentOf([{ text: label, color: 'yellow' }])}`]),
      ...(audience === '' || audience === run.audience ? [] : [`bossbar set ${BAR} players @a`]),
    ]
    Object.assign(run, { label, audience })
    return commands
  }

  const raise = async (unit: Unit, run: Running, now = Date.now()) => {
    const { server, stored } = run
    const { way } = GAMES[stored.game.kind]
    const raw = rawOf(stored.game)
    const title = JSON.stringify({ text: headline(stored), color: 'gold', bold: true })
    const answers = await servers.ask(
      server,
      [
        `scoreboard objectives remove ${SHOWN}`,
        `scoreboard objectives remove ${WAY}`,
        `scoreboard objectives add ${raw} ${criterionOf(stored.game)}${way ? '' : ` ${title}`}`,
      ],
      new RegExp(`${NOISE.source}|${WRONG.source}`),
      /^Created new objective|<--\[HERE\]/,
      SETTLES,
    )
    if (answers.some((answer) => WRONG.test(answer)))
      throw new Refusal(409, m`Das zählt dieser Server nicht: ${stored.what}`, { 'game.what': m`Das zählt dieser Server nicht` })
    stage.claim(server, true)
    const left = stored.endsAt - now
    Object.assign(run, { label: labelFor(stored, left), audience: '' })
    run.sent = new Map(stored.ranks.map(({ name, value }) => [name, value]))
    const known = stored.ranks.filter(({ name }) => PLAYER_NAME.test(name))
    await quietly(server, [
      ...(way ? [`scoreboard objectives add ${SHOWN} dummy ${title}`] : []),
      `scoreboard objectives setdisplay sidebar ${SHOWN}`,
      `bossbar remove ${BAR}`,
      `bossbar add ${BAR} ${componentOf([{ text: run.label, color: 'yellow' }])}`,
      `bossbar set ${BAR} color yellow`,
      `bossbar set ${BAR} max ${secondsOf(stored.minutes * MINUTE)}`,
      ...barFor(unit, run, left),
      ...stage.settings(unit, [
        { bar: BAR, value: secondsOf(left) },
        ...known.map(({ name, value }) => ({ player: name, objective: raw, value: way ? value * CENTIMETERS : value })),
        ...(way ? known.map(({ name, value }) => ({ player: name, objective: SHOWN, value })) : []),
      ]),
    ])
    stored.since = unit.startedAt ?? 0
    save(run)
  }
  const lower = async ({ server }: Running) => {
    stage.claim(server, false)
    if (servers.units.get(server)?.state === 'running')
      await quietly(server, [`scoreboard objectives remove ${SHOWN}`, `scoreboard objectives remove ${WAY}`, `bossbar remove ${BAR}`])
  }

  const count = async (unit: Unit, run: Running): Promise<Setting[] | null> => {
    const { stored, server } = run
    if (unit.online.size === 0) return []
    const raw = rawOf(stored.game)
    const title = raw === WAY ? WAY : headline(stored)
    asked += 1
    const mark = `${MARK}${asked}`
    const lines = await servers.ask(
      server,
      [`execute as @a run scoreboard players get @s ${raw}`, `scoreboard players get ${mark} ${raw}`],
      new RegExp(`${MARKED.source}|${LOST.source}|^.+ has -?\\d+ \\[${title.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}\\]$`, 'u'),
      new RegExp(`for ${mark}; none is set$`),
      SETTLES,
    )
    if (lines.some((line) => LOST.test(line))) stored.since = -1
    if (!MARKED.test(lines.at(-1) ?? '')) return null
    let moved = false
    const settings: Setting[] = []
    for (const [name, sum] of readCounts(lines, unit.online.keys(), title)) {
      const { uuid } = unit.online.get(name)!
      const value = scoreOf(stored.game.kind, sum)
      const known = stored.ranks.find((rank) => rank.uuid === uuid)
      if (known?.value === value && known.name === name) continue
      moved = true
      if (known) Object.assign(known, { name, value })
      else stored.ranks.push({ uuid, name, value })
      if (raw === WAY && run.sent.get(name) !== value && PLAYER_NAME.test(name)) settings.push({ player: name, objective: SHOWN, value })
      run.sent.set(name, value)
    }
    if (!moved) return []
    stored.ranks.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name))
    save(run)
    changed(server)
    return settings
  }

  const deliver = async (unit: Unit, { title }: Stored, { uuid, kit: id }: Due): Promise<boolean> => {
    const kit = unit.stored.settings.kits.find((entry) => entry.id === id)
    if (!kit) return true
    const here = [...unit.online].find(([, guest]) => guest.uuid === uuid)?.[0]
    if (!here || unit.state !== 'running') return false
    try {
      await master.give(unit.stored.id, here, kit.items)
      stage.whisper(unit.stored.id, here, inOwn(m`Dein Preis für ${title}: ${kit.name}`), 'gold')
      return true
    } catch (error) {
      troubled(unit)(error)
      return unit.online.has(here)
    }
  }
  const award = async (unit: Unit, stored: Stored) => {
    const { prizes, everyone } = stored.game
    const wanted = stored.ranks.flatMap(({ uuid, name }, index): Due[] =>
      [prizes[placeOf(stored.ranks, index) - 1], everyone].filter((kit): kit is string => Boolean(kit)).map((kit) => ({ uuid, name, kit })),
    )
    stored.due = []
    for (const entry of wanted) if (!(await deliver(unit, stored, entry))) stored.due.push(entry)
  }
  const lineOf = ({ game, ranks, what }: Stored, { name, value }: Rank, index: number) =>
    `${placeOf(ranks, index)}. ${name}: ${inOwn(amountOf(game, value, what))}`

  const honor = (unit: Unit, stored: Stored) => {
    const { game, ranks, title, what } = stored
    const { id } = unit.stored
    const winners = ranks.filter((_rank, index) => placeOf(ranks, index) === 1).map(({ name }) => name)
    const names = winners.join(', ')
    const amount = winners.length > 0 ? inner(amountOf(game, ranks[0]!.value, what)) : ''
    const board = ranks.slice(0, 5).map((rank, index) => lineOf(stored, rank, index))
    const nobody = m`Niemand hat etwas geschafft`
    if (unit.state === 'running') {
      stage.announce(id, {
        way: 'title',
        text: (names || title).slice(0, 60),
        under: inOwn(winners.length > 1 ? m`gewinnen ${title} (${amount})` : winners.length > 0 ? m`gewinnt ${title} (${amount})` : nobody),
        colors: COLORS,
        bold: true,
        italic: false,
        seconds: 6,
        bar: 'yellow',
      })
      for (const [index, line] of board.entries()) stage.whisper(id, '@a', line, index === 0 ? 'gold' : 'yellow')
      if (names) servers.send(id, 'playsound minecraft:ui.toast.challenge_complete master @a ~ ~ ~ 1 1 1')
    }
    notify.meet(
      unit,
      winners.length > 1 ? m`${names} gewinnen ${title}` : winners.length > 0 ? m`${names} gewinnt ${title}` : m`${title} ist vorbei`,
      winners.length > 0 ? m`${board.join('\n')}` : nobody,
    )
  }
  const finish = async (unit: Unit, run: Running, counts: boolean) => {
    const { stored, server } = run
    if (counts && unit.state === 'running') await count(unit, run).catch(troubled(unit))
    if (!active.delete(server)) return
    stored.endsAt = Math.min(stored.endsAt, Date.now())
    stored.ranks = ranked(stored.ranks)
    save(run, counts ? 'over' : 'void')
    await lower(run).catch(troubled(unit))
    if (counts) {
      honor(unit, stored)
      await award(unit, stored).catch(troubled(unit))
      save(run, 'over')
    } else if (unit.state === 'running') stage.whisper(server, '@a', inOwn(m`${stored.title} ist abgebrochen.`), 'gray')
    changed(server)
    for (const { id } of db
      .all<{ id: string }>("SELECT id FROM contests WHERE server_id = ? AND state <> 'running' ORDER BY at DESC", server)
      .slice(KEPT))
      db.run('DELETE FROM contests WHERE id = ?', id)
  }

  const take = <T>(run: Running, work: () => Promise<T>): Promise<T> => {
    run.busy = true
    const turn = work().finally(() => {
      run.busy = false
    })
    run.turn = turn.then(
      () => undefined,
      () => undefined,
    )
    return turn
  }
  const move = async (unit: Unit, run: Running, now: number) => {
    const { server, stored } = run
    const left = stored.endsAt - now
    if (unit.state !== 'running') return left <= 0 ? finish(unit, run, true) : undefined
    if (stored.since !== (unit.startedAt ?? 0)) await raise(unit, run, now)
    if (left <= 0) return finish(unit, run, true)
    if (left < pace.tick) servers.later(left, () => void step(run))
    const settings = (await count(unit, run)) ?? []
    await quietly(server, [
      ...barFor(unit, run, left),
      ...stage.settings(unit, [...(unit.online.size > 0 ? [{ bar: BAR, value: secondsOf(left) }] : []), ...settings]),
    ])
    for (const minutes of CALLS)
      if (left <= minutes * MINUTE && left > (minutes - 0.5) * MINUTE && !run.called.has(minutes) && stored.minutes > minutes) {
        run.called.add(minutes)
        stage.whisper(server, '@a', inOwn(m`${stored.title}: noch ${minutesOf(minutes)}`), 'gold')
      }
  }
  const step = async (run: Running, now = Date.now()) => {
    const unit = servers.units.get(run.server)
    if (!unit) return void active.delete(run.server)
    if (run.busy || closed || active.get(run.server) !== run) return
    await take(run, () => move(unit, run, now)).catch(troubled(unit))
  }
  const wind = () => {
    if (timer) clearTimeout(timer)
    timer = null
    if (closed || active.size === 0) return
    timer = setTimeout(async () => {
      await Promise.all([...active.values()].map((run) => step(run)))
      wind()
    }, pace.tick)
    timer.unref()
  }
  const runFor = (id: string, server: string, stored: Stored): Running => ({
    id,
    server,
    stored,
    sent: new Map(),
    called: new Set(),
    label: '',
    audience: '',
    busy: false,
    turn: Promise.resolve(),
  })

  const begin = async (server: string, wish: ContestWish, date: { id: string; at: number } | null = null): Promise<string> => {
    const unit = stage.ready(server)
    if (active.has(server)) throw new Refusal(409, m`Gerade läuft schon ein Wettbewerb`)
    const now = Date.now()
    const run = runFor(newId(10), server, {
      ...wish,
      what: '',
      startedAt: now,
      endsAt: (date?.at ?? now) + wish.minutes * MINUTE,
      ranks: [],
      since: -1,
      due: [],
    })
    const { stored } = run
    active.set(server, run)
    db.run(
      'INSERT INTO contests (id, server_id, date_id, date_at, at, record, state) VALUES (?, ?, ?, ?, ?, ?, ?)',
      run.id,
      server,
      date?.id ?? null,
      date?.at ?? null,
      now,
      JSON.stringify(stored),
      'running',
    )
    try {
      await take(run, async () => {
        stored.what = await nameFor(server, wish.game)
        await raise(unit, run, now)
      })
    } catch (error) {
      active.delete(server)
      stage.claim(server, false)
      if (date) save(run, 'void')
      else db.run('DELETE FROM contests WHERE id = ?', run.id)
      throw error
    }
    const goal = inner(goalOf(stored))
    stage.announce(server, {
      way: 'title',
      text: wish.title,
      under: inOwn(m`${goal}, ${minutesOf(wish.minutes)}`),
      colors: COLORS,
      bold: true,
      italic: false,
      seconds: 6,
      bar: 'yellow',
    })
    stage.whisper(server, '@a', inOwn(m`${wish.title} beginnt. ${goal}. Der Stand steht rechts im Bild.`), 'gold')
    changed(server)
    wind()
    return run.id
  }

  const payDue = async (unit: Unit) => {
    for (const { id, record } of db.all<Row>("SELECT * FROM contests WHERE server_id = ? AND state = 'over'", unit.stored.id)) {
      const stored = JSON.parse(record) as Stored
      for (const entry of [...stored.due]) {
        if (!(await deliver(unit, stored, entry))) continue
        stored.due = stored.due.filter((other) => other !== entry)
        if (!closed) db.run('UPDATE contests SET record = ? WHERE id = ?', JSON.stringify(stored), id)
      }
    }
  }
  const paying = new Map<string, Promise<void>>()
  const catchUp = (unit: Unit) => {
    const { id } = unit.stored
    const next = (paying.get(id) ?? Promise.resolve()).then(() => payDue(unit)).catch(troubled(unit))
    paying.set(id, next)
    void next.then(() => paying.get(id) === next && paying.delete(id))
  }
  servers.bus.on('joined', (unit, player) => {
    servers.later(SETTLES, () => {
      if (!unit.online.has(player)) return
      const run = active.get(unit.stored.id)
      if (run && !run.busy && PLAYER_NAME.test(player)) {
        const { endsAt, title } = run.stored
        const left = minutesLeft(endsAt - Date.now())
        stage.whisper(unit.stored.id, player, inOwn(m`${title} läuft noch ${left}. ${inner(goalOf(run.stored))}.`), 'gold')
      }
      catchUp(unit)
    })
  })

  return {
    pace,
    begin,
    step: async (server: string, now = Date.now()) => {
      const run = active.get(server)
      if (!run) return
      while (run.busy) await run.turn
      await step(run, now)
    },
    open() {
      for (const { id, server_id: server, record } of db.all<Row>("SELECT * FROM contests WHERE state = 'running'")) {
        active.set(server, runFor(id, server, JSON.parse(record) as Stored))
        stage.claim(server, true)
      }
      wind()
    },
    did: (date: string, at: number) => db.get('SELECT 1 FROM contests WHERE date_id = ? AND date_at = ?', date, at) !== undefined,
    state(server: string): Contests {
      servers.need(server)
      const run = active.get(server)
      return {
        running: run ? show({ id: run.id, state: 'running', record: JSON.stringify(run.stored) }) : null,
        past: db.all<Row>("SELECT * FROM contests WHERE server_id = ? AND state = 'over' ORDER BY at DESC LIMIT 20", server).map(show),
      }
    },
    whatOf: (contest: string) => {
      const row = db.get<Row>('SELECT * FROM contests WHERE id = ?', contest)
      return row ? (JSON.parse(row.record) as Stored).what : ''
    },
    async stop(server: string, counts: boolean): Promise<string> {
      const run = active.get(server)
      if (!run) throw missing(m`Dieser Wettbewerb`)
      while (run.busy) await run.turn
      if (active.get(server) !== run) throw missing(m`Dieser Wettbewerb`)
      await take(run, () => finish(servers.need(server), run, counts))
      return run.stored.title
    },
    drop(server: string, id: string) {
      if (db.run("DELETE FROM contests WHERE server_id = ? AND id = ? AND state <> 'running'", server, id) === 0)
        throw missing(m`Dieser Wettbewerb`)
      changed(server)
    },
    close() {
      closed = true
      if (timer) clearTimeout(timer)
    },
  }
}
