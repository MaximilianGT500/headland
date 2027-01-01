import type { ContestWish, Game, Rank } from './contests.ts'
import type { ServerState } from './types.ts'

const DAY = 24 * 3_600_000

export interface PublicPage {
  on: boolean
  slug: string
  text: string
  map: boolean
  places: boolean
  requests: boolean
  question: string
  pack: boolean
  packFolders: string[]
}
export const NO_PAGE: PublicPage = {
  on: false,
  slug: '',
  text: '',
  map: false,
  places: false,
  requests: false,
  question: '',
  pack: false,
  packFolders: [],
}
export const PACK_FOLDERS = ['config', 'defaultconfigs', 'kubejs', 'resourcepacks', 'shaderpacks']

export interface PackOffer {
  title: string
  number: string | null
  version: string
  loader: string
  mods: number | null
  size: number | null
  url: string | null
  extras: { name: string; page: string | null }[]
}

export interface DateWish {
  title: string
  text: string
  at: number
  minutes: number
  weekly: boolean
  remind: boolean
  wake: boolean
  game: Game | null
}

export interface MeetingDate extends DateWish {
  id: string
  next: number
}

export interface JoinRequest {
  id: string
  name: string
  text: string
  at: number
  state: 'open' | 'yes' | 'no'
  by: string
}

export interface Meeting {
  dates: MeetingDate[]
  requests: JoinRequest[]
}

export interface PublicView {
  name: string
  slug: string
  motd: string
  software: string
  bedrock: number | null
  voice: boolean
  state: ServerState
  online: number
  slots: number
  players: { name: string; uuid: string }[] | null
  address: string
  text: string
  map: boolean
  requests: boolean
  question: string
  whitelist: boolean
  pack: PackOffer | null
  contest: (Pick<ContestWish, 'title'> & { kind: Game['kind']; what: string; endsAt: number; ranks: Rank[] | null }) | null
  dates: (Pick<MeetingDate, 'id' | 'title' | 'text' | 'next' | 'minutes' | 'weekly'> & { game: boolean })[]
}

export function nextOf({ at, minutes, weekly }: Pick<DateWish, 'at' | 'minutes' | 'weekly'>, now: number): number {
  if (!weekly || at + minutes * 60_000 > now) return at
  const after = (weeks: number) => {
    const day = new Date(at)
    return day.setDate(day.getDate() + weeks * 7)
  }
  let weeks = Math.max(0, Math.floor((now - at) / (7 * DAY)) - 1)
  while (after(weeks) + minutes * 60_000 <= now) weeks++
  return after(weeks)
}

export const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replaceAll('ä', 'ae')
    .replaceAll('ö', 'oe')
    .replaceAll('ü', 'ue')
    .replaceAll('ß', 'ss')
    .normalize('NFD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d+/g, '')
const plain = (text: string) =>
  text
    .replace(/([\\;,])/g, '\\$1')
    .replace(/\r\n?|\n/g, '\\n')
    .replace(/[^\P{Cc}\t]/gu, '')
const WIDEST = 75
const encoder = new TextEncoder()
const fold = (line: string) => {
  let [folded, size] = ['', 0]
  for (const sign of line) {
    const bytes = encoder.encode(sign).length
    if (size + bytes > WIDEST) {
      folded += '\r\n '
      size = 1
    }
    folded += sign
    size += bytes
  }
  return folded
}

const MINUTE = 60_000
const BEFORE = 370 * DAY
const AFTER = 3 * 366 * DAY

export function shiftOf(zone: string, at: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, Number(value)]),
  ) as Record<string, number>
  const { year, month, day, hour, minute } = parts
  return Math.round(Date.UTC(year!, month! - 1, day, hour, minute) / MINUTE) - Math.floor(at / MINUTE)
}

function changesOf(zone: string, now: number): { at: number; from: number; to: number }[] {
  const changes: { at: number; from: number; to: number }[] = []
  for (let day = now - BEFORE; day < now + AFTER; day += DAY) {
    const [from, to] = [shiftOf(zone, day), shiftOf(zone, day + DAY)]
    if (from === to) continue
    let [low, high] = [day, day + DAY]
    while (high - low > MINUTE) {
      const middle = (low + high) / 2
      if (shiftOf(zone, middle) === from) low = middle
      else high = middle
    }
    changes.push({ at: Math.round(high / MINUTE) * MINUTE, from, to })
  }
  return changes
}

const shifted = (minutes: number) => {
  const whole = Math.abs(minutes)
  const two = (value: number) => String(value).padStart(2, '0')
  return `${minutes < 0 ? '-' : '+'}${two(Math.floor(whole / 60))}${two(whole % 60)}`
}
const wall = (at: number, shift: number) => stamp(at + shift * MINUTE).replace('Z', '')

function zoneOf(zone: string, now: number): string[] {
  const changes = changesOf(zone, now)
  const first = shiftOf(zone, now - BEFORE)
  const known = changes.length > 0 ? changes : [{ at: now - BEFORE, from: first, to: first }]
  return [
    'BEGIN:VTIMEZONE',
    `TZID:${zone}`,
    ...known.flatMap(({ at, from, to }) => {
      const kind = to > from ? 'DAYLIGHT' : 'STANDARD'
      return [`BEGIN:${kind}`, `DTSTART:${wall(at, from)}`, `TZOFFSETFROM:${shifted(from)}`, `TZOFFSETTO:${shifted(to)}`, `END:${kind}`]
    }),
    'END:VTIMEZONE',
  ]
}

export function calendarOf(
  name: string,
  address: string,
  dates: Pick<MeetingDate, 'id' | 'title' | 'text' | 'next' | 'minutes' | 'weekly'>[],
  now: number,
  zone: string,
): string {
  const weekly = dates.some((date) => date.weekly)
  const moment = (label: string, at: number, again: boolean) =>
    again ? `${label};TZID=${zone}:${wall(at, shiftOf(zone, at))}` : `${label}:${stamp(at)}`
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Headland//Termine//DE',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${plain(name)}`,
    ...(weekly ? zoneOf(zone, now) : []),
    ...dates.flatMap(({ id, title, text, next, minutes, weekly: again }) => [
      'BEGIN:VEVENT',
      `UID:${id}@headland`,
      `DTSTAMP:${stamp(now)}`,
      moment('DTSTART', next, again),
      moment('DTEND', next + minutes * MINUTE, again),
      `SUMMARY:${plain(title)}`,
      ...(text ? [`DESCRIPTION:${plain(text)}`] : []),
      ...(address ? [`LOCATION:${plain(address)}`] : []),
      ...(again ? ['RRULE:FREQ=WEEKLY'] : []),
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n')
}
