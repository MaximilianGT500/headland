import { mkdir, rename, rm } from 'node:fs/promises'
import { SOFTWARE_INFO, type Software } from '../shared/software.ts'
import { inner, m } from '../shared/speech.ts'
import type { NewServer } from '../shared/types.ts'
import type { Backups } from './backups.ts'
import { detect, flatten } from './detect.ts'
import { textOf, Refusal } from './errors.ts'
import { removeIn, within, writeIn } from './fence.ts'
import type { Files } from './files.ts'
import type { Jobs } from './jobs.ts'
import type { Networks } from './network.ts'
import type { Packs, ResolvedPack } from './packs.ts'
import { writeProperties } from './properties.ts'
import { isUp, type Servers, type Unit } from './servers.ts'
import type { SoftwareCatalog } from './software.ts'
import type { Content } from './content.ts'
import type { Tasks } from './tasks.ts'
import { unpack } from './archive.ts'

export function createCreator(tools: {
  servers: Servers
  jobs: Jobs
  files: Files
  packs: Packs
  backups: Backups
  networks: Networks
  software: SoftwareCatalog
  content: Content
  tasks: Tasks
}) {
  const { servers, jobs, files, packs, backups, networks, software, content, tasks } = tools

  const fail = (unit: Unit, error: unknown) => {
    unit.problem = { title: m`Die Einrichtung ist gescheitert`, text: textOf(error), line: null, fix: null, at: Date.now() }
    servers.setState(unit, unit.stored.ready ? 'stopped' : 'broken')
  }

  const recognise = async (unit: Unit, version: string) => {
    const found = await detect(servers.folderOf(unit.stored.id))
    if (found)
      Object.assign(unit.stored, found, {
        software: 'custom',
        version: version || found.version,
        launch: { kind: 'jar', file: 'server.jar' },
      })
  }

  servers.onStart(async (unit) => {
    const { stored } = unit
    if (!stored.settings.autoUpdate || !stored.build || jobs.of(stored.id)) return
    const latest = await software.latestBuild(stored.software, stored.version).catch(() => null)
    if (!latest || latest === stored.build) return
    unit.console.note(m`Neuer Build ${latest} wird installiert.`)
    await jobs
      .start(stored.id, m`Neuen Build installieren`, (job) =>
        packs.setUp(unit, { software: stored.software, version: stored.version, loader: null }, job),
      )
      .done.catch((error: unknown) => unit.console.note(m`Das Update ist gescheitert: ${inner(textOf(error))}`))
  })

  return {
    create(input: NewServer): Unit {
      const proxy = SOFTWARE_INFO[input.software].proxy
      if (!input.eula && !proxy)
        throw new Refusal(400, m`Ohne die EULA von Minecraft startet kein Server`, { eula: m`Bestätige die EULA von Minecraft` })
      const unit = servers.add({
        name: input.name,
        software: input.software,
        version: input.version,
        memory: input.memory,
        port: input.port,
      })
      const { id } = unit.stored
      const root = servers.folderOf(id)
      const { plan } = input
      if (plan) {
        Object.assign(unit.stored.settings, plan.settings)
        servers.save(unit)
      }
      servers.setState(unit, 'installing')
      jobs.start(id, m`Server einrichten`, async (job) => {
        const upload = input.upload ? files.upload(input.upload) : null
        try {
          await mkdir(root, { recursive: true })
          let pack: ResolvedPack | null = null
          if (input.import && upload) {
            job.step(m`Dateien werden entpackt`)
            await unpack(upload, root, (done, total) => job.step(m`Dateien werden entpackt`, total > 0 ? done / total : null))
            await flatten(root)
            const found = await detect(root)
            if (!found) throw new Refusal(400, m`In dem Archiv ist kein Minecraft-Server. Es fehlt eine startbare .jar.`)
            Object.assign(unit.stored, { ...found, build: null, ready: true })
            servers.save(unit)
          } else {
            if (input.pack) pack = await packs.fetchPack(input.pack, job)
            else if (upload && input.software !== 'custom') pack = await packs.fromUpload(upload)
            else if (upload) await within(root, 'server.jar', (place) => rename(upload, place), { link: true })
            const wish = pack ?? { software: input.software, version: input.version, loader: input.loader ?? null }
            await packs.setUp(unit, wish, job)
            if (input.software === 'custom') await recognise(unit, input.version)
            if (pack) await packs.apply(unit, pack, job)
          }
          if (SOFTWARE_INFO[unit.stored.software].proxy) await networks.prepare(id)
          else {
            await removeIn(root, 'eula.txt')
            await writeIn(root, 'eula.txt', 'eula=true\n')
            await writeProperties(root, {
              ...plan?.properties,
              ...(input.import || pack ? {} : { motd: input.name, 'level-seed': input.seed?.trim() ?? '' }),
              ...(input.import ? {} : { 'white-list': String(input.whitelist), 'enforce-whitelist': String(input.whitelist) }),
            })
          }
          servers.save(unit)
          for (const task of plan?.tasks ?? []) tasks.add(id, task)
          const lacking = plan && plan.content.length > 0 ? await content.fill(id, plan.content, job) : []
          if (lacking.length > 0)
            unit.problem = {
              title: m`Nicht alles aus der Vorlage ist da`,
              text: m`Für ${input.version} gibt es davon keine passende Fassung: ${lacking.join(', ')}`,
              line: null,
              fix: null,
              at: Date.now(),
            }
          if (pack && pack.blocked.length > 0)
            unit.problem = {
              title: m`${pack.blocked.length === 1 ? m`Ein Mod fehlt` : m`${pack.blocked.length} Mods fehlen`} noch`,
              text: m`Die Autoren erlauben den Download nur auf CurseForge selbst. Lad sie dort herunter und zieh sie unter Mods hinein: ${pack.blocked.map(({ name }) => name).join(', ')}`,
              line: null,
              fix: null,
              at: Date.now(),
            }
          servers.setState(unit, 'stopped')
          if (input.start && !unit.problem)
            setImmediate(() => void servers.start(id).catch((error: unknown) => servers.refuse(unit, error)))
        } catch (error) {
          fail(unit, error)
          throw error
        } finally {
          if (upload) await rm(upload, { force: true })
        }
      })
      return unit
    },

    change(id: string, wish: { software: Software; version: string; loader: string | null }, backup: boolean) {
      const unit = servers.need(id)
      if (isUp(unit.state)) throw new Refusal(409, m`Stopp den Server, bevor du die Version wechselst`)
      if (SOFTWARE_INFO[unit.stored.software].proxy !== SOFTWARE_INFO[wish.software].proxy)
        throw new Refusal(400, m`Aus einem Server wird kein Proxy`)
      return jobs.start(id, m`${inner(SOFTWARE_INFO[wish.software].title)} ${wish.version} installieren`, async (job) => {
        const before = unit.stored.ready
        try {
          if (backup && before) await backups.make(unit, 'switch', m`Vor ${inner(SOFTWARE_INFO[wish.software].title)} ${wish.version}`, job)
          servers.setState(unit, 'installing')
          await packs.setUp(unit, wish, job)
          if (wish.software === 'custom') await recognise(unit, wish.version)
          servers.save(unit)
          unit.problem = null
          servers.setState(unit, 'stopped')
        } catch (error) {
          fail(unit, error)
          throw error
        }
      })
    },
  }
}
