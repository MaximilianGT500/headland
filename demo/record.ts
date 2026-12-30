import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { WebSocket } from 'ws'
import type { AiPart, AiTalk } from '../shared/ai.ts'
import type { GateKey, GateState } from '../shared/gate.ts'
import type { StockState } from '../shared/stock.ts'
import type {
  BackupsState,
  ContentState,
  FileEntry,
  Hits,
  Job,
  MapInfo,
  MarketKind,
  PastMoment,
  PicturesState,
  PlayersState,
  Release,
  Review,
  Sample,
  Server,
  Words,
  World,
} from '../shared/types.ts'
import { pictureKey } from './src/names.ts'

const project = resolve(import.meta.dirname, '..')
const target = join(import.meta.dirname, 'public/data')
const MB = 1024 * 1024
const SETTLED = 45_000
const RECENT = 40 * 60_000
const TAPE = Number(process.env.DEMO_SECONDS ?? 90) * 1000
const EVENING = 20
const TEXTS = 40_000
const KINDS: MarketKind[] = ['mod', 'plugin', 'modpack', 'datapack']
const ORDERS = ['relevance', 'downloads', 'updated']
const RANGES = [60, 360, 1440, 10_080, 43_200]
const VOICE = '9eGKb6K1'
const SOFTWARE = ['vanilla', 'paper', 'purpur', 'fabric', 'quilt', 'forge', 'neoforge', 'velocity']

type Query = Record<string, string | number | undefined>

function lastEvening(): string {
  const day = new Date()
  if (day.getHours() < EVENING + 1) day.setDate(day.getDate() - 1)
  day.setHours(EVENING, 40, 0, 0)
  return day.toISOString()
}

const freePort = () =>
  new Promise<number>((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => done(port))
    })
  })
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

const [language = 'de'] = process.argv.slice(2)
const start = Date.parse(process.env.DEMO_CLOCK ?? lastEvening())
const begun = Date.now()
const port = await freePort()
const child = spawn(process.execPath, ['--import', join(import.meta.dirname, 'clock.ts'), 'server/index.ts', '--demo'], {
  cwd: project,
  env: {
    ...process.env,
    DEMO_CLOCK: new Date(start).toISOString(),
    HOST: '127.0.0.1',
    PORT: String(port),
    TZ: 'Europe/Berlin',
    HEADLAND_LANGUAGE: language,
  },
  stdio: ['ignore', 'inherit', 'inherit'],
})
const base = `http://127.0.0.1:${port}/api`

const replies: Record<string, unknown> = {}
const pictures: Record<string, string> = {}
const tables: Record<string, (number | null)[][]> = {}
const keyOf = (path: string, query: Query = {}) => {
  const search = new URLSearchParams(Object.entries(query).flatMap(([key, value]) => (value ? [[key, String(value)]] : [])))
  search.sort()
  return `${path}${search.size > 0 ? `?${search}` : ''}`
}
const get = async <T>(path: string, query: Query = {}): Promise<T> => {
  const key = keyOf(path, query)
  const response = await fetch(`${base}/${key}`)
  if (!response.ok) throw new Error(`${key}: HTTP ${response.status}`)
  const body = (await response.json()) as T
  replies[key] = body
  return body
}
const ask = async (path: string, input: object) => {
  const body = JSON.stringify(input)
  const response = await fetch(`${base}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
  if (response.ok) replies[`${path} ${body}`] = await response.json()
}
const picture = async (path: string) => {
  const response = await fetch(`${base}/${path}`)
  if (response.status !== 200) return
  const data = Buffer.from(await response.arrayBuffer())
  const name = `${createHash('sha256').update(data).digest('hex').slice(0, 16)}.${path.includes('schicht=1') ? 'bin' : 'png'}`
  writeFileSync(join(target, name), data)
  pictures[pictureKey(path)] = name
}
const tiles = async (area: string, map: MapInfo, dimension: string, moments: PastMoment[], kinds: string[]) => {
  const place = `${area}/map/${encodeURIComponent(map.world)}/${encodeURIComponent(dimension)}`
  const { regions } = map.dimensions.find(({ id }) => id === dimension)!
  for (const kind of kinds) {
    for (const [x, z, at] of regions) await picture(`${place}/${x}.${z}?at=${at}&v=${map.drawing}${kind}`)
    const known = new Set<string>()
    for (const { id, regions: past } of moments)
      for (const [x, z, key] of past) {
        if (known.has(`${x} ${z} ${key}`)) continue
        known.add(`${x} ${z} ${key}`)
        await picture(`${place}/${x}.${z}?stand=${id}&k=${key}&v=${map.drawing}${kind}`)
      }
  }
}

async function recordFiles(id: string, path = '', depth = 0): Promise<void> {
  const area = `servers/${id}/files`
  for (const entry of await get<FileEntry[]>(area, { path })) {
    const full = path ? `${path}/${entry.name}` : entry.name
    if (entry.folder && depth < 5) await recordFiles(id, full, depth + 1)
    else if (entry.text && entry.size < TEXTS) {
      await get(`${area}/text`, { path: full })
      const versions = await get<{ backup: string }[]>(`${area}/history`, { path: full })
      for (const { backup } of versions) await get(`${area}/past`, { path: full, backup })
    }
  }
}

async function recordStock(area: string) {
  const { job } = await post<{ job: Job }>(`${area}/stock`, {})
  for (;;) {
    await pause(300)
    const found = await get<StockState>(`${area}/stock`)
    if (found.at !== null) {
      for (const { id } of found.lines) await get(`${area}/stock/places`, { item: id })
      return
    }
    if (Date.now() - job.startedAt > 60_000) throw new Error(`${area}: Das Zählen wird nicht fertig`)
  }
}

const itemsIn = (value: unknown, found = new Map<string, string>()): Map<string, string> => {
  if (Array.isArray(value)) for (const entry of value) itemsIn(entry, found)
  else if (value && typeof value === 'object') {
    const { id, item, tint } = value as { id?: unknown; item?: unknown; tint?: unknown }
    for (const name of [id, item])
      if (typeof name === 'string' && /^[a-z][a-z0-9_]{1,60}$/.test(name)) {
        const end = typeof tint === 'number' ? `?tint=${tint.toString(16).padStart(6, '0')}` : ''
        found.set(`${name}${end}`, `${name}.png${end}`)
      }
    for (const entry of Object.values(value)) itemsIn(entry, found)
  }
  return found
}
const shownIn = ({ advancement, block, item }: Words) => [
  ...Object.keys({ ...item, ...block }),
  ...Object.values(advancement).map(([, , picture]) => picture),
]
async function recordItems() {
  let { busy, stamp } = await get<PicturesState>('pictures')
  for (; busy || !stamp; { busy, stamp } = await get<PicturesState>('pictures')) {
    if (!busy) throw new Error('Die Bilder der Gegenstände fehlen')
    await pause(300)
  }
  const names = itemsIn(replies)
  for (const [key, reply] of Object.entries(replies))
    if (key.includes('/words?') && reply) for (const name of shownIn(reply as Words)) names.set(name, `${name}.png`)
  for (const name of names.values()) await picture(`pictures/${stamp}/${name}`)
}

async function recordServer({ id, page, software }: Server) {
  const area = `servers/${id}`
  if (page) await get(`public/${page}`)
  const proxy = software === 'velocity'
  await get(area)
  for (const part of [
    'players',
    'content',
    'files',
    'databases',
    'backups',
    'tasks',
    'advice',
    'audit',
    'events',
    'commands',
    'network',
    'brakes',
    'ai',
    'feats',
    'master/scores',
    'meeting',
    'content/verdict',
    'storage',
    'voice',
  ])
    await get(`${area}/${part}`).catch(() => undefined)
  for (const minutes of RANGES) {
    const samples = await get<Sample[]>(`${area}/history`, { minutes })
    delete replies[keyOf(`${area}/history`, { minutes })]
    tables[keyOf(`${area}/history`, { minutes })] = samples.map(({ at, cpu, used, tick, players }) => [
      at,
      cpu,
      Math.round(used / MB),
      tick,
      players,
    ])
  }
  for (const days of [7, 30, 90]) await get(`${area}/storage`, { days })
  await get(`${area}/words`, { language }).catch(() => undefined)
  await picture(`${area}/icon`)
  await recordFiles(id)
  for (const { id: backup } of (replies[`${area}/backups`] as BackupsState).backups) await get(`${area}/backups/${backup}`)
  for (const part of ['properties', 'pack/update', 'resourcepack']) await get(`${area}/${part}`).catch(() => undefined)
  if (proxy) return
  for (const kind of ['join', 'leave', 'chat', 'death', 'advancement', 'command', 'start', 'stop', 'crash'])
    await get(`${area}/events`, { kind })
  await get(`${area}/ranks`).catch(() => undefined)
  const used = (await get<GateKey[]>(`${area}/keys`)).flatMap((key) => key.used)
  const { guests, knocks } = await get<GateState>(`${area}/gate`)
  for (const { uuid } of [...guests, ...knocks, ...used]) if (uuid) await picture(`skins/${uuid}`)
  await recordStock(area)
  for (const part of ['polls', 'rhythm', 'places', 'contests']) await get(`${area}/${part}`)
  for (const year of (await get<Review>(`${area}/review`)).years) await get(`${area}/review`, { year })
  for (const { id: version } of (await get<{ id: string }[]>(`catalog/${software}/versions`)).slice(0, 10))
    await ask(`${area}/content/ready`, { version })
  const { players } = replies[`${area}/players`] as PlayersState
  for (const { uuid, name } of players) {
    await picture(`skins/${uuid}`)
    await get(`${area}/players/${uuid}`).catch(() => undefined)
    await get(`${area}/players/${uuid}/remarks`)
    await get(`${area}/events`, { player: name })
    const versions = await get<{ backup: string }[]>(`${area}/players/${uuid}/versions`).catch(() => [])
    for (const { backup } of versions.slice(0, 3)) await get(`${area}/players/${uuid}`, { backup }).catch(() => undefined)
  }
  for (const { name } of await get<World[]>(`${area}/worlds`).catch(() => []))
    await get(`${area}/rules`, { world: name }).catch(() => undefined)
  await get(`${area}/rules`).catch(() => undefined)
  await get(`${area}/generate`).catch(() => undefined)
  const map = await get<MapInfo>(`${area}/map`).catch(() => null)
  for (const { id: dimension, regions } of map?.dimensions ?? []) {
    if (regions.length === 0) continue
    const moments = await get<PastMoment[]>(`${area}/map/past`, { world: map!.world, dimension })
    await tiles(area, map!, dimension, moments, ['', '&klein=1', '&hoch=1', '&schicht=1'])
  }
  for (const { icon, path, source, project } of (replies[`${area}/content`] as ContentState | undefined)?.files ?? []) {
    if (icon) await picture(`icons/${source}/${project}`)
    await get(`${area}/content/configs`, { path })
  }
}

async function recordMarket(servers: Server[]) {
  const places: Query[] = [{}, ...servers.map(({ software, version }) => ({ software, version }))]
  const known = new Map<string, Set<string>>()
  for (const kind of KINDS)
    for (const order of ORDERS)
      for (const place of places) {
        const query = { kind, source: 'modrinth', ...place, ...(order === 'relevance' ? {} : { order }) }
        const { hits } = await get<Hits>('market', query).catch((): Hits => ({ hits: [], total: 0 }))
        for (const { id, icon } of hits) {
          known.set(kind, (known.get(kind) ?? new Set()).add(id))
          if (icon && !pictures[`icons/modrinth/${id}`]) await picture(`icons/modrinth/${id}`)
          await get(`market/modrinth/${id}`)
          await get(`market/modrinth/${id}/releases`, place)
        }
      }
  await get(`market/modrinth/${VOICE}`)
  await get(`market/modrinth/${VOICE}/releases`)
  await picture(`icons/modrinth/${VOICE}`)
  for (const { id, software } of servers)
    for (const project of [VOICE, ...(known.get(software === 'fabric' ? 'mod' : 'plugin') ?? [])])
      await ask(`servers/${id}/content/preview`, { source: 'modrinth', project, release: null })
  for (const project of known.get('modpack') ?? [])
    for (const { id: release } of await get<Release[]>(`market/modrinth/${project}/releases`))
      await ask('packs/preview', { source: 'modrinth', project, release })
  for (const name of SOFTWARE) {
    const versions = await get<{ id: string }[]>(`catalog/${name}/versions`)
    for (const { id: version } of versions.slice(0, 6)) await get(`catalog/${name}/loaders`, { version }).catch(() => undefined)
  }
}

const tape: { t: number; ch: string; d: unknown[] }[] = []
const firsts: Record<string, unknown[]> = {}
function listen(channels: string[]) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/live`)
  const zero = { at: 0 }
  socket.on('open', () => {
    zero.at = Date.now()
    for (const channel of channels) socket.send(JSON.stringify({ sub: channel }))
  })
  socket.on('message', (data) => {
    const { ch, d, first } = JSON.parse(String(data)) as { ch: string; d?: unknown[]; first?: unknown[] }
    if (first) firsts[ch] = first
    else if (d && ch !== 'changed') tape.push({ t: Date.now() - zero.at, ch, d })
  })
  return socket
}

type Scene = { t: number; talk: AiTalk }[]
const talks: Record<string, Scene> = {}
const post = async <T>(path: string, body: object) =>
  (await (
    await fetch(`${base}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  ).json()) as T
async function watchTalk(id: string, begin: () => Promise<unknown>): Promise<Scene> {
  const scene: Scene = []
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/live`)
  await new Promise((done) => socket.on('open', done))
  let zero = 0
  const quiet = new Promise<void>((done) =>
    socket.on('message', (data) => {
      const { d, first } = JSON.parse(String(data)) as { d?: AiTalk[]; first?: AiTalk[] }
      for (const talk of (zero > 0 && (first ?? d)) || []) {
        scene.push({ t: Date.now() - zero, talk })
        if (!talk.busy) done()
      }
    }),
  )
  zero = Date.now()
  await begin()
  socket.send(JSON.stringify({ sub: `ai:${id}` }))
  await quiet
  socket.close()
  return scene
}
async function recordTalks(survival: string, other: string) {
  const questions = {
    slow: language === 'de' ? 'Was macht den Server langsam?' : 'What makes the server slow?',
    fit: language === 'de' ? 'Passen meine Plugins zusammen?' : 'Do my plugins fit together?',
    other: language === 'de' ? 'Wer bist du?' : 'Who are you?',
    trouble: language === 'de' ? 'Gibt es Fehler in der Konsole?' : 'Are there errors in the console?',
  }
  let last: AiTalk | null = null
  for (const [topic, text] of Object.entries(questions)) {
    const { id } = await post<{ id: string }>(`servers/${topic === 'other' ? other : survival}/ai`, { talk: null, text, language })
    talks[topic] = await watchTalk(id, () => Promise.resolve())
    last = talks[topic].at(-1)!.talk
  }
  const plan = last!.messages.flatMap(({ parts }) => parts).find((part): part is Extract<AiPart, { kind: 'plan' }> => part.kind === 'plan')!
  talks.accept = await watchTalk(last!.id, () => post(`servers/${survival}/ai/${last!.id}/plans/${plan.plan.id}`, { on: true }))
}

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

function settle<T>(value: T, from: number, until: number): T {
  if (Array.isArray(value)) return value.map((entry) => settle(entry, from, until)) as T
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, settle(entry, from, until)])) as T
  if (typeof value !== 'number') return value
  if (value > from && value <= until) return (from - 1000) as T
  return (value > begun - 10_000 && value <= Date.now() ? from - RECENT : value) as T
}

try {
  for (let count = 0; ; count++) {
    await pause(500)
    if (
      await fetch(`${base}/session`).then(
        ({ ok }) => ok,
        () => false,
      )
    )
      break
    if (count > 240) throw new Error('Die Demo wurde nicht rechtzeitig fertig')
  }
  await pause(6000)
  const list = await get<Server[]>('servers')
  const survival = list.find(({ name }) => name === 'Survival')!
  const { job } = (await (
    await fetch(`${base}/servers/${survival.id}/brakes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"seconds":5}',
    })
  ).json()) as { job: { id: string } }
  await pause(8000)
  if (!job) throw new Error('Die Messung ist nicht gestartet')

  for (const path of [
    'session',
    'status',
    'settings',
    'users',
    'users/invites',
    'audit',
    'account/keys',
    'account/doors',
    'account/second',
    'sftp',
    'admin',
    'main',
    'roles',
    'brand',
    'board',
    'notices',
    'quota',
    'account/sessions',
    'account/passkeys',
    'account/bonds',
    'account/push',
    'account/bell',
    'settings/entries',
    'settings/ai',
    'templates',
    'discord',
  ])
    await get(path)
  for (const { id } of await get<{ id: string }[]>('users')) await get(`users/${id}/sessions`)
  for (const { id } of [{ id: 'haupt' }, ...(await get<{ id: string }[]>('nodes'))])
    for (const hours of [1, 24, 168, 720]) await get(`nodes/${id}/past`, { hours })
  for (const server of list) await recordServer(server)
  await recordMarket(list)
  await recordItems()
  await pause(Math.max(0, SETTLED - (Date.now() - begun)))
  for (const { id } of await get<{ id: string }[]>('nodes')) await get('host', { node: id }).catch(() => undefined)
  for (const path of ['host', 'overview', 'servers', ...list.map(({ id }) => `servers/${id}`)]) await get(path)

  const channels = ['jobs', ...list.flatMap(({ id }) => ['server', 'stats', 'console', 'events'].map((kind) => `${kind}:${id}`))]
  const socket = listen(channels)
  await pause(TAPE)
  socket.close()
  const now = start + (Date.now() - begun)
  await recordTalks(survival.id, list.find(({ software }) => software === 'purpur')!.id)
  const begin = now - TAPE
  const text = list.reduce(
    (whole, { id, name }) => whole.replaceAll(id, slugOf(name)).replaceAll('"127.0.0.1"', '"node.example.com"'),
    JSON.stringify({ start: begin, length: TAPE, pictures, firsts, tape, tables, talks, replies: settle(replies, begin, now) }),
  )
  writeFileSync(join(target, `${language}.js`), `globalThis.recorded=${JSON.stringify(text)}`)
  console.log(
    `Aufgezeichnet (${language}): ${Object.keys(replies).length} Antworten, ${Object.keys(pictures).length} Bilder, ${tape.length} Meldungen`,
  )
} finally {
  child.kill()
}
