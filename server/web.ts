import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { copyFile, constants, mkdir, rename, rm, stat, utimes } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import { m } from '../shared/speech.ts'
import { Refusal } from './errors.ts'

const MINUTE = 60 * 1000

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

export async function inParallel<T>(items: readonly T[], width: number, work: (item: T, index: number) => Promise<void>) {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(width, items.length) }, async () => {
      while (next < items.length) {
        const index = next++
        await work(items[index]!, index)
      }
    }),
  )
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
    if (remembered.size > 500) for (const [old, entry] of remembered) if (entry.until < Date.now()) remembered.delete(old)
    return value
  }

  const fetchTo = async (file: Download, target: string, onBytes: (count: number) => void, signal?: AbortSignal) => {
    const response = await ask(file.url, signal ? { signal } : {}, 60 * 30)
    if (!response.ok || !response.body) throw new Refusal(502, m`${hostOf(file.url)} antwortet mit ${response.status}`)
    const kind = file.sha512 ? 'sha512' : file.sha256 ? 'sha256' : file.sha1 ? 'sha1' : file.md5 ? 'md5' : null
    const hash = kind ? createHash(kind) : null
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
      if (kind && hash!.digest('hex') !== file[kind]!.toLowerCase())
        throw new Refusal(502, m`Die Datei von ${hostOf(file.url)} ist beschädigt angekommen. Die Prüfsumme stimmt nicht.`)
      await mkdir(dirname(target), { recursive: true })
      await rename(temp, target)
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
      const key = file.sha512 ?? file.sha256 ?? file.sha1
      if (!key) return fetchTo(file, target, onBytes, signal)
      const stored = join(cacheFolder, 'files', key.slice(0, 2), key)
      const known = await stat(stored).catch(() => null)
      if (known && (!file.size || known.size === file.size)) {
        onBytes(known.size)
        await utimes(stored, new Date(), new Date())
      } else await fetchTo(file, stored, onBytes, signal)
      await mkdir(dirname(target), { recursive: true })
      const temp = `${target}.neu`
      await copyFile(stored, temp, constants.COPYFILE_FICLONE)
      await rename(temp, target)
    },
  }
}
