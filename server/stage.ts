import { SOFTWARE_INFO, compareVersions } from '../shared/software.ts'
import {
  announceCommands,
  type Announcement,
  BAR,
  clean,
  componentOf,
  HEX_SINCE,
  setCommands,
  type Setting,
  SILENT_ANSWER,
  SILENT_SINCE,
  STAGE_SINCE,
} from '../shared/stage.ts'
import { m } from '../shared/speech.ts'
import { Refusal } from './errors.ts'
import type { History } from './history.ts'
import type { Servers, Unit } from './servers.ts'

export type Stage = ReturnType<typeof createStage>

export const PLAYER_NAME = /^[.*]?\w{1,16}$/
const PANEL = '#9aa4b2'
const DISCORD = '#7c87f8'
const NOISE = new RegExp(
  `^(?:Created custom bossbar|Removed custom bossbar|Custom bossbar |No bossbar exists|Nothing changed\\. (?:That's already the|The bossbar is|Those players are)|Showing new (?:title|subtitle|actionbar)|Changed title display times)|${SILENT_ANSWER.source}`,
)

export function createStage({ servers, history }: { servers: Servers; history: History }) {
  const bars = new Map<string, NodeJS.Timeout>()
  const claimed = new Set<string>()
  const knows = ({ stored }: Unit, since: string) =>
    stored.software === 'custom' || stored.version === '' || compareVersions(stored.version, since) >= 0

  const quietly = (server: string, commands: string[]) =>
    void servers.ask(server, commands, NOISE, commands.length, 1500).catch(() => undefined)
  const settings = (unit: Unit, list: Setting[]) => setCommands(list, knows(unit, SILENT_SINCE))

  const ready = (server: string) => {
    const unit = servers.need(server)
    if (SOFTWARE_INFO[unit.stored.software].proxy) throw new Refusal(409, m`Ein Proxy kann das nicht`)
    if (unit.state !== 'running') throw new Refusal(409, m`Der Server läuft gerade nicht`)
    if (!knows(unit, STAGE_SINCE)) throw new Refusal(409, m`Das geht ab Minecraft 1.13`)
    return unit
  }
  const lower = (server: string, tell = true) => {
    const timer = bars.get(server)
    if (!timer) return
    clearInterval(timer)
    bars.delete(server)
    if (tell) quietly(server, [`bossbar remove ${BAR}`])
  }
  const raise = (server: string, seconds: number, ended: () => void = () => undefined) => {
    const end = Date.now() + seconds * 1000
    const timer = setInterval(() => {
      const left = Math.ceil((end - Date.now()) / 1000)
      const unit = servers.units.get(server)
      if (unit?.state !== 'running') return lower(server, false)
      if (left > 0) return quietly(server, settings(unit, [{ bar: BAR, value: left }]))
      lower(server)
      ended()
    }, 1000)
    timer.unref()
    bars.set(server, timer)
  }
  const gone = ({ stored }: Unit) => lower(stored.id, false)
  servers.bus.on('stopped', gone)
  servers.bus.on('crashed', gone)

  return {
    announce(server: string, wish: Announcement, player: string | null = null) {
      const unit = ready(server)
      if (player !== null && !unit.online.has(player)) throw new Refusal(409, m`${player} spielt gerade nicht`)
      if (wish.way === 'bossbar') lower(server)
      quietly(server, announceCommands(wish, player ?? '@a', knows(unit, HEX_SINCE)))
      if (wish.way === 'bossbar') raise(server, wish.seconds)
    },
    speak(server: string, name: string, text: string) {
      const unit = ready(server)
      const exact = knows(unit, HEX_SINCE)
      const message = clean(text)
      servers.send(
        server,
        `tellraw @a ${componentOf([
          { text: `[Panel] ${name}: `, color: exact ? PANEL : 'gray' },
          { text: message, color: 'white' },
        ])}`,
      )
      history.write(server, 'chat', `[Panel] ${name}`, message)
    },
    bridge(server: string, name: string, text: string) {
      const unit = ready(server)
      const exact = knows(unit, HEX_SINCE)
      const message = clean(text)
      servers.send(
        server,
        `tellraw @a ${componentOf([
          { text: '[Discord] ', color: exact ? DISCORD : 'blue' },
          { text: `${clean(name)}: `, color: exact ? PANEL : 'gray' },
          { text: message, color: 'white' },
        ])}`,
      )
      history.write(server, 'chat', `[Discord] ${name}`, message)
    },
    whisper(server: string, to: string, text: string, color = 'yellow') {
      for (const line of text.split('\n')) servers.send(server, `tellraw ${to} ${componentOf([{ text: clean(line), color }])}`)
    },
    ready,
    knows: (server: string) => knows(servers.need(server), STAGE_SINCE),
    settings,
    claim: (server: string, on: boolean) => void (on ? claimed.add(server) : claimed.delete(server)),
    claimed: (server: string) => claimed.has(server),
    close: () => bars.forEach((timer) => clearInterval(timer)),
  }
}
