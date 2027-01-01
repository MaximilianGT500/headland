import { randomBytes, randomUUID } from 'node:crypto'
import { inner, m, packText, type Text } from '../shared/speech.ts'
import type { Hook, NotifyEvent } from '../shared/types.ts'
import type { Backups } from './backups.ts'
import { checkTarget, deliver, TOGETHER, type Message } from './channels.ts'
import type { Database } from './db.ts'
import { missing, Refusal, textOf } from './errors.ts'
import type { Live } from './live.ts'
import type { Told } from './push.ts'
import type { Servers, Unit } from './servers.ts'
import { inOwn } from './speech.ts'
import type { Stats } from './stats.ts'

const HIGH = 0.95
const LONG = 5 * 60 * 1000
const TIGHT = 5 * 1024 ** 3
const SLOW = 55
const NEW = 5000
const MOST_WAITING = 200

export interface StoredHook extends Omit<Hook, 'signed' | 'keyed'> {
  token: string | null
  secret: string | null
}

export interface HookInput {
  name: string
  kind: Hook['kind']
  target: string
  token?: string | undefined
  board: boolean
  events: NotifyEvent[]
  servers: string[]
}

export type Notify = ReturnType<typeof createNotify>

export function createNotify({
  db,
  servers,
  backups,
  stats,
  live,
}: {
  db: Database
  live: Live
  servers: Servers
  backups: Backups
  stats: Stats
}) {
  let hooks = db.readSetting<StoredHook[]>('hooks') ?? []
  const queues = new Map<string, Promise<void>>()
  const waiting = new Map<string, Message[]>()
  const alarms = new Map<string, { since: number; told: boolean }>()

  let closed = false
  let listener: (told: Told) => void = () => undefined

  const store = () => {
    if (!closed) db.writeSetting('hooks', hooks)
  }
  const show = ({ secret, token, ...hook }: StoredHook): Hook => ({
    ...hook,
    target: hook.kind === 'telegram' ? hook.target : `${new URL(hook.target).origin}/…${hook.target.slice(-6)}`,
    keyed: token !== null,
    signed: secret !== null,
  })

  const enqueue = (hook: StoredHook, message: Message) => {
    const list = waiting.get(hook.id)
    if (list) {
      if (list.length < MOST_WAITING) list.push(message)
      return
    }
    waiting.set(hook.id, [message])
    const before = queues.get(hook.id) ?? Promise.resolve()
    queues.set(
      hook.id,
      before.then(async () => {
        await new Promise((done) => setTimeout(done, TOGETHER[hook.kind] > 1 ? 700 : 0))
        const messages = waiting.get(hook.id) ?? []
        waiting.delete(hook.id)
        const size = TOGETHER[hook.kind]
        let problem: Text | null = null
        for (let start = 0; start < messages.length; start += size)
          await deliver(hook, messages.slice(start, start + size)).catch((error: unknown) => (problem = textOf(error)))
        if (packText(hook.lastError) !== packText(problem)) {
          hook.lastError = problem
          store()
        }
      }),
    )
  }

  const tell = (
    event: NotifyEvent,
    unit: Unit | null,
    title: Text,
    text: Text = '',
    player: string | null = null,
    ref: string | null = null,
    user: string | null = null,
  ) => {
    const message = { event, title: inOwn(title), text: inOwn(text), player }
    const server = unit ? { id: unit.stored.id, name: unit.stored.name } : null
    for (const hook of hooks)
      if (hook.events.includes(event) && (hook.servers.length === 0 || !server || hook.servers.includes(server.id)))
        enqueue(hook, { ...message, server })
    const face = (player && unit?.online.get(player)?.uuid) || null
    const told: Told = { event, server, title: message.title, text: message.text, player, face, ref, user }
    listener(told)
    live.publish('told', told)
  }

  servers.bus.on('ready', (unit) => tell('start', unit, m`${unit.stored.name} läuft`))
  servers.bus.on('stopped', (unit) => tell('stop', unit, m`${unit.stored.name} ist gestoppt`))
  servers.bus.on('crashed', (unit) =>
    tell(
      'crash',
      unit,
      m`${unit.stored.name} ist abgestürzt`,
      unit.problem ? m`${inner(unit.problem.title)}. ${inner(unit.problem.text)}` : '',
    ),
  )
  servers.bus.on('joined', (unit, player) => {
    tell('join', unit, m`${player} ist da`, m`${unit.online.size} von ${unit.slots} online`, player)
    const uuid = unit.online.get(player)?.uuid ?? ''
    const known = db.get<{ first_at: number; visits: number }>(
      `SELECT first_at, (SELECT count(*) FROM visits WHERE server_id = players.server_id AND uuid = players.uuid) AS visits
       FROM players WHERE server_id = ? AND uuid = ?`,
      unit.stored.id,
      uuid,
    )
    if (known && known.visits === 1 && known.first_at > Date.now() - NEW)
      tell('newcomer', unit, m`${player} ist zum ersten Mal da`, '', player)
  })
  servers.bus.on('left', (unit, player) =>
    tell('leave', unit, m`${player} ist weg`, m`${unit.online.size} von ${unit.slots} online`, player),
  )
  servers.bus.on('chatted', (unit, player, text) => tell('chat', unit, m`${player}`, m`${text}`, player))
  servers.bus.on('died', (unit, player, text) => tell('death', unit, m`${player} ${text}`, '', player))
  servers.bus.on('achieved', (unit, player, feat) => tell('feat', unit, m`${player} hat „${feat}“ geschafft`, '', player))
  backups.onResult((unit, problem, backup) => {
    if (problem) tell('backup', unit, m`Backup von ${unit.stored.name} ist gescheitert`, problem)
    else if (backup && backup.reason !== 'restore') tell('backup', unit, m`Backup von ${unit.stored.name} ist fertig`)
  })

  const lateBackup = (unit: Unit, problem: Text) =>
    tell('backup', unit, m`Die Backups von ${unit.stored.name} erreichen die Fernsicherung nicht`, problem)

  const watch = (key: string, high: boolean, wait: number, begin: () => void, end: () => void) => {
    const alarm = alarms.get(key)
    if (!high) {
      if (alarm?.told) end()
      alarms.delete(key)
      return
    }
    if (!alarm) alarms.set(key, { since: Date.now(), told: false })
    else if (!alarm.told && Date.now() - alarm.since >= wait) {
      alarm.told = true
      begin()
    }
  }

  const timer = setInterval(() => {
    for (const unit of servers.units.values()) {
      const { id, name, settings } = unit.stored
      const tick = unit.state === 'running' && unit.online.size > 0 ? (unit.stats?.tick ?? 0) : 0
      watch(
        `${id}:tick`,
        tick > SLOW,
        LONG / 2,
        () => tell('lag', unit, m`${name} ruckelt`, m`Ein Tick dauert gerade ${Math.round(tick)} ms, ab 50 ms merken es die Spieler.`),
        () => tell('lag', unit, m`${name} läuft wieder rund`),
      )
      const full = unit.stats ? unit.stats.used / unit.stats.limit > HIGH : false
      const busy = unit.stats && settings.cpus > 0 ? unit.stats.cpu / 100 / settings.cpus > HIGH : false
      watch(
        `${id}:ram`,
        full,
        LONG,
        () => tell('resources', unit, m`${name} hat kaum noch RAM`, m`Seit fünf Minuten sind über 95 % belegt.`),
        () => tell('resources', unit, m`${name} hat wieder genug RAM`),
      )
      watch(
        `${id}:cpu`,
        busy,
        LONG,
        () => tell('resources', unit, m`${name} lastet die CPU aus`, m`Seit fünf Minuten liegt die Last über 95 % der Grenze.`),
        () => tell('resources', unit, m`${name} hat wieder Luft bei der CPU`),
      )
    }
    void stats.host(null).then(
      ({ disk, diskUsed }) => {
        const free = disk - diskUsed
        watch(
          'disk',
          free < TIGHT,
          0,
          () => tell('resources', null, m`Der Speicherplatz wird knapp`, m`Es sind noch ${{ bytes: free }} frei.`),
          () => tell('resources', null, m`Es ist wieder genug Speicherplatz da`),
        )
      },
      () => undefined,
    )
  }, 60_000)
  timer.unref()

  const find = (id: string) => {
    const hook = hooks.find((entry) => entry.id === id)
    if (!hook) throw missing(m`Diese Benachrichtigung`)
    return hook
  }
  return {
    lateBackup,
    listen: (work: (told: Told) => void) => void (listener = work),
    meet: (unit: Unit, title: Text, text: Text) => tell('date', unit, title, text),
    wish: (unit: Unit, title: Text, text: Text, ref: string) => tell('request', unit, title, text, null, ref),
    weekly: (unit: Unit, title: Text, text: Text) => tell('weekly', unit, title, text),
    task: (unit: Unit, title: Text, text: Text) => tell('task', unit, title, text),
    update: (unit: Unit | null, title: Text, text: Text) => tell('update', unit, title, text),
    node: (title: Text, text: Text) => tell('node', null, title, text),
    login: (title: Text, text: Text, user: string | null) => tell('login', null, title, text, null, null, user),
    knock: (unit: Unit, title: Text, text: Text, player: string) => tell('knock', unit, title, text, player, player),
    gate: (unit: Unit, title: Text, text: Text, player: string | null = null) => tell('gate', unit, title, text, player),
    list: () => hooks.map(show),
    all: () => hooks,
    problems: () => Object.fromEntries(hooks.map(({ id, lastError }) => [id, lastError])),
    replace(given: StoredHook[]) {
      hooks = given.map((hook) => ({ ...hook, lastError: hooks.find(({ id }) => id === hook.id)?.lastError ?? null }))
      store()
    },
    add({ token, ...input }: HookInput) {
      checkTarget(input.kind, input.target, token || null)
      const hook: StoredHook = {
        ...input,
        id: randomUUID(),
        token: token || null,
        secret: input.kind === 'json' ? randomBytes(24).toString('hex') : null,
        lastError: null,
      }
      hooks.push(hook)
      store()
      return { hook: show(hook), secret: hook.secret }
    },
    change(id: string, { token, ...input }: HookInput) {
      const hook = find(id)
      const target = input.target.includes('…') ? hook.target : input.target
      const moved = hook.kind === 'ntfy' && URL.canParse(target) && new URL(target).origin !== new URL(hook.target).origin
      const kept = token || (moved ? null : hook.token)
      checkTarget(hook.kind, target, kept)
      Object.assign(hook, { ...input, kind: hook.kind, target, token: kept, lastError: null })
      store()
      return show(hook)
    },
    remove(id: string) {
      find(id)
      hooks = hooks.filter((entry) => entry.id !== id)
      store()
    },
    async test(id: string) {
      const hook = find(id)
      try {
        await deliver(hook, [
          {
            event: 'start',
            server: null,
            title: inOwn(m`Headland ist verbunden`),
            text: inOwn(m`So sehen Benachrichtigungen aus.`),
            player: null,
          },
        ])
        hook.lastError = null
      } catch (error) {
        hook.lastError = textOf(error)
        throw new Refusal(502, m`Das kam nicht an: ${inner(textOf(error))}`)
      } finally {
        store()
      }
    },
    custom(unit: Unit, text: string) {
      const server = { id: unit.stored.id, name: unit.stored.name }
      for (const hook of hooks)
        if (hook.servers.length === 0 || hook.servers.includes(server.id))
          enqueue(hook, { event: 'start', server, title: text.slice(0, 250), text: '', player: null })
    },
    close() {
      closed = true
      clearInterval(timer)
    },
    settled: () => Promise.all(queues.values()),
  }
}
