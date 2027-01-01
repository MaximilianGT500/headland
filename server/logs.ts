import { isIPv4, isIPv6 } from 'node:net'
import { pipeline } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { createGunzip } from 'node:zlib'
import { m } from '../shared/speech.ts'
import type { LogHits, Report } from '../shared/types.ts'
import { plain } from './console.ts'
import { Refusal } from './errors.ts'
import { listIn, openIn, statIn, streamIn } from './fence.ts'
import type { Servers } from './servers.ts'

const MCLOGS = 'https://api.mclo.gs/1/log'
const MOST_HITS = 300
const MOST_BYTES = 512 * 1024 * 1024
const MOST_LINES = 25_000
const MOST_SHARED = 10 * 1024 * 1024
const LONGEST_LINE = 16 * 1024
const HIDDEN = '**.**.**.**'
const LINES = 2500
const MOST_CRASH = 60_000
const RECENT = 7 * 24 * 60 * 60 * 1000

export const withoutAddresses = (text: string) =>
  text
    .replace(/(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?!\d|\.\d)/g, (found) =>
      isIPv4(found) && !found.startsWith('127.') && found !== '0.0.0.0' ? HIDDEN : found,
    )
    .replace(/(?<![\w:])(?:[\da-f]{1,4}:){8}\d{1,5}(?![\w:])/gi, HIDDEN)
    .replace(/(?<![\w:])[\da-f]{0,4}(?::[\da-f]{0,4}){2,7}(?![\w:])/gi, (found) => (isIPv6(found) && found !== '::1' ? HIDDEN : found))

async function part(root: string, path: string, most: number, fromEnd: boolean): Promise<string> {
  const file = await openIn(root, path)
  try {
    const { size } = await file.stat()
    const length = Math.min(size, most)
    const { bytesRead, buffer } = await file.read(Buffer.alloc(length), 0, length, fromEnd ? size - length : 0)
    return buffer.toString('utf8', 0, bytesRead)
  } finally {
    await file.close()
  }
}

async function* linesOf(parts: AsyncIterable<Buffer>, spend: (bytes: number) => boolean): AsyncGenerator<string> {
  const decoder = new StringDecoder('utf8')
  let rest = ''
  for await (const data of parts) {
    const lines = (rest + decoder.write(data)).split('\n')
    rest = lines.pop()!
    for (const line of lines) yield line.endsWith('\r') ? line.slice(0, -1) : line
    if (rest.length > LONGEST_LINE) {
      yield rest
      rest = ''
    }
    if (!spend(data.length)) return
  }
  rest += decoder.end()
  if (rest) yield rest
}

export function createLogs({ servers }: { servers: Servers }) {
  const rootOf = (server: string) => servers.folderOf(servers.need(server).stored.id)

  const newest = async (root: string, folder: string, wanted: RegExp) => {
    const entries = await listIn(root, folder).catch(() => [])
    const files = entries
      .filter((entry) => wanted.test(entry.name))
      .map(async ({ name }) => {
        const path = folder ? `${folder}/${name}` : name
        const info = await statIn(root, path).catch(() => null)
        return info?.isFile() ? [{ name, path, at: info.mtimeMs }] : []
      })
    return (await Promise.all(files)).flat().sort((a, b) => b.at - a.at)
  }

  const crashOf = async (server: string): Promise<Report['crash']> => {
    const root = rootOf(server)
    const found = await Promise.all([newest(root, 'crash-reports', /\.(?:txt|log)$/), newest(root, '', /^hs_err_pid\d+\.log$/)])
    const last = found.flat().sort((a, b) => b.at - a.at)[0]
    if (!last || last.at < Date.now() - RECENT) return null
    const text = await part(root, last.path, MOST_CRASH * 4, false).catch(() => '')
    return text ? { file: last.path, at: Math.round(last.at), text: text.slice(0, MOST_CRASH) } : null
  }

  return {
    async report(server: string): Promise<Omit<Report, 'machine'>> {
      return { lines: servers.need(server).console.text(LINES), crash: await crashOf(server) }
    },

    async search(server: string, wanted: string): Promise<LogHits> {
      const root = rootOf(server)
      const files = await newest(root, 'logs', /\.log(?:\.gz)?$/)
      const text = wanted.trim().toLowerCase()
      const found: LogHits = { hits: [], files: files.length, more: false }
      if (text.length < 2) return found
      let left = MOST_BYTES
      const spend = (bytes: number) => (left -= bytes) > 0
      for (const { name, path } of files) {
        if (found.hits.length >= MOST_HITS || left <= 0) return { ...found, more: true }
        const inside: LogHits['hits'] = []
        let line = 0
        try {
          const { body } = await streamIn(root, path)
          const unpacked = name.endsWith('.gz') ? createGunzip() : null
          if (unpacked) pipeline(body, unpacked, () => undefined)
          for await (const entry of linesOf(unpacked ?? body, spend)) {
            line++
            const clean = plain(entry)
            if (clean.toLowerCase().includes(text)) inside.push({ file: name, line, text: clean.slice(0, 500) })
            if (inside.length >= MOST_HITS) break
          }
        } catch {
          inside.length = Math.min(inside.length, MOST_HITS)
        }
        found.hits.push(...inside.reverse())
      }
      return left > 0 ? found : { ...found, more: true }
    },

    async share(server: string): Promise<{ url: string }> {
      const text = await part(rootOf(server), 'logs/latest.log', MOST_SHARED * 2, true).catch((error: unknown) => {
        if (error instanceof Refusal) throw error
        return ''
      })
      if (!text.trim()) throw new Refusal(404, m`Es gibt noch kein Log`)
      const content = withoutAddresses(plain(text).split('\n').slice(-MOST_LINES).join('\n')).slice(-MOST_SHARED)
      const response = await fetch(MCLOGS, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content, source: 'Headland' }),
        signal: AbortSignal.timeout(20_000),
      }).catch(() => null)
      const answer = (await response?.json().catch(() => null)) as { success?: boolean; url?: string } | null | undefined
      if (!answer?.success || !answer.url?.startsWith('https://mclo.gs/')) throw new Refusal(502, m`mclo.gs nimmt das Log gerade nicht an`)
      return { url: answer.url }
    },
  }
}
