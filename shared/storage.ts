import { m, type Text } from './speech.ts'

export type Heap = 'worlds' | 'content' | 'data' | 'program' | 'logs' | 'reports' | 'other'
export type Waste = 'logs' | 'reports' | 'drawings'

export const HEAP_TITLE: Record<Heap, Text> = {
  worlds: m`Welten`,
  content: m`Mods und Plugins`,
  data: m`Einstellungen und Daten dazu`,
  program: m`Programm und Bibliotheken`,
  logs: m`Protokolle`,
  reports: m`Absturzberichte`,
  other: m`Anderes`,
}

export interface Weight {
  bytes: number
  files: number
}
export interface Storage {
  at: number
  heaps: (Weight & { heap: Heap; parts: { name: string; bytes: number }[] })[]
  backups: number
  drawings: number
  waste: Record<Waste, Weight>
}
