import { type DayTime, type Gift, TIMES } from '@shared/gifts.ts'
import { type DateWish, type JoinRequest, type Meeting, type MeetingDate, nextOf, type PublicView } from '@shared/meeting.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import { m, type Text } from '@shared/speech.ts'
import type { Storage, Waste, Weight } from '@shared/storage.ts'
import type {
  Border,
  ContentState,
  Found,
  MapInfo,
  PlacesState,
  PlayersState,
  PushDevice,
  Remark,
  Verdict,
  VoiceState,
  Words,
} from '@shared/types.ts'
import { say } from '../../web/src/lib/i18n.ts'
import { me, needRunning, newId, NOTE, Refused, type Work } from './base.ts'
import { detailOf, recording, replyOf, serverOf, servers } from './data.ts'
import { contestFor } from './contests.ts'
import { admit, hear, settle } from './gate.ts'
import { changed, happen, print, work } from './wire.ts'

const MINUTE = 60_000
const SHOWN = 8
const NEAR = 800

const wordsOf = (id: string) =>
  Object.entries(recording.replies).find(([key]) => key.startsWith(`servers/${id}/words?`))?.[1] as Words | null | undefined
export const words = (id: string) => wordsOf(id) ?? null
const nameOf = (id: string, thing: string) =>
  wordsOf(id)?.item[thing] ?? wordsOf(id)?.block[thing] ?? thing.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())

const receivers = (id: string, to: string) => {
  needRunning(id)
  const { online } = serverOf(id)
  if (online.length === 0) throw new Refused(409, m`Gerade spielt niemand`)
  return to === '@a' ? online : [to]
}
function give(id: string, to: string, gifts: Gift[]) {
  for (const player of receivers(id, to))
    for (const { item, count, name } of gifts) print(id, `Gave ${count} [${name || nameOf(id, item)}] to ${player}`)
}

function findNear({ id, x, z }: { id: string; x: number; z: number }): Found {
  if (/mushroom|mansion/.test(id)) throw new Refused(404, m`Davon gibt es hier in der Nähe nichts`)
  const mixed = [...id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 99_991, 7)
  const spot = { x: (mixed % (2 * NEAR)) - NEAR, z: ((mixed * 7) % (2 * NEAR)) - NEAR }
  return { ...spot, y: null, far: Math.round(Math.hypot(spot.x - x, spot.z - z)) }
}

const remarksKey = (id: string, uuid: string) => `servers/${id}/players/${uuid}/remarks`
export function note(id: string, uuid: string, kind: Remark['kind'], text: string, until: number | null = null) {
  const list = (recording.replies[remarksKey(id, uuid)] ??= []) as Remark[]
  list.unshift({ id: newId(), kind, text, by: me(), at: Date.now(), until })
}

const meetingOf = (id: string) => replyOf<Meeting>(`servers/${id}/meeting`)
const dated = (id: string, wish: DateWish): MeetingDate => ({ ...wish, id, next: nextOf(wish, Date.now()) })
function keepDates(id: string, dates: MeetingDate[]) {
  meetingOf(id).dates = dates.sort((a, b) => a.next - b.next)
}
function answer(id: string, request: string, yes: boolean) {
  const found = meetingOf(id).requests.find((entry) => entry.id === request)
  if (!found) return
  Object.assign(found, { state: yes ? 'yes' : 'no', by: me() } satisfies Partial<JoinRequest>)
  if (yes) admit(id, found.name, { how: 'request', by: me() })
  settle('request', id, request, yes)
}

const hostOf = (slug: string) => {
  const server = servers().find(({ page }) => page === slug)
  if (!server) throw new Refused(404, m`Diese Auswahl ist in der Demo nicht enthalten.`)
  return server
}
export const mapOf = (slug: string) => servers().find(({ page }) => page === slug)?.id ?? slug
export function showPage(slug: string): PublicView {
  const { id, name, software, version, state, online, slots, address, port, listed } = hostOf(slug)
  const { page } = detailOf(id).settings
  const { players, whitelist } = replyOf<PlayersState>(`servers/${id}/players`)
  const { title, proxy } = SOFTWARE_INFO[software]
  const now = Date.now()
  return {
    name,
    slug,
    motd: (recording.replies[`servers/${id}/properties`] as Record<string, string> | undefined)?.motd ?? '',
    software: `${say(title)} ${version}`,
    bedrock: null,
    voice: (recording.replies[`servers/${id}/voice`] as VoiceState | undefined)?.open ?? false,
    state,
    online: online.length,
    slots,
    players:
      listed === 'names'
        ? players.filter((player) => online.includes(player.name)).map(({ name: who, uuid }) => ({ name: who, uuid }))
        : null,
    address: !address ? '' : port === 25565 ? address : `${address}:${port}`,
    text: page.text,
    map: page.map && !proxy,
    requests: page.requests,
    question: page.question,
    whitelist,
    pack: page.pack ? ((recording.replies[`public/${slug}`] as PublicView | undefined)?.pack ?? null) : null,
    contest: contestFor(id, words(id)),
    dates: meetingOf(id)
      .dates.map((date) => ({ ...date, next: nextOf(date, now), game: date.game !== null }))
      .filter(({ next, minutes }) => next + minutes * MINUTE > now)
      .slice(0, SHOWN),
  }
}
export function showMap(slug: string) {
  const { id } = hostOf(slug)
  const { page } = detailOf(id).settings
  const info = replyOf<MapInfo>(`servers/${id}/map`)
  return {
    info: { ...info, players: [], finds: false, slime: null },
    places: page.places ? replyOf<PlacesState>(`servers/${id}/places`).places : [],
  }
}

function search(id: string) {
  const files = replyOf<ContentState>(`servers/${id}/content`).files.filter(({ enabled }) => enabled)
  if (files.length === 0) throw new Refused(409, m`Es ist nichts eingeschaltet, das schuld sein könnte`)
  const steps: Text[] = [m`Eine Kopie ohne Welten wird angelegt`, m`Probelauf ${1}: ${m`${files.length} von ${files.length} Dateien`}`]
  return work(id, m`Ursache suchen`, steps, () => {
    recording.replies[`servers/${id}/content/verdict`] = {
      at: Date.now(),
      kind: 'clean',
      files: [],
      rest: files.length,
      solved: true,
      runs: 1,
      seconds: 21,
    } satisfies Verdict
    changed(`servers/${id}/content`)
  })
}

function clean(id: string, kinds: Waste[], days: number): Weight {
  const total: Weight = { bytes: 0, files: 0 }
  const now = replyOf<Storage>(`servers/${id}/storage${days > 0 ? `?days=${days}` : ''}`)
  for (const kind of kinds) {
    total.bytes += now.waste[kind].bytes
    total.files += now.waste[kind].files
  }
  for (const [key, reply] of Object.entries(recording.replies)) {
    if (!key.startsWith(`servers/${id}/storage`)) continue
    const state = reply as Storage
    for (const kind of kinds) {
      const heap = state.heaps.find((entry) => entry.heap === kind)
      if (heap) heap.bytes = Math.max(0, heap.bytes - now.waste[kind].bytes)
      if (kind === 'drawings') state.drawings = 0
      state.waste[kind] = { bytes: 0, files: 0 }
    }
  }
  return total
}

export const MASTER: Record<string, Work> = {
  'POST servers/*/map/find': (input: { id: string; x: number; z: number }, id) => {
    needRunning(id!)
    return findNear(input)
  },
  'POST servers/*/map/border': ({ dimension, ...border }: Border & { dimension: string }, id) => {
    needRunning(id!)
    replyOf<MapInfo>(`servers/${id}/map`).dimensions.find((entry) => entry.id === dimension)!.border = border
    print(id!, `Set the world border to ${border.size}.0 block(s) wide`)
  },
  'POST servers/*/master/give': ({ to, gifts }: { to: string; gifts: Gift[] }, id) => give(id!, to, gifts),
  'POST servers/*/master/kits/*': ({ to }: { to: string }, id, kit) =>
    give(id!, to, detailOf(id!).settings.kits.find((entry) => entry.id === kit)?.items ?? []),
  'POST servers/*/master/effect': ({ to, effect }: { to: string; effect: string | null }, id) => {
    const many = receivers(id!, to)
    const whom = many.length > 1 ? `${many.length} targets` : many[0]!
    print(id!, effect ? `Applied effect ${nameOf(id!, effect)} to ${whom}` : `Removed every effect from ${whom}`)
  },
  'POST servers/*/master/sky': (wish: { time?: DayTime; weather?: string; difficulty?: string }, id) => {
    needRunning(id!)
    if (wish.time) print(id!, `Set the time to ${TIMES[wish.time]}`)
    if (wish.weather) print(id!, `Set the weather to ${wish.weather}`)
    if (wish.difficulty) print(id!, `The difficulty has been set to ${wish.difficulty}`)
  },
  'POST servers/*/players/*/remarks': ({ kind, text }: { kind: Remark['kind'] | 'letter'; text: string }, id, uuid) => {
    if (kind !== 'letter') return note(id!, uuid!, kind, text)
    const player = replyOf<PlayersState>(`servers/${id}/players`).players.find((entry) => entry.uuid === uuid)
    if (player && serverOf(id!).online.includes(player.name)) happen(id!, 'chat', `[Panel] ${me()}`, m`${text}`)
  },
  'DELETE servers/*/players/*/remarks/*': (_: unknown, id, uuid, remark) => {
    recording.replies[remarksKey(id!, uuid!)] = replyOf<Remark[]>(remarksKey(id!, uuid!)).filter((entry) => entry.id !== remark)
  },
  'POST servers/*/meeting/dates': (wish: DateWish, id) => keepDates(id!, [...meetingOf(id!).dates, dated(newId(), wish)]),
  'PUT servers/*/meeting/dates/*': (wish: DateWish, id, date) =>
    keepDates(
      id!,
      meetingOf(id!).dates.map((entry) => (entry.id === date ? dated(date, wish) : entry)),
    ),
  'DELETE servers/*/meeting/dates/*': (_: unknown, id, date) =>
    keepDates(
      id!,
      meetingOf(id!).dates.filter((entry) => entry.id !== date),
    ),
  'POST servers/*/meeting/requests/*': ({ yes }: { yes: boolean }, id, request) => answer(id!, request!, yes),
  'DELETE servers/*/meeting/requests/*': (_: unknown, id, request) => {
    meetingOf(id!).requests = meetingOf(id!).requests.filter((entry) => entry.id !== request)
  },
  'POST public/*/requests': ({ name, text }: { name: string; text: string }, slug) => {
    const { id } = hostOf(slug!)
    if (meetingOf(id).requests.some((entry) => entry.name === name && entry.state === 'open'))
      throw new Refused(409, m`Für ${name} gibt es schon eine Anfrage`)
    const request = newId()
    meetingOf(id).requests.unshift({ id: request, name, text, at: Date.now(), state: 'open', by: '' })
    changed(`servers/${id}/meeting`)
    hear('request', id, m`${name} möchte mitspielen`, m`${text}`, null, request)
  },
  'POST account/push/*/test': () => {
    throw new Refused(400, NOTE)
  },
  'DELETE account/push/*': (_: unknown, device) => {
    const push = replyOf<{ devices: PushDevice[] }>('account/push')
    push.devices = push.devices.filter((entry) => entry.id !== device)
  },
  'PUT account/push/*': (wish: Pick<PushDevice, 'events' | 'servers'>, device) => {
    Object.assign(replyOf<{ devices: PushDevice[] }>('account/push').devices.find((entry) => entry.id === device) ?? {}, wish)
  },
  'POST servers/*/content/search': (_: unknown, id) => search(id!),
  'DELETE servers/*/content/verdict': (_: unknown, id) => {
    recording.replies[`servers/${id}/content/verdict`] = null
  },
  'POST servers/*/storage/clean': ({ kinds, days }: { kinds: Waste[]; days: number }, id) => clean(id!, kinds, days),
}
