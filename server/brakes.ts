import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { BrakeArea, BrakePart, Brakes, ContentFile } from '../shared/types.ts'
import type { Config } from './config.ts'
import type { Content } from './content.ts'
import { Refusal } from './errors.ts'
import type { JobControl, Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import type { Servers } from './servers.ts'

const AREAS = [
  'entities',
  'blocks',
  'redstone',
  'spawn',
  'growth',
  'chunks',
  'save',
  'players',
  'functions',
  'commands',
  'tasks',
  'other',
] as const satisfies BrakeArea[]
const GRACE = 30_000
const SMALLEST = 0.002
const LAST = 'bremse.json'

const answerShape = z.object({
  id: z.string(),
  every: z.number(),
  samples: z.number(),
  idle: z.number(),
  shares: z.array(
    z.object({
      kind: z.enum(['jar', 'mixin', 'game']),
      name: z.string(),
      count: z.number(),
      methods: z.array(z.tuple([z.string(), z.number()])),
    }),
  ),
})
export type BrakeAnswer = z.infer<typeof answerShape>

export function readBrakes(
  { samples, shares }: Pick<BrakeAnswer, 'samples' | 'shares'>,
  files: Pick<ContentFile, 'file' | 'id' | 'name'>[],
): BrakePart[] {
  const parts = new Map<string, BrakePart>()
  for (const { kind, name, count, methods } of shares) {
    const plain = name.replace(/\.disabled$/, '')
    const file =
      kind === 'jar'
        ? (files.find((entry) => entry.file === plain) ?? files.find(({ id }) => id !== null && plain.startsWith(`${id}-`)))
        : files.find(({ id }) => id === name)
    const area = kind === 'game' ? (AREAS.find((entry) => entry === name) ?? 'other') : null
    const title = area ?? file?.name ?? plain.replace(/\.jar$/, '')
    const part = parts.get(title) ?? { area, name: title, share: 0, methods: [] }
    part.share += count / samples
    part.methods.push(...methods.map(([method, hits]) => ({ name: method, share: hits / samples })))
    parts.set(title, part)
  }
  return [...parts.values()]
    .filter(({ share }) => share >= SMALLEST)
    .map((part) => ({ ...part, methods: part.methods.sort((a, b) => b.share - a.share).slice(0, 6) }))
    .sort((a, b) => b.share - a.share)
}

export function createBrakes({
  config,
  content,
  jobs,
  live,
  servers,
}: {
  config: Config
  content: Content
  jobs: Jobs
  live: Live
  servers: Servers
}) {
  const placeOf = (server: string, name: string) => join(config.folders.run, server, name)

  const measure = async (server: string, seconds: number, job: JobControl): Promise<void> => {
    const unit = servers.need(server)
    const id = randomUUID()
    const question = placeOf(server, 'frage')
    await rm(placeOf(server, 'antwort'), { force: true })
    await writeFile(`${question}.neu`, `${id} ${seconds}`)
    await rename(`${question}.neu`, question)
    const begun = Date.now()
    for (;;) {
      job.signal.throwIfAborted()
      if (unit.state !== 'running') throw new Refusal(409, m`Der Server ist währenddessen ausgegangen`)
      const passed = Date.now() - begun
      if (passed > seconds * 1000 + GRACE) {
        await rm(question, { force: true })
        throw new Refusal(409, m`Der Server hat nicht geantwortet. Starte ihn einmal neu und versuch es dann noch einmal.`)
      }
      job.step(m`Headland schaut dem Server zu`, Math.min(1, passed / (seconds * 1000)))
      const text = await readFile(placeOf(server, 'antwort'), 'utf8').catch(() => '')
      const found = text ? answerShape.safeParse(JSON.parse(text)) : null
      if (found?.success && found.data.id === id) {
        const { samples, idle } = found.data
        if (samples === 0) throw new Refusal(409, m`Bei dieser Software findet Headland den Takt des Servers nicht`)
        const files = await content.list(server).then(
          (state) => state.files,
          () => [],
        )
        const result: Brakes = {
          at: Date.now(),
          seconds,
          busy: 1 - idle / samples,
          players: unit.online.size,
          tick: unit.stats?.tick ?? null,
          parts: readBrakes(found.data, files),
        }
        await writeFile(placeOf(server, LAST), JSON.stringify(result))
        await rm(placeOf(server, 'antwort'), { force: true })
        live.changed(`servers/${server}/brakes`)
        return
      }
      await new Promise((done) => setTimeout(done, 500))
    }
  }

  return {
    async last(server: string): Promise<Brakes | null> {
      const text = await readFile(placeOf(servers.need(server).stored.id, LAST), 'utf8').catch(() => '')
      return text ? (JSON.parse(text) as Brakes) : null
    },
    start(server: string, seconds: number) {
      const unit = servers.need(server)
      if (SOFTWARE_INFO[unit.stored.software].proxy) throw new Refusal(409, m`Bei einem Proxy gibt es keine Ticks`)
      if (unit.state !== 'running') throw new Refusal(409, m`Starte den Server, dann kannst du messen`)
      return jobs.start(server, m`Bremsen suchen`, (job) => measure(server, seconds, job), true)
    },
  }
}
