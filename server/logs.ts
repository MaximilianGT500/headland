import { createReadStream } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { isIPv4, isIPv6 } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { createGunzip } from 'node:zlib'
import { m } from '../shared/speech.ts'
import type { LogHits, Report } from '../shared/types.ts'
import { plain } from './console.ts'
import { Refusal } from './errors.ts'
import type { Servers } from './servers.ts'

const MCLOGS = 'https://api.mclo.gs/1/log'
const MOST_HITS = 300
const MOST_BYTES = 512 * 1024 * 1024
const MOST_LINES = 25_000
const MOST_SHARED = 10 * 1024 * 1024
const HIDDEN = '**.**.**.**'
const LINES = 2500
const MOST_CRASH = 60_000
const RECENT = 7 * 24 * 60 * 60 * 1000

export const withoutAddresses = (text: string) =>
  text
    .replace(/(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/g, (found) =>
      isIPv4(found) && !found.startsWith('127.') && found !== '0.0.0.0' ? HIDDEN : found,
    )
    .replace(/(?<![\w:])[\da-f]{0,4}(?::[\da-f]{0,4}){2,7}(?![\w:])/gi, (found) => (isIPv6(found) && found !== '::1' ? HIDDEN : found))

export function createLogs({ servers }: { servers: Servers }) {
  const folderOf = (server: string) => join(servers.folderOf(servers.need(server).stored.id), 'logs')

  const filesOf = async (server: string) => {
    const folder = folderOf(server)
    const names = (await readdir(folder).catch(() => [] as string[])).filter((name) => /\.log(?:\.gz)?$/.test(name))
    const files = await Promise.all(
      names.map(async (name) => {
        const { mtimeMs, size } = await stat(join(folder, name))
        return { name, at: mtimeMs, size }
      }),
    )
    return files.sort((a, b) => b.at - a.at)
  }

  const crashOf = async (server: string): Promise<Report['crash']> => {
    const root = servers.folderOf(servers.need(server).stored.id)
    const names = [
      ...(await readdir(join(root, 'crash-reports')).catch(() => [] as string[])).map((name) => `crash-reports/${name}`),
      ...(await readdir(root).catch(() => [] as string[])).filter((name) => /^hs_err_pid\d+\.log$/.test(name)),
    ].filter((name) => /\.(?:txt|log)$/.test(name))
    const found = await Promise.all(
      names.map(async (name) => ({ name, at: (await stat(join(root, name)).catch(() => null))?.mtimeMs ?? 0 })),
    )
    const newest = found.sort((one, other) => other.at - one.at)[0]
    if (!newest || newest.at < Date.now() - RECENT) return null
    const text = await readFile(join(root, newest.name), 'utf8').catch(() => '')
    return text ? { file: newest.name, at: Math.round(newest.at), text: text.slice(0, MOST_CRASH) } : null
  }

  return {
    async report(server: string): Promise<Omit<Report, 'machine'>> {
      return { lines: servers.need(server).console.text(LINES), crash: await crashOf(server) }
    },

    async search(server: string, wanted: string): Promise<LogHits> {
      const folder = folderOf(server)
      const files = await filesOf(server)
      const text = wanted.trim().toLowerCase()
      const found: LogHits = { hits: [], files: files.length, more: false }
      if (text.length < 2) return found
      let read = 0
      for (const { name, size } of files) {
        if (found.hits.length >= MOST_HITS || read > MOST_BYTES) return { ...found, more: true }
        read += size
        const raw = createReadStream(join(folder, name))
        const source = name.endsWith('.gz') ? raw.on('error', () => undefined).pipe(createGunzip()) : raw
        source.on('error', () => undefined)
        const inside: LogHits['hits'] = []
        let line = 0
        try {
          for await (const entry of createInterface({ input: source, crlfDelay: Infinity })) {
            line++
            const clean = plain(entry)
            if (clean.toLowerCase().includes(text)) inside.push({ file: name, line, text: clean.slice(0, 500) })
            if (inside.length >= MOST_HITS) break
          }
        } catch {
          inside.length = Math.min(inside.length, MOST_HITS)
        } finally {
          raw.destroy()
        }
        found.hits.push(...inside.reverse())
      }
      return found
    },

    async share(server: string): Promise<{ url: string }> {
      const text = await readFile(join(folderOf(server), 'latest.log'), 'utf8').catch(() => '')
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
