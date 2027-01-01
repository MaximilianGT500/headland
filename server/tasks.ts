import { randomUUID } from 'node:crypto'
import { inner, m, packText, unpackText, type Text } from '../shared/speech.ts'
import type { Step, Task, TaskInput } from '../shared/types.ts'
import type { Backups } from './backups.ts'
import type { Content } from './content.ts'
import { nextRun, parseCron } from './cron.ts'
import type { Database } from './db.ts'
import { missing, textOf } from './errors.ts'
import type { Live } from './live.ts'
import type { Notify } from './notify.ts'
import { isUp, type Servers, type Unit } from './servers.ts'
import { inOwn } from './speech.ts'
import type { Stage } from './stage.ts'

const WARNINGS = [1800, 900, 600, 300, 180, 120, 60, 30, 10, 5, 3, 2, 1]
const SLOW_TICK = 50
const MINUTE = 60_000
const MOST_AT_ONCE = 20
const LIGHT = new Set<Step['kind']>(['command', 'say', 'announce', 'notify', 'wait'])

interface Loaded extends Task {
  server: string
  firedFor: number | null
  running: Set<string>
}

export type Tasks = ReturnType<typeof createTasks>

const onItsWay = ({ state }: Unit) => state === 'starting' || state === 'stopping'

export const spoken = (seconds: number): Text =>
  seconds >= 60 ? { n: seconds / 60, one: m`Minute`, many: m`Minuten` } : { n: seconds, one: m`Sekunde`, many: m`Sekunden` }

export function warningsFor(seconds: number): { wait: number; left: number }[] {
  const marks = [seconds, ...WARNINGS.filter((mark) => mark < seconds)]
  return marks.map((left, index) => ({ left, wait: left - (marks[index + 1] ?? 0) }))
}

export function createTasks(tools: {
  db: Database
  servers: Servers
  backups: Backups
  notify: Notify
  live: Live
  content: Content
  stage: Stage
}) {
  const { db, servers, backups, notify, live, content, stage } = tools
  const tasks = new Map<string, Loaded>()
  const laggy = new Map<string, number>()
  let closed = false

  const plan = (task: Loaded, from = Date.now()) => {
    const { trigger } = task
    task.nextAt =
      !task.on || trigger.kind === 'event'
        ? null
        : trigger.kind === 'cron'
          ? nextRun(parseCron(trigger.cron), from)
          : from + trigger.minutes * MINUTE
  }
  const resume = (task: Loaded, now = Date.now()) => {
    plan(task, now)
    if (task.nextAt === null || task.trigger.kind !== 'every' || task.ranAt === null) return
    task.nextAt = Math.min(task.nextAt, Math.max(now + MINUTE, task.ranAt + task.trigger.minutes * MINUTE))
  }
  const show = ({ server: _server, firedFor: _firedFor, running: _running, ...task }: Loaded): Task => task
  const changed = (server: string) => live.changed(`servers/${server}/tasks`)

  interface Row {
    id: string
    server_id: string
    record: string
    ran_at: number | null
    result: string | null
  }
  const take = (row: Row) => {
    const input = JSON.parse(row.record) as TaskInput
    const task: Loaded = {
      ...input,
      id: row.id,
      server: row.server_id,
      ranAt: row.ran_at,
      result: unpackText(row.result),
      nextAt: null,
      firedFor: null,
      running: new Set(),
    }
    resume(task)
    tasks.set(task.id, task)
  }
  db.all<Row>('SELECT * FROM tasks').forEach(take)

  const pause = (seconds: number) => new Promise((done) => void setTimeout(done, seconds * 1000).unref())

  const countdown = async (unit: Unit, minutes: number, what: Text) => {
    if (minutes <= 0) return
    for (const { left, wait } of warningsFor(minutes * 60)) {
      if (unit.online.size === 0 || unit.state !== 'running') return
      servers.send(unit.stored.id, `say ${inOwn(m`${inner(what)} in ${spoken(left)}`)}`)
      await pause(wait)
    }
  }

  const act = async (unit: Unit, step: Step, fill: (text: string) => string) => {
    const { id } = unit.stored
    switch (step.kind) {
      case 'command':
        return servers.send(id, fill(step.text).replace(/^\//, ''))
      case 'say':
        return servers.send(id, `say ${fill(step.text)}`)
      case 'announce':
        return stage.announce(id, { ...step.announce, text: fill(step.announce.text), under: fill(step.announce.under) })
      case 'wait':
        return pause(step.seconds)
      case 'backup':
        return backups.start(id, 'task', '').done
      case 'notify':
        return notify.custom(unit, fill(step.text))
      case 'update':
        if ((await content.checkUpdates(id)) > 0) await content.update(id, [], step.careful).done
        return
      case 'start':
        if (!isUp(unit.state)) await servers.power(id, 'start')
        return
      case 'stop':
        if (unit.state !== 'running') return
        await countdown(unit, step.warn, m`Der Server stoppt`)
        if (unit.state !== 'running') return
        await servers.power(id, 'stop')
        await servers.settled(id, 180_000)
        return
      case 'restart':
        if (unit.state !== 'running') return
        await countdown(unit, step.warn, m`Neustart`)
        if (unit.state !== 'running') return
        await servers.power(id, 'restart')
        for (let waited = 0; waited < 600 && onItsWay(unit); waited++) await pause(1)
    }
  }

  const run = async (task: Loaded, player = '') => {
    const { running } = task
    if (running.has(player) || running.size >= MOST_AT_ONCE) return
    if (running.size > 0 && !(player && task.steps.every(({ kind }) => LIGHT.has(kind)))) return
    const unit = servers.units.get(task.server)
    if (!unit) return
    running.add(player)
    const known: Record<string, () => string> = {
      '{player}': () => player,
      '{players}': () => String(unit.online.size),
      '{server}': () => unit.stored.name,
    }
    const fill = (text: string) => text.replace(/\{(?:players?|server)\}/g, (found) => known[found]!())
    const gone = () => closed || tasks.get(task.id) !== task
    const before = task.result
    try {
      for (const step of task.steps) {
        if (gone()) return
        await act(unit, step, fill)
      }
      task.result = null
    } catch (error) {
      task.result = textOf(error)
      if (packText(task.result) !== packText(before)) notify.task(unit, m`Aufgabe „${task.name}“ ist gescheitert`, task.result)
    } finally {
      running.delete(player)
      task.ranAt = Date.now()
      if (!gone()) {
        db.run('UPDATE tasks SET ran_at = ?, result = ? WHERE id = ?', task.ranAt, packText(task.result), task.id)
        if (task.trigger.kind === 'every') plan(task)
        changed(task.server)
      }
    }
  }

  const fire = (unit: Unit, event: string, player = '') => {
    for (const task of tasks.values())
      if (task.on && task.server === unit.stored.id && task.trigger.kind === 'event' && task.trigger.event === event) void run(task, player)
  }
  servers.bus.on('ready', (unit) => fire(unit, 'start'))
  servers.bus.on('stopped', (unit) => fire(unit, 'stop'))
  servers.bus.on('crashed', (unit) => fire(unit, 'crash'))
  servers.bus.on('joined', (unit, player) => fire(unit, 'join', player))
  servers.bus.on('left', (unit, player) => fire(unit, 'leave', player))

  const tick = () => {
    const now = Date.now()
    for (const unit of servers.units.values()) {
      const { id } = unit.stored
      const slow = unit.state === 'running' && (unit.stats?.tick ?? 0) > SLOW_TICK
      if (!slow) laggy.delete(id)
      else if (!laggy.has(id)) laggy.set(id, now)
    }
    for (const task of tasks.values()) {
      if (!task.on) continue
      if (task.nextAt !== null && task.nextAt <= now) {
        task.nextAt = null
        void run(task)
        if (task.trigger.kind === 'cron') plan(task, now)
        changed(task.server)
        continue
      }
      if (task.trigger.kind !== 'event' || (task.trigger.event !== 'empty' && task.trigger.event !== 'lag')) continue
      const unit = servers.units.get(task.server)
      const since = task.trigger.event === 'empty' ? (unit?.state === 'running' ? unit.emptySince : null) : (laggy.get(task.server) ?? null)
      if (since !== null && task.firedFor !== since && now - since >= task.trigger.minutes * MINUTE) {
        task.firedFor = since
        void run(task)
      }
    }
  }
  const timer = setInterval(tick, 1000)
  timer.unref()

  const find = (server: string, id: string) => {
    const task = tasks.get(id)
    if (!task || task.server !== server) throw missing(m`Diese Aufgabe`)
    return task
  }

  return {
    tick,
    list: (server: string) =>
      [...tasks.values()]
        .filter((task) => task.server === server)
        .map(show)
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    add(server: string, input: TaskInput): Task {
      servers.need(server)
      const task: Loaded = {
        ...input,
        id: randomUUID(),
        server,
        ranAt: null,
        result: null,
        nextAt: null,
        firedFor: null,
        running: new Set(),
      }
      plan(task)
      db.run('INSERT INTO tasks (id, server_id, record) VALUES (?, ?, ?)', task.id, server, JSON.stringify(input))
      tasks.set(task.id, task)
      changed(server)
      return show(task)
    },
    change(server: string, id: string, input: TaskInput): Task {
      const task = find(server, id)
      Object.assign(task, input, { firedFor: null })
      plan(task)
      db.run('UPDATE tasks SET record = ? WHERE id = ?', JSON.stringify(input), id)
      changed(server)
      return show(task)
    },
    remove(server: string, id: string) {
      find(server, id)
      tasks.delete(id)
      db.run('DELETE FROM tasks WHERE id = ?', id)
      changed(server)
    },
    runNow(server: string, id: string) {
      const task = find(server, id)
      void run(task)
    },
    copy(from: string, to: string) {
      for (const { name, on, trigger, steps } of this.list(from)) this.add(to, { name, on, trigger, steps })
    },
    load: (server: string) => db.all<Row>('SELECT * FROM tasks WHERE server_id = ?', server).forEach(take),
    forget(server: string) {
      for (const [id, task] of tasks) if (task.server === server) tasks.delete(id)
    },
    close() {
      closed = true
      clearInterval(timer)
    },
  }
}
