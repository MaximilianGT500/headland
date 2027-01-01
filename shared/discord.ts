import type { Language, Text } from './speech.ts'
import { m } from './speech.ts'
import type { NotifyEvent } from './types.ts'

export type DiscordState = 'off' | 'connecting' | 'up' | 'refused'

export interface DiscordChannel {
  id: string
  name: string
  group: string
  lacks: Text[]
}
export interface DiscordRole {
  id: string
  name: string
  color: string | null
}
export interface DiscordGuild {
  id: string
  name: string
  icon: string | null
  channels: DiscordChannel[]
  roles: DiscordRole[]
}
export interface DiscordWish {
  guild: string
  channel: string
  chat: boolean
  events: NotifyEvent[]
  board: string
  crew: string[]
  chiefs: string[]
  players: string[]
}
export interface DiscordLink extends DiscordWish {
  server: string
  problem: Text | null
}
export interface DiscordInfo {
  state: DiscordState
  problem: Text | null
  app: { id: string; name: string; icon: string | null } | null
  invite: string
  guilds: DiscordGuild[]
  links: DiscordLink[]
}

export const DISCORD_EVENTS: NotifyEvent[] = [
  'join',
  'leave',
  'death',
  'feat',
  'start',
  'stop',
  'crash',
  'newcomer',
  'date',
  'request',
  'knock',
  'gate',
  'lag',
  'backup',
  'task',
  'update',
  'weekly',
]
export const DISCORD_USUAL: NotifyEvent[] = ['join', 'leave', 'death', 'feat', 'crash', 'date', 'request', 'knock']

export type OrderId = 'status' | 'join' | 'key' | 'start' | 'stop' | 'restart' | 'whitelist' | 'command' | 'dates'

interface OrderInfo {
  text: Text
  names: Partial<Record<Language, string>>
  needs: 'crew' | 'chiefs' | 'players' | null
}

export const ORDERS: Record<OrderId, OrderInfo> = {
  status: {
    text: m`Zeigt, ob der Server läuft und wer spielt`,
    names: { fr: 'statut', es: 'estado', it: 'stato' },
    needs: null,
  },
  dates: {
    text: m`Zeigt die nächsten Termine`,
    names: { de: 'termine', fr: 'dates', es: 'citas', it: 'appuntamenti', nl: 'agenda', pl: 'terminy', pt: 'encontros' },
    needs: null,
  },
  join: {
    text: m`Setzt dich selbst auf die Whitelist`,
    names: { de: 'mitspielen', fr: 'rejoindre', es: 'unirse', it: 'unisciti', nl: 'meedoen', pl: 'dołącz', pt: 'entrar' },
    needs: 'players',
  },
  key: {
    text: m`Löst einen Schlüssel ein und setzt dich auf die Whitelist`,
    names: { de: 'schlüssel', fr: 'clé', es: 'llave', it: 'chiave', nl: 'sleutel', pl: 'klucz', pt: 'chave' },
    needs: null,
  },
  start: {
    text: m`Startet den Server`,
    names: { fr: 'démarrer', es: 'iniciar', it: 'avvia', pl: 'uruchom', pt: 'iniciar' },
    needs: 'crew',
  },
  stop: {
    text: m`Stoppt den Server`,
    names: { de: 'stopp', fr: 'arrêter', es: 'parar', it: 'ferma', pl: 'zatrzymaj', pt: 'parar' },
    needs: 'crew',
  },
  restart: {
    text: m`Startet den Server neu`,
    names: { de: 'neustart', fr: 'redémarrer', es: 'reiniciar', it: 'riavvia', nl: 'herstart', pt: 'reiniciar' },
    needs: 'crew',
  },
  whitelist: { text: m`Setzt jemanden auf die Whitelist`, names: {}, needs: 'crew' },
  command: {
    text: m`Führt einen Befehl in der Konsole aus`,
    names: { de: 'befehl', fr: 'commande', es: 'comando', it: 'comando', nl: 'opdracht', pl: 'polecenie', pt: 'comando' },
    needs: 'chiefs',
  },
}
export const ORDER_IDS = Object.keys(ORDERS) as OrderId[]

export const LOCALES: Record<Language, string> = {
  de: 'de',
  en: 'en-US',
  fr: 'fr',
  es: 'es-ES',
  it: 'it',
  nl: 'nl',
  pl: 'pl',
  pt: 'pt-BR',
}

const LINK = /(https?:\/\/[^\s[\]]+)/

export const forDiscord = (text: string) =>
  text
    .replace(/§./g, '')
    .split(LINK)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(/([\\*_~`|])/g, '\\$1').replace(/\](?=\()/g, '\\]')))
    .join('')
    .replace(/^(\s*)(-?#{1,3}\s|>|[-+]\s)/, '$1\\$2')
    .replace(/^(\s*\d+)(\.\s)/, '$1\\$2')

export interface Said {
  content: string
  mentions: { id: string; name: string }[]
  attachments: { filename: string; type: string }[]
  stickers: string[]
}
interface Names {
  role: (id: string) => string | null
  channel: (id: string) => string | null
  picture: string
  file: string
  when: (at: number) => string
}

export function forGame({ content, mentions, attachments, stickers }: Said, names: Names, most = 256): string {
  const text = content
    .replace(/<@!?(\d+)>/g, (all, id: string) => `@${mentions.find((user) => user.id === id)?.name ?? all}`)
    .replace(/<@&(\d+)>/g, (_all, id: string) => `@${names.role(id) ?? '?'}`)
    .replace(/<#(\d+)>/g, (_all, id: string) => `#${names.channel(id) ?? '?'}`)
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .replace(/<t:(-?\d{1,12})(?::[a-zA-Z])?>/g, (_all, at: string) => names.when(Number(at) * 1000))
    .replace(/<(https?:\/\/[^>\s]+)>/g, '$1')
    .replace(/\|\|/g, '')
    .replace(/```(?:\w+\n)?|(?<!\\)(?:\*\*|__|~~|`)/g, '')
    .replace(/\\([\\*_~`|>#])/g, '$1')
  const extras = [
    ...attachments.map(({ filename, type }) => `[${type.startsWith('image/') ? names.picture : `${names.file}: ${filename}`}]`),
    ...stickers.map((name) => `[${name}]`),
  ]
  const line = [text, ...extras]
    .join(' ')
    .replace(/[§\u0000-\u001f\u007f\s]+/g, ' ')
    .trim()
  return line.length > most ? `${line.slice(0, most - 1)}…` : line
}

export const nameForDiscord = (name: string) =>
  name
    .replace(/disc(o)rd/gi, (all) => all.replace(/o/i, '0'))
    .replace(/cl(y)de/gi, (all) => all.replace(/y/i, 'i'))
    .slice(0, 80)
