import { m, packText } from '../shared/speech.ts'
import type { Poll } from '../shared/stage.ts'
import type { PollsState } from '../shared/types.ts'
import type { Database } from './db.ts'
import { reasonOf, Refusal } from './errors.ts'
import type { Live } from './live.ts'
import type { Servers, Unit } from './servers.ts'
import { inOwn } from './speech.ts'
import { PLAYER_NAME, type Stage } from './stage.ts'

const MINUTE = 60_000
const HOUR = 3600
const KEPT = 20

export type Greeter = ReturnType<typeof createGreeter>

export function marksOf(seconds: number, hours: number, again: boolean): number {
  const done = Math.floor(seconds / (hours * HOUR))
  return again ? done : Math.min(1, done)
}

export function createGreeter({ db, live, servers, stage }: { db: Database; live: Live; servers: Servers; stage: Stage }) {
  const waits = new Map<string, number>()
  const polls = new Map<string, { poll: Poll; votes: Map<string, number>; timer: NodeJS.Timeout }>()
  const changed = (server: string) => live.changed(`servers/${server}/polls`)

  const fill = (unit: Unit, player: string) => (text: string) =>
    text
      .replaceAll('{player}', player)
      .replaceAll('{players}', String(unit.online.size))
      .replaceAll('{server}', () => unit.stored.name)
  const run = (unit: Unit, commands: string, player: string) => {
    for (const command of commands.split('\n')) {
      const line = fill(unit, player)(command).trim().replace(/^\//, '')
      if (line) servers.send(unit.stored.id, line)
    }
  }

  const vote = (unit: Unit, player: string, text: string): boolean => {
    const running = polls.get(unit.stored.id)
    const choice = Number(/^!?(\d)$/.exec(text)?.[1] ?? 0)
    if (!running || choice < 1 || choice > running.poll.options.length) return false
    running.votes.set(player.toLowerCase(), choice - 1)
    running.poll.votes = running.poll.options.map((_, index) => [...running.votes.values()].filter((entry) => entry === index).length)
    stage.whisper(unit.stored.id, player, inOwn(m`Deine Stimme zählt für: ${running.poll.options[choice - 1]!}`), 'green')
    changed(unit.stored.id)
    return true
  }

  const answer = (unit: Unit, player: string, text: string) => {
    const word = text.split(/\s/, 1)[0]!.toLowerCase()
    const reply = unit.stored.settings.replies.find((entry) => entry.word.toLowerCase() === word)
    if (!reply) return
    const key = `${unit.stored.id} ${word} ${reply.to === 'all' ? '' : player}`
    if ((waits.get(key) ?? 0) > Date.now()) return
    waits.set(key, Date.now() + reply.pause * 1000)
    if (waits.size > 5000) for (const [entry, until] of waits) if (until < Date.now()) waits.delete(entry)
    if (reply.answer) stage.whisper(unit.stored.id, reply.to === 'all' ? '@a' : player, fill(unit, player)(reply.answer))
    if (reply.command) run(unit, reply.command, player)
  }

  servers.bus.on('chatted', (unit, player, said) => {
    if (!unit.online.has(player) || !PLAYER_NAME.test(player)) return
    const text = said.trim()
    if (!vote(unit, player, text)) answer(unit, player, text)
  })

  const finish = (server: string, tell: boolean) => {
    const running = polls.get(server)
    if (!running) return
    clearTimeout(running.timer)
    polls.delete(server)
    const { poll } = running
    poll.over = true
    poll.endsAt = Date.now()
    if (servers.units.has(server)) {
      db.run('INSERT INTO polls (server_id, at, record) VALUES (?, ?, ?)', server, poll.startedAt, JSON.stringify(poll))
      db.run(
        'DELETE FROM polls WHERE server_id = ? AND at NOT IN (SELECT at FROM polls WHERE server_id = ? ORDER BY at DESC LIMIT ?)',
        server,
        server,
        KEPT,
      )
    }
    if (tell && servers.units.get(server)?.state === 'running') {
      const best = Math.max(...poll.votes)
      const winners = poll.options.filter((_, index) => poll.votes[index] === best)
      stage.whisper(server, '@a', inOwn(m`Die Umfrage ist zu Ende: ${poll.question}`), 'gold')
      stage.whisper(
        server,
        '@a',
        best === 0
          ? inOwn(m`Niemand hat abgestimmt.`)
          : poll.options.map((option, index) => `${winners.includes(option) ? '» ' : '  '}${option}: ${poll.votes[index]}`).join('\n'),
        'white',
      )
    }
    changed(server)
  }

  const reward = (now = Date.now()) => {
    for (const unit of servers.units.values()) {
      const { id, settings } = unit.stored
      if (unit.state !== 'running' || settings.rewards.length === 0) continue
      for (const [name, guest] of unit.online) {
        if (!PLAYER_NAME.test(name)) continue
        const before =
          db.get<{ seconds: number }>('SELECT seconds FROM players WHERE server_id = ? AND uuid = ?', id, guest.uuid)?.seconds ?? 0
        const seconds = before + (now - guest.at) / 1000
        for (const entry of settings.rewards) {
          const mark = marksOf(seconds, entry.hours, entry.again)
          const known = db.get<{ mark: number }>(
            'SELECT mark FROM rewarded WHERE server_id = ? AND uuid = ? AND reward = ?',
            id,
            guest.uuid,
            entry.id,
          )?.mark
          if (known === mark) continue
          db.run(
            `INSERT INTO rewarded (server_id, uuid, reward, mark) VALUES (?, ?, ?, ?)
             ON CONFLICT (server_id, uuid, reward) DO UPDATE SET mark = excluded.mark`,
            id,
            guest.uuid,
            entry.id,
            mark,
          )
          if (mark <= (known ?? (entry.again ? mark : 0))) continue
          try {
            if (entry.say)
              stage.whisper(
                id,
                '@a',
                fill(unit, name)(entry.say).replaceAll('{hours}', String(entry.again ? mark * entry.hours : entry.hours)),
                'gold',
              )
            run(unit, entry.command, name)
          } catch (error) {
            console.error(`${unit.stored.name}:`, packText(reasonOf(error)))
          }
        }
      }
    }
  }
  const timer = setInterval(reward, MINUTE)
  timer.unref()

  return {
    reward,
    macro(server: string, label: string) {
      const unit = servers.need(server)
      const macro = unit.stored.settings.macros.find((entry) => entry.label === label)
      if (!macro) throw new Refusal(404, m`Diesen Schnellbefehl gibt es nicht mehr`)
      if (unit.state !== 'running') throw new Refusal(409, m`Der Server läuft gerade nicht`)
      run(unit, macro.commands, '')
    },
    polls: (server: string): PollsState => ({
      now: polls.get(server)?.poll ?? null,
      past: db
        .all<{ record: string }>('SELECT record FROM polls WHERE server_id = ? ORDER BY at DESC', server)
        .map(({ record }) => JSON.parse(record) as Poll),
    }),
    ask(server: string, question: string, options: string[], minutes: number): Poll {
      stage.ready(server)
      if (polls.has(server)) throw new Refusal(409, m`Es läuft schon eine Umfrage`)
      const poll: Poll = {
        question,
        options,
        votes: options.map(() => 0),
        startedAt: Date.now(),
        endsAt: Date.now() + minutes * MINUTE,
        over: false,
      }
      const end = setTimeout(() => finish(server, true), minutes * MINUTE)
      end.unref()
      polls.set(server, { poll, votes: new Map(), timer: end })
      stage.whisper(server, '@a', question, 'gold')
      stage.whisper(server, '@a', options.map((option, index) => `${index + 1}  ${option}`).join('\n'), 'white')
      stage.whisper(
        server,
        '@a',
        inOwn(m`Schreib die Zahl in den Chat. Die Umfrage läuft ${{ n: minutes, one: m`Minute`, many: m`Minuten` }}.`),
        'gray',
      )
      changed(server)
      return poll
    },
    stopPoll(server: string) {
      if (!polls.has(server)) throw new Refusal(409, m`Gerade läuft keine Umfrage`)
      finish(server, true)
    },
    dropPoll(server: string, at: number) {
      db.run('DELETE FROM polls WHERE server_id = ? AND at = ?', server, at)
      changed(server)
    },
    close() {
      clearInterval(timer)
      for (const id of [...polls.keys()]) finish(id, false)
    },
  }
}
