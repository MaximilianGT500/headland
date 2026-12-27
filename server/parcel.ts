import { createHash, timingSafeEqual } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import { m } from '../shared/speech.ts'
import type { Config } from './config.ts'
import { Refusal } from './errors.ts'
import { tarParts, type TarFile } from './tar.ts'

export const SCRIPTS = ['install.sh', 'install.ps1'] as const
export type Script = (typeof SCRIPTS)[number]
export const SETUP = [
  ...SCRIPTS,
  'install.cmd',
  'compose.yaml',
  '.env.example',
  '.env.en.example',
  'docker/Caddyfile',
  'docker/Dockerfile.fertig',
  'docker/headland',
  'docker/headland-host',
] as const
const APP = ['package.json', 'agent', 'dist', 'node_modules', 'server', 'shared']
const NAME = 'paket.tar.gz'

export const ticketOf = (key: string) => createHash('sha256').update(`paket:${key}`).digest('hex')
export const sameTicket = (one: string, other: string) =>
  one.length === other.length && timingSafeEqual(Buffer.from(one), Buffer.from(other))

async function* filesIn(folder: string, name: string): AsyncGenerator<TarFile> {
  const path = join(folder, name)
  const info = await stat(path)
  if (!info.isDirectory()) return yield { name: `app/${name}`, at: info.mtimeMs, from: path }
  for (const entry of (await readdir(path, { withFileTypes: true })).sort((one, other) => one.name.localeCompare(other.name)))
    if (entry.isFile() || entry.isDirectory()) yield* filesIn(folder, `${name}/${entry.name}`)
}

export function createParcel({ config, root = resolve(import.meta.dirname, '..') }: { config: Config; root?: string }) {
  const packed = join(root, 'setup')
  const setup = existsSync(packed) ? packed : root
  let making: Promise<string> | null = null

  async function* parts(): AsyncGenerator<TarFile> {
    const at = Date.now()
    for (const name of SETUP) yield { name: name === 'docker/Dockerfile.fertig' ? 'Dockerfile' : name, at, from: join(setup, name) }
    for (const name of APP) yield* filesIn(root, name)
  }
  const make = async () => {
    const target = join(config.folders.cache, NAME)
    await mkdir(config.folders.cache, { recursive: true })
    await pipeline(Readable.from(tarParts(parts())), createGzip({ level: 6 }), createWriteStream(`${target}.neu`))
    await rename(`${target}.neu`, target)
    return target
  }

  return {
    script: async (name: Script) => (await readFile(join(setup, name), 'utf8')).replace(/^\uFEFF/, ''),
    async open() {
      if (setup !== packed) throw new Refusal(409, m`Das Paket für Nodes gibt es nur, wenn Headland im Container läuft`)
      making ??= make().catch((error: unknown) => {
        making = null
        throw error
      })
      const path = await making
      return { size: (await stat(path)).size, stream: createReadStream(path) }
    },
  }
}
