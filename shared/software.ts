import { m, type Text } from './speech.ts'

export const SOFTWARE = ['paper', 'purpur', 'folia', 'vanilla', 'fabric', 'quilt', 'neoforge', 'forge', 'velocity', 'custom'] as const

export type Software = (typeof SOFTWARE)[number]
export type ContentKind = 'mod' | 'plugin'

export interface SoftwareInfo {
  title: string
  hint: Text
  content: ContentKind | null
  folder: string | null
  loaders: string[]
  hasLoader: boolean
  proxy: boolean
}

export const SOFTWARE_INFO: Record<Software, SoftwareInfo> = {
  paper: {
    title: 'Paper',
    hint: m`Schnell, mit Plugins`,
    content: 'plugin',
    folder: 'plugins',
    loaders: ['paper', 'spigot', 'bukkit'],
    hasLoader: false,
    proxy: false,
  },
  purpur: {
    title: 'Purpur',
    hint: m`Paper mit mehr Einstellungen`,
    content: 'plugin',
    folder: 'plugins',
    loaders: ['purpur', 'paper', 'spigot', 'bukkit'],
    hasLoader: false,
    proxy: false,
  },
  folia: {
    title: 'Folia',
    hint: m`Für sehr viele Spieler, wenige Plugins`,
    content: 'plugin',
    folder: 'plugins',
    loaders: ['folia'],
    hasLoader: false,
    proxy: false,
  },
  vanilla: {
    title: 'Vanilla',
    hint: m`Das Original von Mojang`,
    content: null,
    folder: null,
    loaders: [],
    hasLoader: false,
    proxy: false,
  },
  fabric: {
    title: 'Fabric',
    hint: m`Leicht, mit Mods`,
    content: 'mod',
    folder: 'mods',
    loaders: ['fabric'],
    hasLoader: true,
    proxy: false,
  },
  quilt: {
    title: 'Quilt',
    hint: m`Nimmt auch Mods für Fabric`,
    content: 'mod',
    folder: 'mods',
    loaders: ['quilt', 'fabric'],
    hasLoader: true,
    proxy: false,
  },
  neoforge: {
    title: 'NeoForge',
    hint: m`Große Mods ab 1.20.1`,
    content: 'mod',
    folder: 'mods',
    loaders: ['neoforge'],
    hasLoader: true,
    proxy: false,
  },
  forge: {
    title: 'Forge',
    hint: m`Große Mods, auch für alte Versionen`,
    content: 'mod',
    folder: 'mods',
    loaders: ['forge'],
    hasLoader: true,
    proxy: false,
  },
  velocity: {
    title: 'Velocity',
    hint: m`Verbindet mehrere Server`,
    content: 'plugin',
    folder: 'plugins',
    loaders: ['velocity'],
    hasLoader: false,
    proxy: true,
  },
  custom: {
    title: m`Eigene Datei`,
    hint: m`Deine eigene .jar`,
    content: 'plugin',
    folder: 'plugins',
    loaders: ['paper', 'spigot', 'bukkit'],
    hasLoader: false,
    proxy: false,
  },
}

export const JAVA_VERSIONS = [8, 11, 17, 21, 25] as const

export type JvmProfile = 'steady' | 'short' | 'plain'

export const PROFILE_INFO: Record<JvmProfile, { title: string; hint: string }> = {
  steady: { title: m`Ausgewogen`, hint: m`G1 mit den Einstellungen, die Paper empfiehlt. Passt fast immer.` },
  short: { title: m`Kurze Pausen`, hint: m`ZGC hält Pausen unter einer Millisekunde, braucht aber mehr CPU und RAM. Ab Java 21.` },
  plain: { title: m`Nur RAM`, hint: m`Keine weiteren Schalter, zum Beispiel wenn ein Modpack eigene mitbringt.` },
}

export function versionParts(version: string): number[] {
  const match = /^(\d+(?:\.\d+)*)/.exec(version)
  return match ? match[1]!.split('.').map(Number) : []
}

export function compareVersions(a: string, b: string): number {
  const left = versionParts(a)
  const right = versionParts(b)
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const gap = (left[index] ?? 0) - (right[index] ?? 0)
    if (gap !== 0) return gap
  }
  return 0
}

export const atLeast = (version: string, minimum: string) => versionParts(version).length > 0 && compareVersions(version, minimum) >= 0
