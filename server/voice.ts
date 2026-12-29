import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readForm, writeField } from '../shared/forms/index.ts'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { VoiceState } from '../shared/types.ts'
import type { Content } from './content.ts'
import { Refusal } from './errors.ts'
import type { Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import { isUp, type Servers } from './servers.ts'

const PROJECT = '9eGKb6K1'
const TITLE = 'Simple Voice Chat'
const MOD = 'voicechat'
const FIRST_PORT = 24_454
const LAST_PORT = 24_653
const NOTE = 'Voice Chat'

export type Voice = ReturnType<typeof createVoice>

export function createVoice({ content, jobs, live, servers }: { content: Content; jobs: Jobs; live: Live; servers: Servers }) {
  const placeOf = (server: string) => {
    const unit = servers.need(server)
    const { content: kind, proxy } = SOFTWARE_INFO[unit.stored.software]
    if (proxy) throw new Refusal(409, m`Den Sprachchat brauchen die Server hinter dem Proxy, nicht der Proxy selbst`)
    if (!kind) throw new Refusal(409, m`Vanilla lädt keine Mods oder Plugins. Wechsle zu Paper oder Fabric.`)
    return { unit, file: `${kind === 'plugin' ? 'plugins' : 'config'}/voicechat/voicechat-server.properties` }
  }
  const fieldsIn = (file: string, text: string) => readForm(file, text)?.fields ?? []
  const portIn = (file: string, text: string) => {
    const port = fieldsIn(file, text).find(({ path }) => path[0] === 'port')
    return port ? Number(port.value) : FIRST_PORT
  }
  const read = (server: string, file: string) => readFile(join(servers.folderOf(server), file), 'utf8').catch(() => '')

  const show = async (server: string): Promise<VoiceState> => {
    const { unit, file } = placeOf(server)
    const found = (await content.known(server)).find(({ known, name }) => known.jar.id === MOD && !name.endsWith('.disabled'))
    const text = await read(server, file)
    const port = portIn(file, text)
    return {
      version: found ? (found.known.jar.version ?? found.known.number ?? '') : null,
      port,
      open: unit.stored.settings.extraPorts.some((entry) => entry.port === port && entry.protocol === 'udp'),
      file: fieldsIn(file, text).length > 1 ? file : null,
    }
  }
  const choose = (server: string, wanted: number) => {
    for (const port of [wanted, ...Array.from({ length: LAST_PORT - FIRST_PORT + 1 }, (_, index) => FIRST_PORT + index)])
      if (port > 1023 && port < 65_536 && !servers.portTaken(port, 'udp', server)) return port
    throw new Refusal(409, m`Zwischen ${String(FIRST_PORT)} und ${String(LAST_PORT)} ist kein Port mehr frei`)
  }
  const look = async (server: string) => {
    const { unit, file } = placeOf(server)
    const text = await read(server, file)
    const old = portIn(file, text)
    return { unit, file, text, old, port: choose(server, old) }
  }
  const settle = async (server: string) => {
    const { unit, file, text, old, port } = await look(server)
    if (port !== old || text === '') {
      const index = fieldsIn(file, text).findIndex(({ path }) => path[0] === 'port')
      const line = `${text === '' || text.endsWith('\n') ? '' : '\n'}port=${port}\n`
      const target = join(servers.folderOf(server), file)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, (index < 0 ? null : writeField(file, text, index, String(port))) ?? text + line)
    }
    const { settings } = unit.stored
    if (!settings.extraPorts.some((entry) => entry.port === port && entry.protocol === 'udp'))
      settings.extraPorts.push({ port, protocol: 'udp', note: NOTE })
    servers.save(unit)
    live.changed(`servers/${server}/voice`, `servers/${server}`)
  }

  return {
    show,
    async open(server: string) {
      const { unit, old, port } = await look(server)
      if (isUp(unit.state) && old !== port) throw new Refusal(409, m`Stopp den Server, bevor du den Port für den Sprachchat änderst`)
      await settle(server)
    },
    install(server: string) {
      placeOf(server)
      return jobs.start(server, m`Sprachchat einrichten`, async (job) => {
        const [lacking] = await content.fill(server, [{ source: 'modrinth', project: PROJECT, title: TITLE }], job)
        if (lacking) throw new Refusal(404, m`${lacking} gibt es gerade nicht für diese Version von Minecraft`)
        await settle(server)
      })
    },
  }
}
