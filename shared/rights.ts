import { m, type Text } from './speech.ts'
import type { Level } from './types.ts'

export type Area = 'power' | 'console' | 'players' | 'content' | 'worlds' | 'files' | 'databases' | 'backups' | 'tasks' | 'settings'

export const AREAS: Record<Area, { title: Text; hint: Text }> = {
  power: { title: m`Starten und stoppen`, hint: m`Auch neu starten und aufwecken` },
  console: { title: m`Konsole`, hint: m`Mitlesen, durchsuchen und Befehle eingeben` },
  players: { title: m`Spieler`, hint: m`Chat, Ansagen, Whitelist, Sperren und Inventar` },
  content: { title: m`Mods und Plugins`, hint: m`Auch Modpack und Version der Software` },
  worlds: { title: m`Welten`, hint: m`Anlegen, importieren, löschen, Datenpakete` },
  files: { title: m`Dateien`, hint: m`Alles im Ordner des Servers lesen und ändern` },
  databases: { title: m`Datenbanken`, hint: m`Anlegen, löschen und Passwörter sehen` },
  backups: { title: m`Backups`, hint: m`Anlegen, herunterladen und zurückholen` },
  tasks: { title: m`Aufgaben`, hint: m`Zeitpläne und Abläufe` },
  settings: { title: m`Einstellungen`, hint: m`Arbeitsspeicher, Ports, Spielregeln und Leistung` },
}
export const AREA_IDS = Object.keys(AREAS) as Area[]

export const LEVEL_AREAS: Record<Level, Area[]> = { view: [], moderate: ['power', 'players'], manage: AREA_IDS }

export interface Access {
  level: Level
  areas: Area[]
  owner: boolean
}

export const WHOLE: Access = { level: 'manage', areas: [], owner: false }

export const may = ({ level, areas }: Pick<Access, 'level' | 'areas'>, ...wanted: Area[]) =>
  wanted.length === 0 || wanted.some((area) => LEVEL_AREAS[level].includes(area) || areas.includes(area))

export type Right = 'create' | 'nodes' | 'people' | 'look' | 'settings' | 'audit'

export const RIGHTS: Record<Right, { title: Text; hint: Text }> = {
  create: { title: m`Server anlegen`, hint: m`Ohne Grenze, auf jedem Rechner. Darf Server auch kopieren und löschen` },
  nodes: { title: m`Nodes`, hint: m`Rechner hinzufügen, ändern und in Wartung nehmen, Server sperren und umziehen` },
  people: { title: m`Personen`, hint: m`Einladen, ändern und sperren, aber nie mit mehr Rechten als den eigenen` },
  look: { title: m`Aussehen`, hint: m`Marke, Anmeldung, Themes, Statusseite und Hinweise` },
  settings: { title: m`Einstellungen`, hint: m`Adresse, Schlüssel, Benachrichtigungen und Fernsicherung` },
  audit: { title: m`Protokoll`, hint: m`Sieht, wer wann was geändert hat` },
}
export const RIGHT_IDS = Object.keys(RIGHTS) as Right[]

export interface Quota {
  servers: number
  memory: number
}

export interface Role {
  id: string
  name: string
  rights: Right[]
  every: Level | null
  people: number
}
