import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, rename, rm, stat, utimes } from 'node:fs/promises'
import { dirname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { m } from '../shared/speech.ts'
import type { ResourcePack } from '../shared/types.ts'
import { Refusal } from './errors.ts'
import { removeIn, statIn, streamIn, within } from './fence.ts'
import type { Files } from './files.ts'
import type { Pool } from './pool.ts'
import { readProperties, writeProperties } from './properties.ts'
import type { Servers } from './servers.ts'
import { openZip } from './zip.ts'

const FILE = 'resourcepack.zip'
const MOST = 250 * 1024 * 1024

export function createResources({ servers, files, pool }: { servers: Servers; files: Files; pool: Pool }) {
  const rootOf = (server: string) => servers.folderOf(servers.need(server).stored.id)
  const copies = new Map<string, { mark: string; path: Promise<string | null> }>()

  const copy = async (root: string, sha1: string): Promise<string | null> => {
    const path = files.upload(`${randomUUID()}.zip`)
    await mkdir(dirname(path), { recursive: true })
    const sum = createHash('sha1')
    try {
      const { body } = await streamIn(root, FILE, { end: MOST })
      body.on('data', (part) => sum.update(part))
      await pipeline(body, createWriteStream(path))
    } catch (error) {
      await rm(path, { force: true })
      throw error
    }
    if (sum.digest('hex') === sha1) return path
    await rm(path, { force: true })
    return null
  }

  const read = async (server: string): Promise<ResourcePack | null> => {
    const info = await statIn(rootOf(server), FILE).catch(() => null)
    if (!info?.isFile()) return null
    const properties = await readProperties(rootOf(server))
    return { size: info.size, sha1: properties['resource-pack-sha1'] ?? '', url: properties['resource-pack'] ?? '' }
  }

  return {
    read,
    async put(server: string, body: ReadableStream<Uint8Array> | null, base: string) {
      if (!URL.canParse(base) || !/^https?:$/.test(new URL(base).protocol)) throw new Refusal(400, m`Diese Adresse geht nicht`)
      const upload = files.upload(await files.keepUpload(FILE, body))
      try {
        if ((await stat(upload)).size > MOST) throw new Refusal(413, m`Minecraft lädt höchstens 250 MB`)
        const zip = await openZip(upload)
        const fits = zip.entries.some(({ name }) => name === 'pack.mcmeta')
        await zip.close()
        if (!fits) throw new Refusal(400, m`Das ist kein Ressourcenpaket. Die Datei pack.mcmeta muss ganz oben im Archiv liegen.`)
        const sha1 = await pool.run('hashFile', upload, 'sha1')
        await within(rootOf(server), FILE, (place) => rename(upload, place), { link: true, make: true })
        await writeProperties(rootOf(server), {
          'resource-pack': `${new URL(base).origin}/pack/${server}/${sha1}.zip`,
          'resource-pack-sha1': sha1,
        })
      } finally {
        await rm(upload, { force: true })
      }
      return read(server)
    },
    async remove(server: string) {
      await removeIn(rootOf(server), FILE)
      await writeProperties(rootOf(server), { 'resource-pack': '', 'resource-pack-sha1': '' })
    },
    async file(server: string, sha1: string): Promise<string | null> {
      if (!servers.units.has(server)) return null
      const root = servers.folderOf(server)
      const info = await statIn(root, FILE).catch(() => null)
      if (!info?.isFile() || (await readProperties(root))['resource-pack-sha1'] !== sha1) return null
      const mark = `${sha1} ${info.size} ${info.mtimeMs}`
      const before = copies.get(server)
      const known = before?.mark === mark ? await before.path.catch(() => undefined) : undefined
      if (known === null) return null
      if (known && existsSync(known)) {
        await utimes(known, new Date(), new Date())
        return known
      }
      const now = copies.get(server)
      if (now && now !== before && now.mark === mark) return now.path
      const path = copy(root, sha1)
      copies.set(server, { mark, path })
      if (before) void before.path.then((old) => (old ? rm(old, { force: true }) : undefined)).catch(() => undefined)
      return path
    },
  }
}
