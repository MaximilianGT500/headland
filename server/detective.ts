import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { m, packText } from '../shared/speech.ts'
import type { Verdict } from '../shared/types.ts'
import type { Config } from './config.ts'
import type { Content } from './content.ts'
import { Refusal } from './errors.ts'
import { removeIn, writeIn } from './fence.ts'
import type { Jobs } from './jobs.ts'
import type { Live } from './live.ts'
import type { FullRelease } from './market.ts'
import type { createProbes, Probe, Trial } from './probe.ts'
import { readPaper, spoken as said } from './runtime.ts'
import type { Servers } from './servers.ts'
import type { Web } from './web.ts'

const LAST = 'suche.json'
const FRESH = 'neu-'
const MOST_RUNS = 45
const ROUNDS = 6

const verdictShape = z.object({
  at: z.number(),
  kind: z.enum(['culprits', 'clean', 'bare', 'updates']),
  files: z.array(
    z.object({
      path: z.string(),
      name: z.string(),
      number: z.string().nullable(),
      group: z.number(),
      problem: z.object({ title: said, text: said, line: z.string().nullable() }),
    }),
  ),
  rest: z.number(),
  solved: z.boolean(),
  runs: z.number(),
  seconds: z.number(),
}) satisfies z.ZodType<Verdict>

export interface Swap {
  release: FullRelease
  title: string
  path: string
  old: string | null
  fresh: string
}

interface Part {
  path: string
  file: string
  name: string
  number: string | null
  id: string | null
  needs: string[]
  brings: string[]
}

export async function narrow<T>(items: T[], fails: (some: T[]) => Promise<boolean>): Promise<T[]> {
  let [rest, parts] = [items, 2]
  while (rest.length > 1) {
    const size = Math.ceil(rest.length / parts)
    const groups = Array.from({ length: Math.ceil(rest.length / size) }, (_, index) => rest.slice(index * size, (index + 1) * size))
    let smaller: T[] | null = null
    for (const group of groups) {
      if (await fails(group)) smaller = group
      if (smaller) break
    }
    if (smaller) {
      ;[rest, parts] = [smaller, 2]
      continue
    }
    for (const group of parts > 2 ? groups : []) {
      const others = rest.filter((item) => !group.includes(item))
      if (await fails(others)) smaller = others
      if (smaller) break
    }
    if (smaller) {
      ;[rest, parts] = [smaller, Math.max(parts - 1, 2)]
      continue
    }
    if (parts >= rest.length) break
    parts = Math.min(parts * 2, rest.length)
  }
  return rest
}

export function closeOver(chosen: Part[], all: Part[]): Set<string> {
  const byId = new Map(all.flatMap((part) => [part.id, ...part.brings].filter((id) => id !== null).map((id) => [id.toLowerCase(), part])))
  const [found, queue] = [new Set<string>(), [...chosen]]
  for (let part = queue.pop(); part; part = queue.pop()) {
    if (found.has(part.file)) continue
    found.add(part.file)
    for (const need of part.needs) {
      const other = byId.get(need.toLowerCase())
      if (other && !found.has(other.file)) queue.push(other)
    }
  }
  return found
}

export type Detective = ReturnType<typeof createDetective>

export function createDetective(tools: {
  config: Config
  content: Content
  jobs: Jobs
  live: Live
  probes: ReturnType<typeof createProbes>
  servers: Servers
  web: Web
}) {
  const { config, content, jobs, live, probes, servers, web } = tools
  const placeOf = (server: string) => join(config.folders.run, server)
  const keep = async (server: string, verdict: Verdict) => {
    await mkdir(placeOf(server), { recursive: true })
    await removeIn(placeOf(server), LAST)
    await writeIn(placeOf(server), LAST, JSON.stringify(verdict))
    live.changed(`servers/${server}/content`)
  }

  interface Hunt<T> {
    probe: Probe
    all: T[]
    attempt: (some: T[]) => Promise<Trial>
    first?: Trial
    refine?: (bad: T[], same: (some: T[]) => Promise<boolean>) => Promise<T[]>
    dependents?: (bad: T[]) => T[]
  }
  const hunt = async <T>({ probe, all, attempt, first, refine, dependents }: Hunt<T>) => {
    const known = new Map<string, Promise<Trial>>()
    const keyOf = (some: T[]) => `${probe.closed()} ${some.map((item) => all.indexOf(item)).join()}`
    const again = (some: T[]) => {
      const key = keyOf(some)
      if (!known.has(key)) known.set(key, attempt(some))
      return known.get(key)!
    }
    if (first) known.set(keyOf(all), Promise.resolve(first))
    let trial = await again(all)
    if (trial.state !== 'ok' && !first && probe.closed()) {
      probe.release()
      trial = await again(all)
    }
    let good = all
    const bad: { items: T[]; trial: Trial }[] = []
    while (trial.state !== 'ok' && good.length > 0 && bad.length < ROUNDS && probe.runs() < MOST_RUNS) {
      const { sign } = trial
      const same = async (some: T[]) => probe.runs() < MOST_RUNS && (await again(some)).sign === sign
      const found = await narrow(good, same)
      const items = refine ? await refine(found, same) : found
      const gone = new Set([...items, ...(dependents?.(items) ?? [])])
      bad.push({ items, trial })
      good = good.filter((item) => !gone.has(item))
      if (good.length > 0) trial = await again(good)
    }
    return { good, bad, solved: good.length === 0 || trial.state === 'ok' }
  }
  const share = (left: number, all: number) => (all > 1 ? Math.min(0.95, 1 - Math.log2(Math.max(1, left)) / Math.log2(all + 1)) : null)
  const told = ({ problem }: Trial) => ({ title: problem!.title, text: problem!.text, line: problem!.line })

  content.useSieve(async (server, swaps, job) => {
    const begun = Date.now()
    const probe = await probes.open(server, job)
    try {
      for (const { release, fresh } of swaps)
        await web.download(release.file, join(probe.aside, FRESH + fresh), () => job.step(release.name), job.signal)
      const kept = (await content.known(server)).filter(({ name }) => name.endsWith('.jar')).map(({ name }) => name)
      const filesWith = (some: Swap[]) => {
        const files = new Set(kept)
        for (const { old, fresh } of some) {
          if (old) files.delete(old)
          files.add(FRESH + fresh)
        }
        return files
      }
      const before = await probe.run(filesWith([]), m`so wie jetzt`, 0)
      if (before.state !== 'ok') {
        probe.release()
        const open = await probe.run(filesWith([]), m`so wie jetzt`, 0)
        if (open.state !== 'ok')
          throw new Refusal(
            409,
            m`Schon ohne die Updates startet eine Kopie des Servers nicht: ${open.problem!.title}. Es wurde nichts geändert.`,
          )
      }
      const attempt = async (some: Swap[]): Promise<Trial> => {
        const number = { n: some.length, one: m`Update`, many: m`Updates` }
        const trial = await probe.run(filesWith(some), m`${number}`, share(some.length, swaps.length))
        const loud = trial.complaints.filter((name) => !before.complaints.includes(name))
        if (trial.state !== 'ok' || loud.length === 0) return trial
        const names = loud.map((name) => swaps.find(({ fresh }) => FRESH + fresh === name)?.title ?? name)
        return {
          ...trial,
          state: 'crashed',
          sign: loud.join(),
          problem: {
            title: m`${names.join(', ')} lädt nicht mehr`,
            text: m`Der Server startet, aber dieses Plugin meldet dabei einen Fehler.`,
            line: null,
            fix: null,
            at: Date.now(),
          },
        }
      }
      const { good, bad, solved } = await hunt({ probe, all: swaps, attempt })
      const chosen = solved ? good : []
      await keep(server, {
        at: Date.now(),
        kind: 'updates',
        files: bad.flatMap(({ items, trial }, group) =>
          items.map(({ path, title, release }) => ({ path, name: title, number: release.number, group, problem: told(trial) })),
        ),
        rest: chosen.length,
        solved,
        runs: probe.runs(),
        seconds: Math.round((Date.now() - begun) / 1000),
      })
      return chosen.map(({ release }) => release)
    } finally {
      await probe.close()
    }
  })

  return {
    last: async (server: string): Promise<Verdict | null> => readPaper(placeOf(servers.need(server).stored.id), LAST, verdictShape),
    async forget(server: string) {
      await removeIn(placeOf(servers.need(server).stored.id), LAST).catch(() => undefined)
      live.changed(`servers/${server}/content`)
    },
    search(server: string) {
      const { unit, up } = probes.ready(server)
      if (up) throw new Refusal(409, m`Der Server läuft. Die Suche hilft nur, wenn er nicht startet.`)
      return jobs.start(server, m`Ursache suchen`, async (job) => {
        const begun = Date.now()
        const parts = (await content.known(server))
          .filter(({ name }) => name.endsWith('.jar'))
          .map(({ path, name, known }): Part => ({
            path,
            file: name,
            name: known.title ?? known.jar.name ?? name.replace(/\.jar$/, ''),
            number: known.jar.version ?? known.number,
            id: known.jar.id,
            needs: known.jar.needs,
            brings: known.jar.brings,
          }))
          .sort((a, b) => a.needs.length - b.needs.length || a.file.localeCompare(b.file))
        if (parts.length === 0) throw new Refusal(409, m`Es ist nichts eingeschaltet, das schuld sein könnte`)
        const probe = await probes.open(server, job)
        try {
          const attempt = (some: Part[]) => {
            const files = closeOver(some, parts)
            return probe.run(files, m`${files.size} von ${parts.length} Dateien`, share(some.length, parts.length))
          }
          const expected = unit.problem && packText(unit.problem.title)
          const report = (kind: Verdict['kind'], files: Verdict['files'], rest: number, solved = true) =>
            keep(server, {
              at: Date.now(),
              kind,
              files,
              rest,
              solved,
              runs: probe.runs(),
              seconds: Math.round((Date.now() - begun) / 1000),
            })
          const openly = async (work: () => Promise<Trial>, fine: (trial: Trial) => boolean) => {
            const trial = await work()
            if (trial.state === 'ok' || fine(trial) || !probe.closed()) return trial
            probe.release()
            return work()
          }
          const first = await openly(
            () => attempt(parts),
            ({ problem }) => expected === null || packText(problem!.title) === expected,
          )
          if (first.state === 'ok') return await report('clean', [], parts.length)
          const without = await openly(
            () => probe.run(new Set(), m`ganz ohne`, null),
            () => false,
          )
          if (without.state !== 'ok')
            return await report('bare', [{ path: '', name: '', number: null, group: 0, problem: told(without) }], parts.length)
          const needs = (part: Part, others: Part[]) => {
            const files = closeOver([part], parts)
            return others.some(({ file }) => files.has(file))
          }
          const { good, bad, solved } = await hunt({
            probe,
            all: parts,
            attempt,
            first,
            async refine(items, same) {
              if (items.length !== 1) return items
              for (const part of parts) if (part !== items[0] && needs(items[0]!, [part]) && (await same([part]))) return [part]
              return items
            },
            dependents: (items) => parts.filter((part) => needs(part, items)),
          })
          const guilty = bad.flatMap(({ items, trial }, group) =>
            items.map(({ path, name, number }) => ({ path, name, number, group, problem: told(trial) })),
          )
          return await report('culprits', guilty, good.length, solved)
        } finally {
          await probe.close()
        }
      })
    },
  }
}
