import { availableParallelism } from 'node:os'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { m } from '../shared/speech.ts'
import type { Advice } from '../shared/types.ts'
import type { Content } from './content.ts'
import type { Database } from './db.ts'
import { Refusal } from './errors.ts'
import { readProperties, writeProperties } from './properties.ts'
import type { Servers } from './servers.ts'

const DAY = 24 * 60 * 60 * 1000
const BUSY = 40

interface Mod {
  slug: string
  ids: string[]
  title: string
  text: string
}

const MODS: Mod[] = [
  {
    slug: 'lithium',
    ids: ['lithium', 'canary', 'radium'],
    title: m`Lithium installieren`,
    text: m`Beschleunigt Physik, Kreaturen und Blöcke, ohne das Spiel zu verändern.`,
  },
  {
    slug: 'ferrite-core',
    ids: ['ferritecore'],
    title: m`FerriteCore installieren`,
    text: m`Senkt den Bedarf an Arbeitsspeicher, vor allem mit vielen Mods.`,
  },
  {
    slug: 'krypton',
    ids: ['krypton', 'krypton_reforged', 'krypton_fnp'],
    title: m`Krypton installieren`,
    text: m`Entlastet das Netzwerk, wenn viele Spieler online sind.`,
  },
]

export function createAdvisor({ db, servers, content }: { db: Database; servers: Servers; content: Content }) {
  const list = async (server: string): Promise<Advice[]> => {
    const unit = servers.need(server)
    const { stored } = unit
    const { software, settings } = stored
    const info = SOFTWARE_INFO[software]
    if (info.proxy) return []
    const properties = await readProperties(servers.folderOf(server))
    const ticks = db
      .all<{ tick: number }>(
        'SELECT tick FROM metrics WHERE server_id = ? AND at > ? AND tick IS NOT NULL ORDER BY tick',
        server,
        Date.now() - DAY,
      )
      .map(({ tick }) => tick)
    const slowest = ticks[Math.floor(ticks.length * 0.95)] ?? null
    const busy = slowest !== null && slowest > BUSY
    const advice: Advice[] = []
    const add = (entry: Advice) => advice.push(entry)

    if (slowest !== null)
      add({
        id: 'tick',
        tone: slowest > 50 ? 'fail' : busy ? 'wait' : 'ok',
        title: slowest > 50 ? m`Der Server kommt nicht hinterher` : busy ? m`Der Server ist knapp dran` : m`Der Server hat genug Luft`,
        text: m`In den letzten 24 Stunden dauerten 95 % der Ticks höchstens ${Math.round(slowest * 10) / 10} ms. Ab 50 ms ruckelt es.`,
        apply: null,
        source: null,
      })
    if (unit.stats?.heap && unit.stats.heapMax && unit.stats.heap / unit.stats.heapMax > 0.9)
      add({
        id: 'heap',
        tone: 'wait',
        title: m`Der Arbeitsspeicher ist fast voll`,
        text: m`Java räumt dann ständig auf, und das kostet Ticks. Gib dem Server mehr RAM.`,
        apply: null,
        source: null,
      })
    if (settings.cpus > 0 && settings.cpus < 2)
      add({
        id: 'cpus',
        tone: 'wait',
        title: m`Die CPU-Grenze bremst`,
        text: m`Neben dem Spiel rechnen Speicherbereinigung und Chunks mit. Mit weniger als zwei Kernen bremsen sie sich gegenseitig aus.`,
        apply: 'cpus',
        source: null,
      })
    if (Number(properties['simulation-distance'] ?? 10) > 8 && (busy || slowest === null))
      add({
        id: 'simulation',
        tone: busy ? 'wait' : 'off',
        title: m`Simulationsweite auf 6 senken`,
        text: m`Gerade sind es ${properties['simulation-distance'] ?? 10} Chunks. Das ist meist der größte Hebel, und beim Spielen fällt es kaum auf.`,
        apply: 'simulation',
        source: null,
      })
    if (Number(properties['view-distance'] ?? 10) > 10)
      add({
        id: 'view',
        tone: 'off',
        title: m`Sichtweite auf 10 senken`,
        text: m`Gerade sind es ${properties['view-distance']} Chunks. Jeder Schritt kostet RAM und Bandbreite.`,
        apply: 'view',
        source: null,
      })
    if ((properties['sync-chunk-writes'] ?? 'true') === 'true')
      add({
        id: 'sync',
        tone: 'off',
        title: m`Chunks verzögert schreiben`,
        text: m`Der Server wartet dann nicht mehr auf die Festplatte. Fällt der Strom aus, fehlen die letzten Sekunden.`,
        apply: 'sync',
        source: null,
      })
    if (stored.proxy && properties['network-compression-threshold'] !== '-1')
      add({
        id: 'compression',
        tone: 'off',
        title: m`Kompression hinter dem Proxy abschalten`,
        text: m`Der Proxy packt die Pakete schon. Doppelt kostet nur CPU.`,
        apply: 'compression',
        source: null,
      })
    if (software === 'vanilla')
      add({
        id: 'paper',
        tone: 'off',
        title: m`Zu Paper wechseln`,
        text: m`Paper nimmt deine Welt mit und rechnet deutlich sparsamer. Den Wechsel findest du unter Einstellungen.`,
        apply: null,
        source: null,
      })
    if (settings.cores && settings.cores.split(',').length < 2 && availableParallelism() > 2)
      add({
        id: 'cores',
        tone: 'off',
        title: m`Mehr Kerne freigeben`,
        text: m`Der Server ist auf einen Kern festgelegt. Die Speicherbereinigung braucht einen zweiten.`,
        apply: null,
        source: null,
      })
    if (info.content === 'mod') {
      const ids = new Set(
        (await content.known(server)).filter(({ name }) => !name.endsWith('.disabled')).map(({ known }) => known.jar.id ?? ''),
      )
      for (const mod of MODS)
        if (!mod.ids.some((id) => ids.has(id)))
          add({ id: `mod:${mod.slug}`, tone: 'off', title: mod.title, text: mod.text, apply: `mod:${mod.slug}`, source: 'Modrinth' })
    }
    return advice
  }

  return {
    list,
    async apply(server: string, id: string) {
      const unit = servers.need(server)
      const root = servers.folderOf(server)
      const mod = MODS.find(({ slug }) => id === `mod:${slug}`)
      if (mod) return content.install(server, 'modrinth', mod.slug, null)
      if (id === 'cpus') {
        unit.stored.settings.cpus = 0
        servers.save(unit)
        return null
      }
      const patch: Record<string, Record<string, string>> = {
        simulation: { 'simulation-distance': '6' },
        view: { 'view-distance': '10' },
        sync: { 'sync-chunk-writes': 'false' },
        compression: { 'network-compression-threshold': '-1' },
      }
      if (!Object.hasOwn(patch, id)) throw new Refusal(404, m`Diesen Vorschlag gibt es nicht`)
      await writeProperties(root, patch[id]!)
      return null
    },
  }
}
