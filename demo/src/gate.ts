import {
  CODE,
  type Entrance,
  freshCode,
  type GateAct,
  type GateGuest,
  type GateKey,
  type GateRules,
  type GateState,
  type HowIn,
  type KeyResult,
  type KeyView,
  type KeyWish,
  tidyCode,
  troubleOf,
} from '@shared/gate.ts'
import type { Bell, BellWish, NewsItem } from '@shared/news.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import { m, type Text } from '@shared/speech.ts'
import type { StockFind, StockState } from '@shared/stock.ts'
import { bedrockPortOf, doorOf, type NotifyEvent, type PicturesState, type PlayerProfile, type PlayersState } from '@shared/types.ts'
import { say } from '../../web/src/lib/i18n.ts'
import { me, needRunning, newId, NOTE, Refused, type Work } from './base.ts'
import { detailOf, recording, replyOf, serverOf, servers } from './data.ts'
import { changed, isUp, print, sendAway, tell, work } from './wire.ts'

const HOUR = 3_600_000
const VISIT = 45_000
const VISITOR = 'Emily_B'
const NAME = /^[.*]?\w{3,16}$/
const TROUBLE = {
  off: m`Dieser Schlüssel ist ausgeschaltet`,
  late: m`Dieser Schlüssel ist abgelaufen`,
  empty: m`Dieser Schlüssel ist schon aufgebraucht`,
}

interface Admission {
  how: HowIn
  by: string
  until?: number | null
  note?: string
  free?: boolean
}

let line = 1_000_000

const bell = () => replyOf<Bell>('account/bell')
export function hear(event: NotifyEvent, server: string, title: Text, text: Text, player: string | null, ref: string | null = null) {
  const item: NewsItem = {
    id: ++line,
    at: Date.now(),
    event,
    server: { id: server, name: serverOf(server).name },
    title: say(title),
    text: say(text),
    player,
    face: null,
    ref,
    done: null,
  }
  bell().items.unshift(item)
  if (!bell().events.includes(event)) return
  bell().unread++
  tell('news', [item])
}
export function settle(event: NotifyEvent, server: string, ref: string, yes: boolean) {
  for (const item of bell().items)
    if (item.event === event && item.server?.id === server && item.ref === ref && item.done === null) item.done = yes ? 'yes' : 'no'
  changed('account/bell')
}
export function showBell(older: boolean): Bell {
  const { events, items, servers: chosen, ...rest } = bell()
  const shown = items.filter(
    ({ event, server }) => events.includes(event) && (!server || chosen.length === 0 || chosen.includes(server.id)),
  )
  return { ...rest, events, servers: chosen, items: older ? [] : shown, more: false }
}

const stateOf = (id: string) => recording.replies[`servers/${id}/gate`] as GateState | undefined
function gateOf(id: string): GateState {
  const gate = stateOf(id)
  if (!gate) throw new Refused(409, m`Ein Proxy hat keine Whitelist`)
  return gate
}
const same = (name: string) => (entry: { name: string }) => entry.name.toLowerCase() === name.toLowerCase()
const playersOf = (id: string) => replyOf<PlayersState>(`servers/${id}/players`)
const touch = (id: string) => changed(`servers/${id}/gate`, `servers/${id}/players`)
const report = (id: string, text: string) => isUp(id) && print(id, text)
const write = (id: string, what: GateAct, name: string, how: HowIn | null, by: string) =>
  void gateOf(id).log.unshift({ id: ++line, at: Date.now(), what, name, how, by })

export function showGate(id: string): GateState {
  const gate = gateOf(id)
  const { online } = serverOf(id)
  return {
    ...gate,
    guests: gate.guests.map((guest) => {
      const here = online.includes(guest.name)
      return { ...guest, online: here, ...(here ? { lastAt: Date.now(), idle: 0 } : {}) }
    }),
  }
}

export function admit(id: string, name: string, { how, by, until = null, note = '', free = true }: Admission): Entrance {
  const gate = gateOf(id)
  const { places, queue } = gate.rules
  const known = gate.guests.find(same(name))
  if (known) {
    if (known.until === null || (until !== null && until <= known.until)) return 'known'
    known.until = until
    write(id, 'in', known.name, how, by)
    touch(id)
    return 'longer'
  }
  if (!free && places > 0 && gate.guests.length >= places) {
    if (!queue) throw new Refused(409, m`Auf ${serverOf(id).name} ist gerade kein Platz mehr frei`)
    if (!gate.waiting.some(same(name))) {
      gate.waiting.push({ id: newId(), name, how, by, at: Date.now() })
      write(id, 'wait', name, how, by)
      hear('gate', id, m`${name} wartet auf einen Platz`, m`Auf der Whitelist sind alle ${places} Plätze vergeben.`, name)
    }
    touch(id)
    return 'waiting'
  }
  const player = playersOf(id).players.find(same(name))
  const now = Date.now()
  const guest: GateGuest = {
    uuid: player?.uuid ?? `demo-${newId()}`,
    name: player?.name ?? name,
    how,
    by,
    at: now,
    until,
    kept: false,
    away: null,
    note,
    online: false,
    op: player?.op ?? false,
    lastAt: player?.lastAt ?? null,
    seconds: player?.seconds ?? 0,
    idle: 0,
    friends: 0,
    daily: null,
    today: 0,
  }
  gate.guests.push(guest)
  gate.knocks = gate.knocks.filter((entry) => !same(name)(entry))
  gate.waiting = gate.waiting.filter((entry) => !same(name)(entry))
  if (player) player.whitelisted = true
  report(id, `Added ${guest.name} to the whitelist`)
  write(id, 'in', guest.name, how, by)
  settle('knock', id, guest.name, true)
  touch(id)
  return 'in'
}

function fill(id: string) {
  const { guests, rules, waiting } = gateOf(id)
  const [next] = waiting
  if (!next || !rules.queue || (rules.places > 0 && guests.length >= rules.places)) return
  admit(id, next.name, { how: 'queue', by: next.by })
  hear('gate', id, m`${next.name} rückt von der Warteliste nach`, '', next.name)
  fill(id)
}

export function expel(id: string, chosen: (guest: GateGuest) => boolean) {
  const gate = gateOf(id)
  const gone = gate.guests.filter(chosen)
  gate.guests = gate.guests.filter((guest) => !gone.includes(guest))
  for (const { name } of gone) {
    const player = playersOf(id).players.find(same(name))
    if (player) player.whitelisted = false
    report(id, `Removed ${name} from the whitelist`)
    write(id, 'out', name, null, me())
    sendAway(id, name)
  }
  fill(id)
  touch(id)
  return { gone: gone.map(({ name }) => name) }
}

export function turn(id: string, on: boolean) {
  const gate = gateOf(id)
  Object.assign(gate, { on, door: null })
  playersOf(id).whitelist = on
  report(id, on ? 'Whitelist is now turned on' : 'Whitelist is now turned off')
  write(id, on ? 'shut' : 'open', '', null, me())
  touch(id)
}

let everyKey: GateKey[] | null = null
const keys = () => {
  everyKey ??= [
    ...new Map(
      servers()
        .flatMap(({ id }) => (recording.replies[`servers/${id}/keys`] as GateKey[] | undefined) ?? [])
        .map((key) => [key.id, key]),
    ).values(),
  ]
  return everyKey
}
export const keysOf = (id: string) => keys().filter((key) => key.servers.includes(id))
const keysChanged = (key: Pick<GateKey, 'servers'>) => changed(...key.servers.map((id) => `servers/${id}/keys`))
const keyOf = (id: string) => {
  const key = keys().find((entry) => entry.id === id)
  if (!key) throw new Refused(404, m`Diesen Schlüssel gibt es nicht`)
  return key
}
function checkCode(code: string, but = '') {
  if (code && !CODE.test(code)) throw new Refused(400, m`Nimm 6 bis 32 Buchstaben, Ziffern und Bindestriche`)
  if (code && keys().some((key) => key.code === code && key.id !== but)) throw new Refused(409, m`Dieser Code ist schon vergeben`)
}
function addKeys({ count, ...wish }: KeyWish & { count: number }) {
  if (!wish.title) throw new Refused(400, m`Trag einen Namen ein`)
  checkCode(wish.code)
  const made = Array.from({ length: count }, (): GateKey => ({
    ...wish,
    code: wish.code || freshCode((below) => Math.floor(Math.random() * below)),
    id: newId(),
    off: false,
    by: me(),
    at: Date.now(),
    used: [],
  }))
  keys().unshift(...made)
  keysChanged(wish)
  return made
}

function openKey(code: string): GateKey {
  const key = keys().find((entry) => entry.code === tidyCode(code))
  if (!key) throw new Refused(404, m`Diesen Schlüssel gibt es nicht`)
  const trouble = troubleOf(key, Date.now())
  if (trouble) throw new Refused(409, TROUBLE[trouble])
  return key
}
const doorsOf = ({ servers: wanted }: GateKey) => servers().filter(({ id }) => wanted.includes(id))
export function showKey(code: string): KeyView {
  const key = openKey(code)
  const doors = doorsOf(key)
  return {
    title: key.title,
    by: key.by,
    name: key.name,
    stay: key.stay,
    until: key.until,
    left: key.uses > 0 ? key.uses - key.used.length : null,
    text: [...new Set(doors.map(({ id }) => stateOf(id)?.rules.text).filter(Boolean))].join('\n\n'),
    doors: doors.map((server) => ({
      id: server.id,
      name: server.name,
      software: `${say(SOFTWARE_INFO[server.software].title)} ${server.version}`,
      address: doorOf(server),
      state: server.state,
      online: server.online.length,
      slots: server.slots,
      listed: server.listed,
      page: server.page,
      bedrock: bedrockPortOf(detailOf(server.id).settings),
    })),
  }
}
function redeem(code: string, { name, agreed }: { name: string; agreed: boolean }): KeyResult {
  const key = openKey(code)
  if (!NAME.test(name)) throw new Refused(400, m`So heißt kein Spieler.`)
  if (key.name && key.name.toLowerCase() !== name.toLowerCase()) throw new Refused(409, m`Dieser Schlüssel ist für jemand anderen gedacht`)
  if (!agreed && showKey(code).text) throw new Refused(400, m`Stimm zuerst den Regeln zu`)
  const until = key.stay > 0 ? Date.now() + key.stay * HOUR : null
  const doors = doorsOf(key).map((server): KeyResult['doors'][number] => ({
    id: server.id,
    name: server.name,
    address: doorOf(server),
    page: server.page,
    entrance: admit(server.id, name, { how: 'key', by: key.title, until, free: false }),
    problem: null,
    until,
  }))
  if (doors.some(({ entrance }) => entrance !== 'known') && !key.used.some(same(name)))
    key.used.unshift({ name, uuid: '', at: Date.now(), way: 'web' })
  keysChanged(key)
  return { name, doors }
}

function count(id: string) {
  const state = replyOf<StockState>(`servers/${id}/stock`)
  return work(id, m`Gegenstände zählen`, [m`Der Server speichert die Welt`, m`Kisten werden gezählt`], () => {
    state.at = Date.now()
    changed(`servers/${id}/stock`)
  })
}

function takeAway(server: string, uuid: string, { slot, chest, id }: { slot: number; chest: boolean; id: string }) {
  needRunning(server)
  const profile = replyOf<PlayerProfile>(`servers/${server}/players/${uuid}`)
  if (!serverOf(server).online.includes(profile.name)) throw new Refused(409, m`Wegnehmen geht nur, solange die Person spielt`)
  const place = chest ? 'chest' : 'inventory'
  const item = profile[place].find((entry) => entry.slot === slot)
  profile[place] = profile[place].filter((entry) => entry !== item)
  print(server, `Replaced a slot on ${profile.name} with [Air]`)
  const state = recording.replies[`servers/${server}/stock`] as StockState | undefined
  const known = state?.lines.find((entry) => entry.id === id)
  const find = recording.replies[`servers/${server}/stock/places?item=${encodeURIComponent(id)}`] as StockFind | undefined
  if (!item || !state || !known) return
  state.items -= item.count
  known.count -= item.count
  if (!find) return
  find.count -= item.count
  const held = find.places.find((entry) => entry.kind === (chest ? 'ender' : 'player') && entry.id === uuid)
  if (!held) return
  held.count -= item.count
  held.items = held.items.filter((entry) => entry.slot !== slot)
  if (held.count > 0) return
  find.places = find.places.filter((entry) => entry !== held)
  find.holders--
  known.holders--
}

export function watchGate() {
  setTimeout(() => {
    const server = servers().find(({ id, state }) => state === 'running' && stateOf(id)?.on && stateOf(id)!.knocks.length > 0)
    if (!server || gateOf(server.id).guests.some(same(VISITOR))) return
    const now = Date.now()
    gateOf(server.id).knocks.unshift({ name: VISITOR, uuid: null, count: 1, firstAt: now, lastAt: now, quiet: false, before: null })
    print(server.id, `Disconnecting ${VISITOR} (/203.0.113.44:51044): You are not whitelisted on this server!`)
    touch(server.id)
    hear('knock', server.id, m`${VISITOR} wollte auf ${server.name}`, m`Steht aber nicht auf der Whitelist.`, VISITOR, VISITOR)
  }, VISIT)
}

let drawn: PicturesState | null = null

export const GATE: Record<string, Work> = {
  'PUT servers/*/whitelist': ({ on }: { on: boolean }, id) => turn(id!, on),
  'PUT servers/*/gate/rules': (rules: GateRules, id) => {
    gateOf(id!).rules = rules
    fill(id!)
    touch(id!)
  },
  'POST servers/*/gate/guests': (wish: { names: string[]; until?: number | null; note?: string; how?: 'panel' | 'knock' }, id) => {
    const { how = 'panel', names, note = '', until = null } = wish
    for (const name of names) if (!NAME.test(name)) throw new Refused(400, m`So heißt kein Spieler: ${name}`)
    for (const name of names) admit(id!, name, { how, by: me(), until, note })
    return { done: names, failed: [] }
  },
  'PUT servers/*/gate/guests/*': (patch: Partial<GateGuest>, id, uuid) => {
    Object.assign(gateOf(id!).guests.find((guest) => guest.uuid === uuid) ?? {}, patch)
    touch(id!)
  },
  'POST servers/*/gate/expel': ({ uuids }: { uuids: string[] }, id) => expel(id!, ({ uuid }) => uuids.includes(uuid)),
  'PUT servers/*/gate/knocks': ({ name, quiet }: { name: string; quiet: boolean }, id) => {
    const gate = gateOf(id!)
    if (quiet) for (const knock of gate.knocks.filter(same(name))) knock.quiet = true
    else gate.knocks = gate.knocks.filter((entry) => !same(name)(entry))
    settle('knock', id!, name, false)
    touch(id!)
  },
  'POST servers/*/gate/queue/*': ({ yes }: { yes: boolean }, id, entry) => {
    const gate = gateOf(id!)
    const found = gate.waiting.find((waiting) => waiting.id === entry)
    if (found && yes) admit(id!, found.name, { how: 'queue', by: me() })
    gate.waiting = gate.waiting.filter((waiting) => waiting !== found)
    touch(id!)
  },
  'POST servers/*/gate/open': ({ hours, stay }: { hours: number; stay: boolean }, id) => {
    turn(id!, false)
    gateOf(id!).door = { until: Date.now() + hours * HOUR, stay, by: me() }
  },
  'POST servers/*/keys': (wish: KeyWish & { count: number }) => addKeys(wish),
  'PUT servers/*/keys/*': (wish: KeyWish, _id, key) => {
    checkCode(wish.code, key)
    const found = keyOf(key!)
    keysChanged(found)
    Object.assign(found, wish, { code: wish.code || found.code })
    keysChanged(found)
  },
  'PUT servers/*/keys/*/on': ({ on }: { on: boolean }, _id, key) => {
    keyOf(key!).off = !on
    keysChanged(keyOf(key!))
  },
  'DELETE servers/*/keys/*': (_: unknown, _id, key) => {
    const found = keyOf(key!)
    everyKey = keys().filter((entry) => entry !== found)
    keysChanged(found)
  },
  'POST doors/*': (wish: { name: string; agreed: boolean }, code) => redeem(code!, wish),
  'PUT account/bell': (wish: BellWish) => {
    Object.assign(bell(), wish)
    changed('account/bell')
  },
  'POST account/bell/seen': () => {
    bell().unread = 0
    changed('account/bell')
  },
  'POST servers/*/stock': (_: unknown, id) => count(id!),
  'POST servers/*/players/*/refresh': (_: unknown, id) => needRunning(id!),
  'POST servers/*/players/*/take': (input: { slot: number; chest: boolean; id: string }, id, uuid) => takeAway(id!, uuid!, input),
  'PUT pictures': ({ on }: { on: boolean }) => {
    drawn ??= { ...replyOf<PicturesState>('pictures') }
    if (!drawn.stamp) throw new Refused(400, NOTE)
    recording.replies.pictures = on ? drawn : { ...drawn, on: false, stamp: null, version: null }
  },
}
