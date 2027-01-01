import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Language } from '../shared/speech.ts'
import type { Words } from '../shared/types.ts'
import type { Config } from './config.ts'
import type { Servers } from './servers.ts'
import type { Web } from './web.ts'

const SOURCE = 'https://raw.githubusercontent.com/misode/mcmeta'
const CODES: Record<Language, string> = {
  de: 'de_de',
  en: 'en_us',
  fr: 'fr_fr',
  es: 'es_es',
  it: 'it_it',
  nl: 'nl_nl',
  pl: 'pl_pl',
  pt: 'pt_br',
}
const SHAPE = 3
const BREWED = /^item\.minecraft\.(potion|splash_potion|lingering_potion|tipped_arrow)\.effect\.(\w+)$/
const TABS = ['story', 'nether', 'end', 'adventure', 'husbandry']

type Registries = Record<string, string[] | undefined>
type Lines = Record<string, string | undefined>
type Traits = Record<string, Record<string, unknown> | undefined>
type Goals = Record<string, { display?: { icon?: { id?: string; item?: string } } } | undefined>

export type Dictionary = ReturnType<typeof createDictionary>

export function buildWords(version: string, registries: Registries, lines: Lines, traits: Traits = {}, goals: Goals = {}): Words {
  const named = (ids: string[] | undefined, ...groups: string[]) =>
    Object.fromEntries(
      (ids ?? []).flatMap((id) => {
        const name = groups.map((group) => lines[`${group}.minecraft.${id.replaceAll('/', '.')}`]).find(Boolean)
        return name ? [[id, name]] : []
      }),
    )
  const item = named(registries.item, 'item', 'block')
  const block = Object.entries(named(registries.block, 'block'))
  return {
    version,
    item,
    block: Object.fromEntries(block.filter(([id]) => !item[id])),
    placed: block.flatMap(([id]) => (item[id] ? [id] : [])),
    entity: named(registries.entity_type, 'entity'),
    biome: named(registries['worldgen/biome'] ?? registries.biome, 'biome'),
    effect: named(registries.mob_effect, 'effect'),
    enchantment: named(registries.enchantment, 'enchantment'),
    brew: Object.fromEntries(
      Object.entries(lines).flatMap(([key, line]) => {
        const [, kind, potion] = BREWED.exec(key) ?? []
        return kind && potion && line ? [[`${kind}.${potion}`, line]] : []
      }),
    ),
    wear: Object.fromEntries(
      Object.entries(traits).flatMap(([id, parts]) => {
        const most = parts?.['minecraft:max_damage']
        return typeof most === 'number' ? [[id, most]] : []
      }),
    ),
    advancement: Object.fromEntries(
      (registries.advancement ?? []).flatMap((id): [string, [string, string, string]][] => {
        const [tab = '', ...rest] = id.split('/')
        const key = `advancements.${tab}.${rest.join('.')}`
        const title = TABS.includes(tab) && lines[`${key}.title`]
        const icon = goals[id]?.display?.icon
        const picture = (icon?.id ?? icon?.item ?? '').replace(/^minecraft:/, '')
        return title ? [[id, [title, lines[`${key}.description`] ?? '', picture]]] : []
      }),
    ),
  }
}

export function createDictionary({ config, servers, web }: { config: Config; servers: Servers; web: Web }) {
  const busy = new Map<string, Promise<Words | null>>()

  const newest = async (): Promise<string | null> => {
    const list = await web
      .cached<{ id: string; stable: boolean }[]>(`${SOURCE}/summary/versions/data.min.json`, 12 * 60)
      .catch(() => [] as { id: string; stable: boolean }[])
    return list.find(({ stable }) => stable)?.id ?? null
  }
  const traitsOf = (version: string) => web.cached<Traits>(`${SOURCE}/${version}-summary/item_components/data.min.json`, 10)
  const build = async (version: string, language: Language): Promise<Words | null> => {
    const [registries, lines] = await Promise.all([
      web.cached<Registries>(`${SOURCE}/${version}-summary/registries/data.min.json`, 10),
      web.cached<Lines>(`${SOURCE}/${version}-assets-json/assets/minecraft/lang/${CODES[language]}.json`, 10),
    ]).catch(() => [null, null] as const)
    if (!registries || !lines) return null
    const traits = await traitsOf(version)
      .catch(async () => {
        const other = await newest()
        return other ? traitsOf(other) : {}
      })
      .catch(() => ({}))
    const goals = await web.cached<Goals>(`${SOURCE}/${version}-summary/data/advancement/data.min.json`, 10).catch(() => ({}))
    return buildWords(version, registries, lines, traits, goals)
  }
  const load = (version: string, language: Language): Promise<Words | null> => {
    const key = `${version}-${language}`
    let work = busy.get(key)
    if (!work) {
      work = (async () => {
        const file = join(config.folders.cache, 'worte', `${key}-${SHAPE}.json`)
        const saved = await readFile(file, 'utf8')
          .then((text) => JSON.parse(text) as Words)
          .catch(() => null)
        if (saved) return saved
        const words = await build(version, language)
        if (!words) return null
        await mkdir(join(config.folders.cache, 'worte'), { recursive: true })
        await writeFile(`${file}.neu`, JSON.stringify(words))
        await rename(`${file}.neu`, file)
        return words
      })()
      busy.set(key, work)
      void work.then(
        (words) => words ?? busy.delete(key),
        () => busy.delete(key),
      )
    }
    return work
  }

  return {
    async words(server: string, language: Language): Promise<Words | null> {
      const { version } = servers.need(server).stored
      const own = /^[\w.-]+$/.test(version) ? await load(version, language) : null
      if (own) return own
      const other = await newest()
      return other && other !== version ? load(other, language) : null
    },
  }
}
