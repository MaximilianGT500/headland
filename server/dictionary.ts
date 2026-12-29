import { mkdir, readFile, writeFile } from 'node:fs/promises'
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
const SHAPE = 2
const TABS = ['story', 'nether', 'end', 'adventure', 'husbandry']

type Registries = Record<string, string[] | undefined>
type Lines = Record<string, string | undefined>

export type Dictionary = ReturnType<typeof createDictionary>

export function buildWords(version: string, registries: Registries, lines: Lines): Words {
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
    advancement: Object.fromEntries(
      (registries.advancement ?? []).flatMap((id): [string, [string, string]][] => {
        const [tab = '', ...rest] = id.split('/')
        const key = `advancements.${tab}.${rest.join('.')}`
        const title = TABS.includes(tab) && lines[`${key}.title`]
        return title ? [[id, [title, lines[`${key}.description`] ?? '']]] : []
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
  const build = async (version: string, language: Language): Promise<Words | null> => {
    const [registries, lines] = await Promise.all([
      web.cached<Registries>(`${SOURCE}/${version}-summary/registries/data.min.json`, 10),
      web.cached<Lines>(`${SOURCE}/${version}-assets-json/assets/minecraft/lang/${CODES[language]}.json`, 10),
    ]).catch(() => [null, null] as const)
    return registries && lines ? buildWords(version, registries, lines) : null
  }
  const load = (version: string, language: Language): Promise<Words | null> => {
    const key = `${version}-${language}`
    let work = busy.get(key)
    if (!work) {
      work = (async () => {
        const file = join(config.folders.cache, 'worte', `${key}-${SHAPE}.json`)
        const saved = await readFile(file, 'utf8').catch(() => null)
        if (saved) return JSON.parse(saved) as Words
        const words = await build(version, language)
        if (!words) return null
        await mkdir(join(config.folders.cache, 'worte'), { recursive: true })
        await writeFile(file, JSON.stringify(words))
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
