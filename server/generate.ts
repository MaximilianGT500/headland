import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { atLeast, SOFTWARE_INFO } from '../shared/software.ts'
import { m, type Text } from '../shared/speech.ts'
import type { GenerateInfo, Generating, Realm } from '../shared/types.ts'
import type { Content } from './content.ts'
import { Refusal, textOf } from './errors.ts'
import { readProperties, writeProperties } from './properties.ts'
import type { Servers, Unit } from './servers.ts'

const TOOL = 'chunky'
const REPLY = /^\[Chunky\] (?!Task running)|^Unknown or incomplete command|^Incorrect argument|<--\[HERE\]$/
const UNKNOWN = /^Unknown or incomplete command|<--\[HERE\]$/
const TRIES = 6
const PLACES: Record<Realm, { key: string; suffix: string }> = {
  overworld: { key: 'minecraft:overworld', suffix: '' },
  the_nether: { key: 'minecraft:the_nether', suffix: '_nether' },
  the_end: { key: 'minecraft:the_end', suffix: '_the_end' },
}
const FRESH: Generating = { state: 'preparing', world: '', chunks: 0, share: 0, left: null, rate: null, note: null }

export type Generator = ReturnType<typeof createGenerator>

export function createGenerator({ servers, content }: { servers: Servers; content: Content }) {
  const show = (unit: Unit, patch: Partial<Generating> | null) => {
    unit.generating = patch && { ...(unit.generating ?? FRESH), ...patch }
    servers.tell(unit)
  }
  const forget = (unit: Unit) => {
    if (!unit.stored.generate) return
    delete unit.stored.generate
    servers.save(unit)
  }
  const fail = (unit: Unit, note: Text) => {
    forget(unit)
    show(unit, { state: 'failed', left: null, rate: null, note })
    unit.console.note(note)
  }
  const talk = async (unit: Unit, command: string) => (await servers.ask(unit.stored.id, command, REPLY, REPLY, 5000))[0] ?? ''

  const need = (server: string) => {
    const unit = servers.need(server)
    const info = SOFTWARE_INFO[unit.stored.software]
    if (info.proxy) throw new Refusal(400, m`Ein Proxy hat keine Welten`)
    if (!info.content) throw new Refusal(400, m`Vanilla lädt keine Mods oder Plugins. Wechsle zu Paper oder Fabric.`)
    return unit
  }

  const findTool = async (unit: Unit) => {
    const { id } = unit.stored
    const file = (await content.known(id)).find(({ known, name }) => /\.jar$/i.test(name) && known.jar.id?.toLowerCase() === TOOL)
    if (!file) return null
    const { mtimeMs, ctimeMs } = await stat(join(servers.folderOf(id), file.path))
    return { since: Math.max(mtimeMs, ctimeMs) }
  }

  const knows = async (unit: Unit, tries = 1): Promise<boolean> => {
    for (let round = 0; round < tries; round++) {
      if (round > 0) await new Promise((done) => setTimeout(done, 1000))
      const answer = await talk(unit, 'chunky progress')
      if (answer && !UNKNOWN.test(answer)) return true
    }
    return false
  }

  const worldOf = async (unit: Unit, realm: Realm) => {
    const { key, suffix } = PLACES[realm]
    if (SOFTWARE_INFO[unit.stored.software].content === 'mod') return key
    return `${(await readProperties(servers.folderOf(unit.stored.id)))['level-name'] || 'world'}${suffix}`
  }

  const begin = async (unit: Unit) => {
    const wish = unit.stored.generate
    if (!wish) return
    if (!(await knows(unit, TRIES)))
      throw new Refusal(409, m`Der Server hat Chunky nicht geladen. Den Grund findest du in der Konsole beim Start.`)
    const world = await worldOf(unit, wish.realm)
    for (const command of [`world ${world}`, 'shape square', 'center 0 0', `radius ${wish.radius}`, 'start']) {
      let answer = await talk(unit, `chunky ${command}`)
      if (command === 'start' && /already started for this world/.test(answer)) answer = await talk(unit, 'chunky confirm')
      if (UNKNOWN.test(answer) || /not found|has limited|only has/.test(answer))
        throw new Refusal(409, m`Chunky meldet: ${answer.replace('[Chunky] ', '')}`)
    }
    unit.stored.generate = { ...wish, begun: true }
    servers.save(unit)
    show(unit, { state: 'running', world, note: null })
  }

  const goOn = async (unit: Unit) => {
    if (!(await knows(unit, TRIES)) || !/continuing|already started/.test(await talk(unit, 'chunky continue'))) {
      forget(unit)
      show(unit, null)
    } else show(unit, { state: 'running', note: null })
  }

  const prepare = async (unit: Unit) => {
    const { id, software, version } = unit.stored
    const running = unit.state === 'running'
    if (running && (await knows(unit))) return begin(unit)
    const tool = await findTool(unit)
    if (!tool || (running && unit.startedAt !== null && tool.since < unit.startedAt)) {
      show(unit, { note: m`Chunky wird installiert` })
      await content.install(id, 'modrinth', TOOL, null).done
    }
    const root = servers.folderOf(id)
    if (SOFTWARE_INFO[software].content === 'plugin' && !atLeast(version, '26.1') && atLeast(version, '1.21.2'))
      await writeProperties(root, { 'pause-when-empty-seconds': '0' })
    show(unit, { note: running ? m`Der Server startet neu, damit er Chunky lädt` : m`Der Server startet` })
    if (running) await servers.stop(id, 'start')
    else if (unit.state !== 'starting') await servers.start(id)
  }

  const attempt = (unit: Unit, work: (unit: Unit) => Promise<void>) =>
    void work(unit).catch((error: unknown) => {
      if (unit.stored.generate || unit.generating) fail(unit, textOf(error))
    })

  servers.bus.on('ready', (unit) => {
    if (unit.stored.generate) attempt(unit, unit.stored.generate.begun ? goOn : begin)
  })
  servers.bus.on('stopped', (unit) => {
    if (unit.generating?.state === 'running') show(unit, { state: 'paused', left: null, rate: null })
  })
  servers.bus.on('crashed', (unit) => {
    if (unit.generating?.state === 'preparing') fail(unit, m`Der Server ist beim Start abgestürzt`)
    else if (unit.generating?.state === 'running') show(unit, { state: 'paused', left: null, rate: null })
  })
  servers.bus.on('generating', (unit, signal) => {
    if (signal.kind === 'generating') {
      const { world, chunks, share, left, rate } = signal
      return show(unit, { state: 'running', world, chunks, share, left, rate, note: null })
    }
    if (signal.kind === 'generated') {
      forget(unit)
      return show(unit, { state: 'done', world: signal.world, chunks: signal.chunks, share: 1, left: null, rate: null })
    }
    if (signal.kind === 'dropped') {
      forget(unit)
      return show(unit, null)
    }
    if (!unit.generating) return
    if (signal.asked) forget(unit)
    show(unit, { state: 'paused', left: null, rate: null })
  })

  return {
    async info(server: string): Promise<GenerateInfo> {
      const unit = need(server)
      const tool = await findTool(unit)
      if (unit.state !== 'running') return { installed: tool !== null, needs: 'start' }
      return { installed: tool !== null, needs: tool && tool.since < (unit.startedAt ?? 0) ? 'nothing' : 'restart' }
    },

    start(server: string, radius: number, realm: Realm) {
      const unit = need(server)
      if (unit.generating && ['preparing', 'running'].includes(unit.generating.state))
        throw new Refusal(409, m`Für diesen Server entsteht gerade schon eine Welt`)
      if (!unit.stored.ready || !['running', 'starting', 'stopped', 'crashed', 'sleeping'].includes(unit.state))
        throw new Refusal(409, m`Das geht gerade nicht. Warte, bis der Server fertig ist.`)
      unit.stored.generate = { radius, realm, begun: false }
      servers.save(unit)
      unit.generating = null
      show(unit, { state: 'preparing' })
      attempt(unit, prepare)
    },

    async act(server: string, action: 'pause' | 'continue' | 'cancel') {
      const unit = need(server)
      if (action !== 'continue' && unit.state !== 'running') {
        forget(unit)
        return show(unit, action === 'cancel' ? null : { state: 'paused' })
      }
      if (unit.state !== 'running') throw new Refusal(409, m`Starte den Server zuerst`)
      const answer = await talk(unit, `chunky ${action}`)
      if (UNKNOWN.test(answer) || !answer)
        throw new Refusal(409, m`Der Server hat Chunky nicht geladen. Den Grund findest du in der Konsole beim Start.`)
      if (action === 'cancel') {
        if (/confirm/.test(answer)) await talk(unit, 'chunky confirm')
        forget(unit)
        return show(unit, null)
      }
      if (action === 'pause') {
        forget(unit)
        return show(unit, { state: 'paused', left: null, rate: null })
      }
      if (/No tasks/.test(answer)) {
        show(unit, null)
        throw new Refusal(409, m`Es gibt nichts mehr fortzusetzen`)
      }
      unit.stored.generate = { radius: 0, realm: 'overworld', begun: true }
      servers.save(unit)
      show(unit, { state: 'running', note: null })
    },
  }
}
