import type { NotifyEvent } from './types.ts'

export interface QuietTime {
  from: number
  to: number
}

export interface NewsItem {
  id: number
  at: number
  event: NotifyEvent
  server: { id: string; name: string } | null
  title: string
  text: string
  player: string | null
  face: string | null
  ref: string | null
  done: 'yes' | 'no' | null
}

export interface Watched {
  uuid: string
  name: string
}
export interface BellWish {
  events: NotifyEvent[]
  servers: string[]
  toasts: boolean
  people: Watched[]
}
export interface Bell extends BellWish {
  unread: number
  items: NewsItem[]
  more: boolean
}

export const BELL_USUAL: NotifyEvent[] = [
  'crash',
  'lag',
  'newcomer',
  'request',
  'knock',
  'gate',
  'date',
  'backup',
  'task',
  'update',
  'resources',
  'node',
  'login',
  'weekly',
]
export const URGENT: NotifyEvent[] = ['crash', 'resources', 'node']

export function isQuiet(quiet: QuietTime | null, hour: number): boolean {
  if (!quiet || quiet.from === quiet.to) return false
  return quiet.from < quiet.to ? hour >= quiet.from && hour < quiet.to : hour >= quiet.from || hour < quiet.to
}

const PLACES: Partial<Record<NotifyEvent, string>> = {
  request: '/whitelist',
  knock: '/whitelist',
  gate: '/whitelist',
  lag: '/leistung',
  backup: '/backups',
  task: '/aufgaben',
  update: '/inhalte',
  date: '/treffpunkt',
  weekly: '/rueckblick',
  join: '/spieler',
  leave: '/spieler',
  newcomer: '/spieler',
  chat: '/chat',
}
export const placeOfNews = (event: NotifyEvent, server: string | null) =>
  server
    ? `/server/${server}${PLACES[event] ?? ''}`
    : event === 'login'
      ? '/konto'
      : event === 'node'
        ? '/verwaltung/nodes'
        : event === 'update' || event === 'resources'
          ? '/verwaltung'
          : '/'
