import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { copyFile, constants, mkdir, rename, rm, stat, utimes } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { m } from '../shared/speech.ts'
import { Refusal } from './errors.ts'
import { within } from './fence.ts'

const MINUTE = 60 * 1000
const MOST_REMEMBERED = 500
const LENGTHS = { sha512: 128, sha256: 64, sha1: 40, md5: 32 } as const
const SUMS = ['sha512', 'sha256', 'sha1', 'md5'] as const

export interface Download {
  url: string
  size?: number | undefined
  sha1?: string | undefined
  sha256?: string | undefined
  sha512?: string | undefined
  md5?: string | undefined
}

export type Web = ReturnType<typeof createWeb>

const hostOf = (url: string) => new URL(url).hostname
const damaged = (url: string) => new Refusal(502, m`Die Datei von ${hostOf(url)} ist beschädigt angekommen. Die Prüfsumme stimmt nicht.`)

function sumOf(file: Download): { kind: (typeof SUMS)[number]; sum: string } | null {
  const kind = SUMS.find((one) => file[one])
  if (!kind) return null
  const sum = String(file[kind]).toLowerCase()
  if (sum.length !== LENGTHS[kind] || !/^[\da-f]+$/.test(sum)) throw damaged(file.url)
  return { kind, sum }
}

export async function inParallel<T>(items: readonly T[], width: number, work: (item: T, index: number) => Promise<void>) {
  let next = 0
  const problems: unknown[] = []
  await Promise.all(
    Array.from({ length: Math.min(width, items.length) }, async () => {
      while (next < items.length && problems.length === 0) {
        const index = next++
        try {
          await work(items[index]!, index)
        } catch (error) {
          problems.push(error)
        }
      }
    }),
  )
  if (problems.length > 0) throw problems[0]
}

export function createWeb(agent: string, cacheFolder: string, tempFolder: string) {
  const remembered = new Map<string, { until: number; value: Promise<unknown> }>()

  const ask = async (url: string, init: RequestInit = {}, seconds = 20): Promise<Response> => {
    const signals = [AbortSignal.timeout(seconds * 1000), ...(init.signal ? [init.signal] : [])]
    const response = await fetch(url, {
      ...init,
      headers: { 'user-agent': agent, ...(init.headers as Record<string, string> | undefined) },
      signal: AbortSignal.any(signals),
    }).catch((error: unknown) => {
      if (init.signal?.aborted) throw error
      throw new Refusal(502, m`${hostOf(url)} ist gerade nicht erreichbar`)
    })
    if (response.status === 429) throw new Refusal(502, m`${hostOf(url)} bremst uns gerade. Probier es in einer Minute noch einmal.`)
    return response
  }

  const read = async (url: string, init: RequestInit = {}) => {
    const response = await ask(url, init)
    if (response.status === 404) throw new Refusal(404, m`${hostOf(url)} kennt das nicht`)
    if (!response.ok) throw new Refusal(502, m`${hostOf(url)} antwortet mit ${response.status}`)
    return response
  }

  const remember = <T>(key: string, minutes: number, work: () => Promise<T>): Promise<T> => {
    const known = remembered.get(key)
    if (known && known.until > Date.now()) return known.value as Promise<T>
    const value = work()
    remembered.set(key, { until: Date.now() + minutes * MINUTE, value })
    value.catch(() => remembered.delete(key))
    if (remembered.size > MOST_REMEMBERED) {
      for (const [old, entry] of remembered) if (entry.until < Date.now()) remembered.delete(old)
      for (const old of remembered.keys()) {
        if (remembered.size <= MOST_REMEMBERED) break
        remembered.delete(old)
      }
    }
    return value
  }

  const data = dirname(cacheFolder)
  const yardOf = (target: string) => {
    const [kind = '', id = '', ...rest] = relative(data, target).split(sep)
    const shared = kind === 'servers' || kind === 'run' || (kind === 'temp' && id.startsWith('probe-'))
    return shared && rest.length > 0
      ? { root: join(data, kind, id), path: rest.join(sep) }
      : { root: dirname(target), path: basename(target) }
  }
  const put = async (target: string, bring: (fresh: string) => Promise<void>) => {
    const { root, path } = yardOf(target)
    await mkdir(root, { recursive: true })
    await within(
      root,
      path,
      async (place) => {
        const fresh = join(dirname(place), `.${randomUUID()}.neu`)
        try {
          await bring(fresh)
          await rename(fresh, place)
        } catch (error) {
          await rm(fresh, { force: true })
          throw error
        }
      },
      { make: true },
    )
  }

  const fetchTo = async (file: Download, target: string, onBytes: (count: number) => void, signal?: AbortSignal) => {
    const wanted = sumOf(file)
    const response = await ask(file.url, signal ? { signal } : {}, 60 * 30)
    if (!response.ok || !response.body) throw new Refusal(502, m`${hostOf(file.url)} antwortet mit ${response.status}`)
    const hash = wanted ? createHash(wanted.kind) : null
    const temp = join(tempFolder, randomUUID())
    await mkdir(tempFolder, { recursive: true })
    try {
      await pipeline(
        response.body,
        new Transform({
          transform(chunk: Buffer, _encoding, done) {
            hash?.update(chunk)
            onBytes(chunk.length)
            done(null, chunk)
          },
        }),
        createWriteStream(temp),
      )
      if (wanted && hash!.digest('hex') !== wanted.sum) throw damaged(file.url)
      await put(target, (fresh) => rename(temp, fresh))
    } finally {
      await rm(temp, { force: true })
    }
  }

  return {
    json: <T>(url: string, init?: RequestInit) => read(url, init).then((response) => response.json() as Promise<T>),
    text: (url: string, init?: RequestInit) => read(url, init).then((response) => response.text()),
    bytes: async (url: string, init?: RequestInit) => Buffer.from(await (await read(url, init)).arrayBuffer()),
    ask,
    remember,
    cached: <T>(url: string, minutes: number, init?: RequestInit) =>
      remember(url, minutes, () => read(url, init).then((response) => response.json() as Promise<T>)),
    cachedText: (url: string, minutes: number) => remember(url, minutes, () => read(url).then((response) => response.text())),
    forget: () => remembered.clear(),

    async download(file: Download, target: string, onBytes: (count: number) => void = () => undefined, signal?: AbortSignal) {
      const wanted = sumOf(file)
      if (!wanted || wanted.kind === 'md5') return fetchTo(file, target, onBytes, signal)
      const stored = join(cacheFolder, 'files', wanted.sum.slice(0, 2), wanted.sum)
      const known = await stat(stored).catch(() => null)
      if (known && (!file.size || known.size === file.size)) {
        onBytes(known.size)
        await utimes(stored, new Date(), new Date())
      } else await fetchTo(file, stored, onBytes, signal)
      await put(target, (fresh) => copyFile(stored, fresh, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL))
    },
  }
}
