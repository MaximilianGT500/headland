import { constants } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { freemem } from 'node:os'
import { join } from 'node:path'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { m, packText, type Text } from '../shared/speech.ts'
import type { Problem } from '../shared/types.ts'
import type { Config } from './config.ts'
import { createConsole, readSignal } from './console.ts'
import { diagnose, ENDED } from './diagnose.ts'
import { Refusal } from './errors.ts'
import type { JobControl } from './jobs.ts'
import { writeProperties } from './properties.ts'
import type { Runtime } from './runtime.ts'
import { isUp, type Servers } from './servers.ts'
import { inParallel } from './web.ts'

const MB = 1024 * 1024
const SLOWEST = 10 * 60_000
const AFTER = 4000
const HEAVY = 256 * MB
const WORLD = 'probe'
const ASIDE = '.beiseite'
const LEFT_OUT = new Set(['logs', 'crash-reports', 'backups', 'simplebackups', 'dynmap', 'bluemap', 'squaremap', 'session.lock'])
const SIGNS_OF_WORLD = ['level.dat', 'region', 'playerdata']
const COMPLAINTS = [
  /Could not load (?:plugin )?'(?:.*[\\/])?([^'\\/]+)' in (?:folder )?'/,
  /Error occurred while enabling (.+?) \(Is it up to date\?\)/,
  /(?:Unable to load|Can't load|Can't create module for|Can't create) plugin (\S+)/,
]
const CAUSE = /^\s*(?:Caused by: |Exception in thread "[^"]*" )?((?:[\w$]+\.)+[\w$]*(?:Exception|Error)\b.*)$/

export interface Trial {
  state: 'ok' | 'crashed' | 'slow'
  sign: string
  complaints: string[]
  problem: Problem | null
}

export type Probe = Awaited<ReturnType<ReturnType<typeof createProbes>['open']>>

export function signOf(lines: string[], title: string): string {
  const causes = lines.flatMap((line) => CAUSE.exec(line)?.[1] ?? [])
  const last = lines.findLastIndex((line) => /^\s*Caused by: /.test(line))
  const root = last >= 0 ? CAUSE.exec(lines[last]!)?.[1] : causes[0]
  return (root ?? title)
    .replace(/@[\da-f]+\b|0x[\da-f]+/gi, '')
    .replace(/\d+/g, '0')
    .slice(0, 200)
}

async function copyTree(from: string, to: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const entries = await readdir(from, { withFileTypes: true })
  if (entries.some(({ name }) => SIGNS_OF_WORLD.includes(name))) return
  await mkdir(to, { recursive: true })
  await inParallel(entries, 8, async (entry) => {
    const { name } = entry
    if (LEFT_OUT.has(name.toLowerCase()) || /\.(?:mca|mcc|log|log\.gz)$/.test(name)) return
    const [source, target] = [join(from, name), join(to, name)]
    if (entry.isDirectory()) return copyTree(source, target, signal)
    if (!entry.isFile() || (await stat(source)).size > HEAVY) return
    await copyFile(source, target, constants.COPYFILE_FICLONE)
  })
}

export function createProbes({ config, runtime, servers }: { config: Config; runtime: Runtime; servers: Servers }) {
  const pace = { after: config.demo ? 300 : AFTER }

  return {
    pace,
    async open(server: string, job: JobControl) {
      const unit = servers.need(server)
      const { software, settings, java } = unit.stored
      const { proxy } = SOFTWARE_INFO[software]
      const place = SOFTWARE_INFO[software].folder!
      const [needed, free] = [settings.memory * MB, freemem()]
      if (free < needed && !config.demo)
        throw new Refusal(
          409,
          m`Für die Kopie fehlt Arbeitsspeicher: Sie braucht ${{ bytes: needed }}, frei sind ${{ bytes: free }}. Stopp solange einen Server.`,
        )
      const folder = join(config.folders.temp, `probe-${server}`)
      await rm(folder, { recursive: true, force: true })
      job.step(m`Eine Kopie ohne Welten wird angelegt`)
      await copyTree(servers.folderOf(server), folder, job.signal)
      const [active, aside] = [join(folder, place), join(folder, ASIDE)]
      await mkdir(active, { recursive: true })
      await mkdir(aside, { recursive: true })
      if (!proxy)
        await writeProperties(folder, {
          'server-port': '25565',
          'server-ip': '',
          'level-name': WORLD,
          'view-distance': '4',
          'simulation-distance': '4',
          'enable-rcon': 'false',
          'enable-query': 'false',
        })
      const image = runtime.imageFor(settings.java ?? java)
      await runtime.ensureImage(image, job)
      let closed = true
      let runs = 0

      const choose = async (wanted: Set<string>) => {
        const jars = (name: string) => name.endsWith('.jar')
        const [here, there] = await Promise.all([readdir(active), readdir(aside)])
        await inParallel(here.filter(jars), 8, async (name) => {
          if (!wanted.has(name)) await rename(join(active, name), join(aside, name))
        })
        await inParallel(there.filter(jars), 8, async (name) => {
          if (wanted.has(name)) await rename(join(aside, name), join(active, name))
        })
      }

      const run = async (wanted: Set<string>, what: Text, share: number | null): Promise<Trial> => {
        runs++
        job.step(m`Probelauf ${runs}: ${what}`, share)
        await choose(wanted)
        for (const world of [WORLD, `${WORLD}_nether`, `${WORLD}_the_end`]) await rm(join(folder, world), { recursive: true, force: true })
        const ready = Promise.withResolvers<'ready'>()
        const text = createConsole((line) => {
          if (readSignal(line.text, () => false)?.kind === 'ready') setTimeout(() => ready.resolve('ready'), pace.after).unref()
        })
        const { ended, remove } = await runtime.probe(
          { id: server, folder, start: servers.startOf(unit.stored), cpus: settings.cpus, cores: settings.cores, closed },
          (chunk) => text.feed(chunk),
          job.signal,
        )
        ended.catch(() => undefined)
        const late = Promise.withResolvers<'late'>()
        const timer = setTimeout(() => late.resolve('late'), SLOWEST)
        try {
          const result = await Promise.race([ended, ready.promise, late.promise])
          job.signal.throwIfAborted()
          const lines = text.text(3000)
          const complaints = [...new Set(lines.flatMap((line) => COMPLAINTS.flatMap((pattern) => pattern.exec(line)?.[1] ?? [])))].sort()
          if (result === 'ready') return { state: 'ok', sign: '', complaints, problem: null }
          if (result === 'late')
            return {
              state: 'slow',
              sign: 'slow',
              complaints,
              problem: {
                title: m`Der Server wurde nicht fertig`,
                text: m`Nach zehn Minuten lief er immer noch nicht.`,
                line: lines.at(-1) ?? null,
                fix: null,
                at: Date.now(),
              },
            }
          const problem = diagnose(lines.slice(-600), {
            ...result,
            memory: settings.memory,
            port: settings.port,
            java: settings.java ?? java,
            files: [...wanted].map((name) => `${place}/${name}`),
          })
          if (problem.title === ENDED) problem.text = m`Er endete mit Code ${result.code}.`
          return { state: 'crashed', sign: signOf(lines, packText(problem.title)), complaints, problem }
        } finally {
          clearTimeout(timer)
          await remove().catch(() => undefined)
        }
      }

      return {
        folder,
        aside,
        run,
        runs: () => runs,
        closed: () => closed,
        release: () => {
          closed = false
        },
        close: () => rm(folder, { recursive: true, force: true }),
      }
    },
    ready(server: string) {
      const unit = servers.need(server)
      if (!SOFTWARE_INFO[unit.stored.software].folder)
        throw new Refusal(400, m`Vanilla lädt keine Mods oder Plugins. Wechsle zu Paper oder Fabric.`)
      return { unit, up: isUp(unit.state) }
    },
  }
}
