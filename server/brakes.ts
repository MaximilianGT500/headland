import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { BrakeArea, BrakePart, Brakes, ContentFile } from '../shared/types.ts'
import type { Config } from './config.ts'
import type { Content } from './content.ts'
import { Refusal } from './errors.ts'
import { removeIn, writeIn } from './fence.ts'
import type { JobControl, Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import { readPaper } from './runtime.ts'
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

const count = z.number().int().min(0)
const title = z.string().max(1000)
const answerShape = z.object({
  id: z.string(),
  every: count,
  samples: count,
  idle: count,
  shares: z
    .array(
      z.object({
        kind: z.enum(['jar', 'mixin', 'game']),
        name: title,
        count,
        methods: z.array(z.tuple([title, count])).max(50),
      }),
    )
    .max(200),
})
const resultShape = z.object({
  at: z.number(),
  seconds: z.number(),
  busy: z.number(),
  players: count,
  tick: z.number().nullable(),
  parts: z
    .array(
      z.object({
        area: z.enum(AREAS).nullable(),
        name: title,
        share: z.number(),
        methods: z.array(z.object({ name: title, share: z.number() })).max(50),
      }),
    )
    .max(200),
}) satisfies z.ZodType<Brakes>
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
  const placeOf = (server: string) => join(config.folders.run, server)

  const measure = async (server: string, seconds: number, job: JobControl): Promise<void> => {
    const unit = servers.need(server)
    const id = randomUUID()
    const place = placeOf(server)
    const put = async (name: string, text: string) => {
      await removeIn(place, name)
      await writeIn(place, name, text)
    }
    await removeIn(place, 'antwort')
    await put('frage', `${id} ${seconds}`)
    const begun = Date.now()
    for (;;) {
      job.signal.throwIfAborted()
      if (unit.state !== 'running') throw new Refusal(409, m`Der Server ist währenddessen ausgegangen`)
      const passed = Date.now() - begun
      if (passed > seconds * 1000 + GRACE) {
        await removeIn(place, 'frage')
        throw new Refusal(409, m`Der Server hat nicht geantwortet. Starte ihn einmal neu und versuch es dann noch einmal.`)
      }
      job.step(m`Headland schaut dem Server zu`, Math.min(1, passed / (seconds * 1000)))
      const found = await readPaper(place, 'antwort', answerShape)
      if (found?.id === id) {
        const { samples, idle } = found
        if (samples === 0) throw new Refusal(409, m`Bei dieser Software findet Headland den Takt des Servers nicht`)
        const files = await content.list(server).then(
          (state) => state.files,
          () => [],
        )
        const result: Brakes = {
          at: Date.now(),
          seconds,
          busy: Math.max(0, 1 - idle / samples),
          players: unit.online.size,
          tick: unit.stats?.tick ?? null,
          parts: readBrakes(found, files),
        }
        await put(LAST, JSON.stringify(result))
        await removeIn(place, 'antwort')
        live.changed(`servers/${server}/brakes`)
        return
      }
      await new Promise((done) => setTimeout(done, 500))
    }
  }

  return {
    last: async (server: string): Promise<Brakes | null> => readPaper(placeOf(servers.need(server).stored.id), LAST, resultShape),
    start(server: string, seconds: number) {
      const unit = servers.need(server)
      if (SOFTWARE_INFO[unit.stored.software].proxy) throw new Refusal(409, m`Bei einem Proxy gibt es keine Ticks`)
      if (unit.state !== 'running') throw new Refusal(409, m`Starte den Server, dann kannst du messen`)
      return jobs.start(server, m`Bremsen suchen`, (job) => measure(server, seconds, job), true)
    },
  }
}
