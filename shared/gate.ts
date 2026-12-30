import type { Listing, ServerState } from './types.ts'
import { m, type Text } from './speech.ts'

export type HowIn = 'panel' | 'key' | 'request' | 'friend' | 'knock' | 'discord' | 'game' | 'back' | 'queue' | 'door'
export const HOW_IN: Record<HowIn, Text> = {
  panel: m`Von Hand eingetragen`,
  key: m`Mit einem Schlüssel`,
  request: m`Über eine Anfrage`,
  friend: m`Von jemandem eingeladen`,
  knock: m`Hat angeklopft`,
  discord: m`Über Discord`,
  game: m`Stand schon auf der Liste`,
  back: m`Ist zurückgekommen`,
  queue: m`Von der Warteliste`,
  door: m`Kam bei offener Tür`,
}

export interface IdleRule {
  on: boolean
  hours: number
  fresh: number
  spare: number
  warn: number
  back: boolean
}
export interface FriendRule {
  on: boolean
  each: number
  after: number
  stay: number
}
export interface GateRules {
  idle: IdleRule
  friends: FriendRule
  places: number
  queue: boolean
  daily: number
  text: string
}
export const NO_GATE: GateRules = {
  idle: { on: false, hours: 336, fresh: 72, spare: 0, warn: 24, back: true },
  friends: { on: false, each: 3, after: 5, stay: 0 },
  places: 0,
  queue: true,
  daily: 0,
  text: '',
}

export interface GateGuest {
  uuid: string
  name: string
  how: HowIn
  by: string
  at: number
  until: number | null
  kept: boolean
  away: number | null
  note: string
  online: boolean
  op: boolean
  lastAt: number | null
  seconds: number
  idle: number
  friends: number
  daily: number | null
  today: number
}

export interface Knock {
  name: string
  uuid: string | null
  count: number
  firstAt: number
  lastAt: number
  quiet: boolean
  before: { what: GateAct; at: number } | null
}

export interface Waiting {
  id: string
  name: string
  how: HowIn
  by: string
  at: number
}

export type GateAct = 'in' | 'out' | 'idle' | 'over' | 'wait' | 'open' | 'shut'
export interface GateEntry {
  id: number
  at: number
  what: GateAct
  name: string
  how: HowIn | null
  by: string
}

export interface OpenDoor {
  until: number
  stay: boolean
  by: string
}

export interface GateState {
  on: boolean
  door: OpenDoor | null
  guests: GateGuest[]
  knocks: Knock[]
  waiting: Waiting[]
  log: GateEntry[]
  rules: GateRules
}

const HOUR = 3_600_000

export function idleOut(
  guest: Pick<GateGuest, 'kept' | 'op' | 'online' | 'seconds' | 'lastAt' | 'idle'>,
  rule: IdleRule,
  now: number,
): number | null {
  if (guest.kept || guest.op || guest.online) return null
  if (rule.spare > 0 && guest.seconds >= rule.spare * 3600) return null
  const hours = guest.lastAt === null && rule.fresh > 0 ? rule.fresh : rule.hours
  return now + hours * HOUR - guest.idle
}

export const outAt = (guest: GateGuest, { idle }: Pick<GateRules, 'idle'>, now: number): { at: number; why: 'idle' | 'until' } | null => {
  const due = idle.on ? idleOut(guest, idle, now) : null
  if (guest.until !== null && (due === null || guest.until <= due)) return { at: guest.until, why: 'until' }
  return due === null ? null : { at: due, why: 'idle' }
}

export interface KeyWish {
  title: string
  code: string
  servers: string[]
  uses: number
  until: number | null
  stay: number
  name: string
  kit: string
  commands: string
}
export interface KeyUse {
  name: string
  uuid: string
  at: number
  way: 'web' | 'discord'
}
export interface GateKey extends KeyWish {
  id: string
  off: boolean
  by: string
  at: number
  used: KeyUse[]
}

const SIGNS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE = /^[A-Z0-9](?:[A-Z0-9-]{4,30})[A-Z0-9]$/
export const tidyCode = (code: string) => code.trim().toUpperCase().replace(/\s+/g, '-')
export const freshCode = (random: (below: number) => number) =>
  Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => SIGNS[random(SIGNS.length)]).join('')).join('-')

export type KeyTrouble = 'off' | 'late' | 'empty'
export function troubleOf(key: Pick<GateKey, 'off' | 'until' | 'uses' | 'used'>, now: number): KeyTrouble | null {
  if (key.off) return 'off'
  if (key.until !== null && key.until <= now) return 'late'
  return key.uses > 0 && key.used.length >= key.uses ? 'empty' : null
}

export type Entrance = 'in' | 'longer' | 'known' | 'waiting'
export interface KeyDoor {
  id: string
  name: string
  software: string
  address: string
  state: ServerState
  online: number
  slots: number
  listed: Listing
  page: string | null
  bedrock: number | null
}
export interface KeyView {
  title: string
  by: string
  name: string
  stay: number
  until: number | null
  left: number | null
  text: string
  doors: KeyDoor[]
}
export interface KeyResult {
  name: string
  doors: {
    id: string
    name: string
    address: string
    page: string | null
    entrance: Entrance | null
    problem: Text | null
    until: number | null
  }[]
}
