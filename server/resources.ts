import { existsSync } from 'node:fs'
import { rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { m } from '../shared/speech.ts'
import type { ResourcePack } from '../shared/types.ts'
import { Refusal } from './errors.ts'
import type { Files } from './files.ts'
import type { Pool } from './pool.ts'
import { readProperties, writeProperties } from './properties.ts'
import type { Servers } from './servers.ts'
import { openZip } from './zip.ts'

const FILE = 'resourcepack.zip'
const MOST = 250 * 1024 * 1024

export function createResources({ servers, files, pool }: { servers: Servers; files: Files; pool: Pool }) {
  const rootOf = (server: string) => servers.folderOf(servers.need(server).stored.id)

  const read = async (server: string): Promise<ResourcePack | null> => {
    const file = join(rootOf(server), FILE)
    const info = await stat(file).catch(() => null)
    if (!info) return null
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
        await rename(upload, join(rootOf(server), FILE))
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
      await rm(join(rootOf(server), FILE), { force: true })
      await writeProperties(rootOf(server), { 'resource-pack': '', 'resource-pack-sha1': '' })
    },
    async file(server: string, sha1: string) {
      const path = join(servers.folderOf(server), FILE)
      if (!servers.units.has(server) || !existsSync(path)) return null
      return (await readProperties(servers.folderOf(server)))['resource-pack-sha1'] === sha1 ? path : null
    },
  }
}
