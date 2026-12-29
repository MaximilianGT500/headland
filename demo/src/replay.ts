import type { AiSettings } from '@shared/ai.ts'
import type { Brand, Look } from '@shared/look.ts'
import type { Role } from '@shared/rights.ts'
import { inner, m, type Language, type Text } from '@shared/speech.ts'
import type { Announcement, Poll } from '@shared/stage.ts'
import type {
  Backup,
  BackupsState,
  BoardNotice,
  ContentFile,
  ContentState,
  EntrySettings,
  ErrorBody,
  FileContent,
  FileEntry,
  Hits,
  InstallPreview,
  LogHits,
  MainNode,
  MapInfo,
  NodeInfo,
  NoticePlace,
  Passkey,
  PlaceInput,
  PlacesState,
  PlayerAction,
  PlayersState,
  PollsState,
  PowerAction,
  Realm,
  Release,
  Server,
  ServerDetail,
  ServerSettings,
  Session,
  Task,
  TaskInput,
  Template,
  User,
  Verdict,
  World,
} from '@shared/types.ts'
import { remember } from '../../web/src/lib/i18n.ts'
import * as ai from './ai.ts'
import { me, needRunning, newId, NOTE, Refused, type Work } from './base.ts'
import { detailOf, keyOf, recording, replyOf, serverOf } from './data.ts'
import { MASTER, note, showMap, showPage, words } from './master.ts'
import { changed, echo, generate, happen, isUp, letBack, patch, print, sendAway, start, steer, stop, work } from './wire.ts'

const MB = 1024 * 1024
const MINUTE = 60_000
const VOTE = 1500
const DAY = 86_400_000
const HITS = 200
const REST = 3200

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const ok = { ok: true }

function market(query: URLSearchParams): Hits {
  const words = query.get('q')?.toLowerCase()
  if (query.get('page')) return { hits: [], total: 0 }
  const wanted = new URLSearchParams(query)
  wanted.delete('q')
  if (wanted.get('order') === 'relevance') wanted.delete('order')
  const wide = new URLSearchParams(wanted)
  wide.delete('software')
  wide.delete('version')
  const found = replyOf<Hits>(keyOf('market', wanted)) ?? replyOf<Hits>(keyOf('market', wide)) ?? { hits: [], total: 0 }
  const hits = words ? found.hits.filter(({ title, text }) => `${title} ${text}`.toLowerCase().includes(words)) : found.hits
  return { hits, total: hits.length }
}

function searchLogs(id: string, query: URLSearchParams): LogHits {
  const words = (query.get('q') ?? '').toLowerCase()
  const lines = (recording.firsts[`console:${id}`] ?? []) as { text: string }[]
  const hits = lines
    .map(({ text }, index) => ({ file: 'latest.log', line: index + 1, text }))
    .filter(({ text }) => text.toLowerCase().includes(words))
    .reverse()
  return { hits: hits.slice(0, HITS), files: 1, more: hits.length > HITS }
}

function read(path: string, query: URLSearchParams): unknown {
  const key = keyOf(path, query)
  const table = recording.tables[key]
  if (table) return table.map(([at, cpu, used, tick, players]) => ({ at, cpu, used: used! * MB, tick, players }))
  const [area, id, part] = path.split('/')
  if (path === 'market') return market(query)
  if (area === 'servers' && part === 'logs') return searchLogs(id!, query)
  if (query.has('before')) return []
  if (area === 'public') return part === 'map' ? showMap(id!) : showPage(id!)
  if (area === 'servers' && part === 'words') return words(id!)
  const reply = key in recording.replies ? recording.replies[key] : query.has('software') ? recording.replies[path] : undefined
  if (reply === undefined) throw new Refused(404, m`Diese Auswahl ist in der Demo nicht enthalten.`)
  return path === 'session' ? { ...(reply as Session), me: { ...(reply as Session).me!, language: null } } : reply
}

function command(id: string, { text }: { text: string }) {
  const line = text.replace(/^\//, '')
  const [first = '', name = '', ...rest] = line.split(' ')
  const server = serverOf(id)
  echo(id, `> ${line}`)
  if (first === 'stop' || first === 'end') return stop(id)
  if (first === 'list')
    return print(id, `There are ${server.online.length} of a max of ${server.slots} players online: ${server.online.join(', ')}`)
  if (first === 'say') return print(id, `[Not Secure] [Server] ${line.slice(4)}`)
  if (first === 'time') return print(id, `Set the time to ${rest.join(' ')}`)
  if (first === 'weather') return print(id, `Set the weather to ${name}`)
  if (first === 'kill') return print(id, 'No entity was found')
  if (first === 'gamerule') return print(id, `Game rule ${name} is now set to ${rest.join(' ')}`)
  if (first === 'kick' && server.online.includes(name)) {
    print(id, `Kicked ${name}: ${rest.join(' ') || 'Kicked by an operator'}`)
    return sendAway(id, name)
  }
  print(id, 'Unknown or incomplete command, see below for error', `${line}<--[HERE]`)
}

function power(id: string, { action }: { action: PowerAction }) {
  if (action === 'start') start(id)
  else stop(id, action === 'kill')
  if (action === 'restart') setTimeout(() => start(id), REST)
}

function act(id: string, { action, name, reason, until }: { action: PlayerAction; name: string; reason: string; until?: number | null }) {
  const { players } = replyOf<PlayersState>(`servers/${id}/players`)
  const player = players.find((entry) => entry.name === name)
  if (!player) throw new Refused(400, NOTE)
  if (action === 'op' || action === 'deop') player.op = action === 'op'
  else if (action === 'allow' || action === 'disallow') player.whitelisted = action === 'allow'
  else if (action === 'unban') {
    player.banned = null
    letBack(id, name)
  } else if (action === 'kick' || action === 'ban') {
    if (action === 'ban') player.banned = m`${reason}`
    note(id, player.uuid, action, reason, until ?? null)
    player.online = false
    player.lastAt = Date.now()
    sendAway(id, name, action === 'ban')
  } else throw new Refused(400, NOTE)
}

const listKey = (id: string, path: string) => keyOf(`servers/${id}/files`, new URLSearchParams(path ? { path } : {}))
const folderOf = (path: string) => path.split('/').slice(0, -1).join('/')
const fileOf = (path: string) => path.split('/').at(-1)!

function saveText(id: string, { path, text }: { path: string; text: string }): FileContent {
  const saved = { path, text, size: new Blob([text]).size, changedAt: Date.now() }
  recording.replies[keyOf(`servers/${id}/files/text`, new URLSearchParams({ path }))] = saved
  recording.replies[keyOf(`servers/${id}/files/history`, new URLSearchParams({ path }))] ??= []
  const list = replyOf<FileEntry[]>(listKey(id, folderOf(path)))
  const entry = list.find(({ name }) => name === fileOf(path))
  if (entry) Object.assign(entry, { size: saved.size, changedAt: saved.changedAt })
  else list.push({ name: fileOf(path), folder: false, size: saved.size, changedAt: saved.changedAt, text: true })
  return saved
}

function makeFolder(id: string, { path, name }: { path: string; name: string }) {
  replyOf<FileEntry[]>(listKey(id, path)).push({ name, folder: true, size: 0, changedAt: Date.now(), text: false })
  recording.replies[listKey(id, path ? `${path}/${name}` : name)] = []
}

function removeFiles(id: string, { paths }: { paths: string[] }) {
  for (const path of paths) {
    const list = replyOf<FileEntry[]>(listKey(id, folderOf(path)))
    list.splice(
      list.findIndex(({ name }) => name === fileOf(path)),
      1,
    )
  }
}

const contentOf = (id: string) => replyOf<ContentState>(`servers/${id}/content`)

function toggle(id: string, { paths, on }: { paths: string[]; on: boolean }) {
  for (const file of contentOf(id).files) if (paths.includes(file.path)) file.enabled = on
}

function removeContent(id: string, { paths }: { paths: string[] }) {
  const content = contentOf(id)
  content.files = content.files.filter(({ path }) => !paths.includes(path))
}

function updateContent(id: string, { paths, careful }: { paths: string[]; careful?: boolean }) {
  const chosen = contentOf(id).files.filter((file) => file.update && (paths.length === 0 || paths.includes(file.path)))
  const number = { n: chosen.length, one: m`Update`, many: m`Updates` }
  const trial = [m`Eine Kopie ohne Welten wird angelegt`, m`Probelauf ${1}: ${m`so wie jetzt`}`, m`Probelauf ${2}: ${m`${number}`}`]
  return work(
    id,
    m`Updates installieren`,
    [...(careful ? trial : []), m`Lädt herunter`, m`Tauscht die Dateien`],
    () => {
      for (const file of chosen) Object.assign(file, { version: file.update!.number, update: null })
      if (careful)
        recording.replies[`servers/${id}/content/verdict`] = {
          at: Date.now(),
          kind: 'updates',
          files: [],
          rest: chosen.length,
          solved: true,
          runs: 2,
          seconds: 48,
        } satisfies Verdict
      changed(`servers/${id}/content`)
    },
    careful ? 6 : 2.5,
  )
}

function install(id: string, { source, project }: { source: ContentFile['source']; project: string; release: string | null }) {
  const hit = replyOf<Hits['hits'][number]>(`market/${source}/${project}`)
  const preview = replyOf<InstallPreview>(`servers/${id}/content/preview ${JSON.stringify({ source, project, release: null })}`)
  const release = replyOf<Release[]>(`market/${source}/${project}/releases`)?.[0]
  if (!hit || !preview || !release) throw new Refused(400, NOTE)
  return work(id, m`${hit.title} installieren`, [m`Lädt herunter`, m`Legt die Dateien ab`], () => {
    const { files } = contentOf(id)
    const kind = files[0]?.kind ?? 'plugin'
    if (!files.some((file) => file.project === project))
      files.push({
        path: `${kind}s/${hit.slug}-${release.number}.jar`,
        file: `${hit.slug}-${release.number}.jar`,
        name: hit.title,
        id: hit.slug,
        version: release.number,
        text: hit.text,
        enabled: true,
        size: release.size,
        kind,
        source,
        project,
        side: hit.side,
        page: hit.page,
        icon: hit.icon,
        update: null,
        needs: [],
      })
    changed(`servers/${id}/content`)
  })
}

const backupsOf = (id: string) => replyOf<BackupsState>(`servers/${id}/backups`)

function makeBackup(id: string, { note }: { note: string }) {
  return work(id, m`Backup anlegen`, [m`Liest die Dateien`, m`Sichert, was neu ist`], () => {
    const { backups } = backupsOf(id)
    const [last] = backups
    const next: Backup = {
      id: newId(),
      at: Date.now(),
      note: note ? m`${note}` : '',
      reason: 'manual',
      size: last?.size ?? 480 * MB,
      added: 2900,
      files: last?.files ?? 412,
      kept: false,
      checkedAt: null,
      damaged: false,
      awayAt: null,
    }
    if (last) recording.replies[`servers/${id}/backups/${next.id}`] = replyOf(`servers/${id}/backups/${last.id}`)
    backups.unshift(next)
    changed(`servers/${id}/backups`)
  })
}

function checkBackup(id: string, backup: string) {
  return work(id, m`Backup prüfen`, [m`Liest jeden Block`], () => {
    backupsOf(id).backups.find((entry) => entry.id === backup)!.checkedAt = Date.now()
    changed(`servers/${id}/backups`)
  })
}

function removeBackup(id: string, backup: string) {
  return work(
    id,
    m`Backup löschen`,
    [m`Räumt auf`],
    () => {
      const state = backupsOf(id)
      state.backups = state.backups.filter((entry) => entry.id !== backup)
      changed(`servers/${id}/backups`)
    },
    1,
  )
}

const tasksOf = (id: string) => replyOf<Task[]>(`servers/${id}/tasks`)
const nextOf = ({ on, trigger }: TaskInput) =>
  !on || trigger.kind === 'event' ? null : trigger.kind === 'every' ? Date.now() + trigger.minutes * 60_000 : Date.now() + DAY / 2

function saveTask(id: string, input: TaskInput, task?: string): Task {
  const known = tasksOf(id).find((entry) => entry.id === task)
  if (known) return Object.assign(known, input, { nextAt: nextOf(input) })
  const made: Task = { ...input, id: newId(), nextAt: nextOf(input), ranAt: null, result: null }
  tasksOf(id).push(made)
  return made
}

function saveSettings(id: string, settings: ServerSettings) {
  const detail: ServerDetail = detailOf(id)
  detail.settings = settings
  const { name, group, port, memory, listed, page } = settings
  patch(id, { name, group, port, memory, listed, page: page.on ? page.slug : null } as Partial<Server>)
  return { restart: false }
}

function useWorld(id: string, world: string) {
  for (const entry of replyOf<World[]>(`servers/${id}/worlds`)) entry.active = entry.name === world
}

function runMacro(id: string, { label }: { label: string }) {
  needRunning(id)
  const macro = detailOf(id).settings.macros.find((entry) => entry.label === label)
  for (const line of macro?.commands.split('\n') ?? []) if (line.trim()) command(id, { text: line.trim() })
}

const pollsOf = (id: string) => replyOf<PollsState>(`servers/${id}/polls`)
let ending: ReturnType<typeof setTimeout>[] = []

function endPoll(id: string) {
  const state = pollsOf(id)
  ending.forEach(clearTimeout)
  if (!state.now) return
  state.past.unshift({ ...state.now, over: true, endsAt: Date.now() })
  state.now = null
  changed(`servers/${id}/polls`)
}

function askPoll(id: string, { question, options, minutes }: { question: string; options: string[]; minutes: number }): Poll {
  needRunning(id)
  const state = pollsOf(id)
  if (state.now) throw new Refused(409, m`Es läuft schon eine Umfrage`)
  const poll: Poll = {
    question,
    options,
    votes: options.map(() => 0),
    startedAt: Date.now(),
    endsAt: Date.now() + minutes * MINUTE,
    over: false,
  }
  state.now = poll
  ending = [
    ...serverOf(id).online.map((name, index) =>
      setTimeout(
        () => {
          const choice = Math.floor(Math.random() * options.length)
          poll.votes[choice]!++
          print(id, `<${name}> ${choice + 1}`)
          happen(id, 'chat', name, m`${choice + 1}`)
          changed(`servers/${id}/polls`)
        },
        VOTE * (index + 1) + Math.random() * VOTE,
      ),
    ),
    setTimeout(() => endPoll(id), minutes * MINUTE),
  ]
  return poll
}

const placesOf = (id: string) => replyOf<PlacesState>(`servers/${id}/places`)

function keepPlace(id: string, input: PlaceInput, place?: string) {
  const { places } = placesOf(id)
  const known = places.find((entry) => entry.id === place)
  if (known) return Object.assign(known, input)
  const made = { ...input, id: newId(), by: me(), at: Date.now() }
  places.push(made)
  return made
}

function bring(id: string, { player, dimension, x, y, z }: { player: string } & Omit<PlaceInput, 'title' | 'color'>) {
  const spot = replyOf<MapInfo>(`servers/${id}/map`).players.find(({ name }) => name === player)
  if (!spot) throw new Refused(409, m`${player} spielt gerade nicht`)
  Object.assign(spot, { dimension, x, y: y ?? spot.y, z })
  changed(`servers/${id}/map`)
}

const usersOf = () => replyOf<User[]>('users')
const rolesOf = () => replyOf<Role[]>('roles')
const templatesOf = () => replyOf<Template[]>('templates')
const showEntries = () => {
  replyOf<Session>('session').entries = replyOf<{ entries: EntrySettings[] }>('settings/entries').entries.map(({ kind, title }) => ({
    kind,
    title,
  }))
}
const boardOf = () => replyOf<BoardNotice[]>('board')
function showBoard(notices: BoardNotice[]) {
  const now = Date.now()
  const at = (place: NoticePlace) =>
    notices.filter(({ places, from, until }) => places.includes(place) && (from ?? 0) <= now && (until ?? Infinity) > now)
  recording.replies.board = notices
  recording.replies.notices = at('status')
  replyOf<Session>('session').notices = at('panel')
}

const WRITES: Record<string, Work> = {
  ...MASTER,
  'PUT account/language': ({ language }: { language: Language }) => remember(language),
  'POST servers/*/power': (input: { action: PowerAction }, id) => power(id!, input),
  'POST servers/*/command': (input: { text: string }, id) => command(id!, input),
  'POST servers/*/players': (input: { action: PlayerAction; name: string; reason: string; until?: number | null }, id) => act(id!, input),
  'PUT servers/*/whitelist': ({ on }: { on: boolean }, id) => {
    replyOf<PlayersState>(`servers/${id}/players`).whitelist = on
  },
  'PUT servers/*': (input: ServerSettings, id) => saveSettings(id!, input),
  'PUT servers/*/files/text': (input: { path: string; text: string }, id) => saveText(id!, input),
  'POST servers/*/files/folder': (input: { path: string; name: string }, id) => makeFolder(id!, input),
  'POST servers/*/files/remove': (input: { paths: string[] }, id) => removeFiles(id!, input),
  'POST servers/*/content': (input: { source: ContentFile['source']; project: string; release: string | null }, id) => install(id!, input),
  'POST servers/*/content/check': (_: unknown, id) => ({ count: contentOf(id!).files.filter(({ update }) => update).length }),
  'POST servers/*/content/toggle': (input: { paths: string[]; on: boolean }, id) => toggle(id!, input),
  'POST servers/*/content/remove': (input: { paths: string[] }, id) => removeContent(id!, input),
  'POST servers/*/content/update': (input: { paths: string[]; careful?: boolean }, id) => updateContent(id!, input),
  'POST servers/*/backups': (input: { note: string }, id) => makeBackup(id!, input),
  'POST servers/*/backups/*/check': (_: unknown, id, backup) => checkBackup(id!, backup!),
  'PUT servers/*/backups/*': ({ on }: { on: boolean }, id, backup) => {
    backupsOf(id!).backups.find((entry) => entry.id === backup)!.kept = on
  },
  'DELETE servers/*/backups/*': (_: unknown, id, backup) => removeBackup(id!, backup!),
  'POST servers/*/tasks': (input: TaskInput, id) => saveTask(id!, input),
  'PUT servers/*/tasks/*': (input: TaskInput, id, task) => saveTask(id!, input, task),
  'POST servers/*/tasks/*/run': (_: unknown, id, task) => {
    tasksOf(id!).find((entry) => entry.id === task)!.ranAt = Date.now()
  },
  'DELETE servers/*/tasks/*': (_: unknown, id, task) => {
    recording.replies[`servers/${id}/tasks`] = tasksOf(id!).filter((entry) => entry.id !== task)
  },
  'POST servers/*/worlds/*/use': (_: unknown, id, world) => useWorld(id!, world!),
  'POST servers/*/generate': ({ radius, realm }: { radius: number; realm: Realm }, id) =>
    generate(id!, radius, { overworld: 'world', the_nether: 'world_nether', the_end: 'world_the_end' }[realm]),
  'PUT servers/*/generate': ({ action }: { action: 'pause' | 'continue' | 'cancel' }, id) => steer(id!, action),
  'POST servers/*/map/save': () => pause(400),
  'POST servers/*/announce': (_: { announce: Announcement }, id) => needRunning(id!),
  'POST servers/*/chat': ({ text }: { text: string }, id) => {
    needRunning(id!)
    happen(id!, 'chat', `[Panel] ${me()}`, m`${text}`)
  },
  'POST servers/*/macro': (input: { label: string }, id) => runMacro(id!, input),
  'POST servers/*/polls': (input: { question: string; options: string[]; minutes: number }, id) => askPoll(id!, input),
  'POST servers/*/polls/stop': (_: unknown, id) => endPoll(id!),
  'DELETE servers/*/polls/*': (_: unknown, id, at) => {
    pollsOf(id!).past = pollsOf(id!).past.filter(({ startedAt }) => startedAt !== Number(at))
  },
  'POST servers/*/places': (input: PlaceInput, id) => keepPlace(id!, input),
  'POST servers/*/places/bring': (input: { player: string } & Omit<PlaceInput, 'title' | 'color'>, id) => bring(id!, input),
  'PUT servers/*/places/*': (input: PlaceInput, id, place) => keepPlace(id!, input, place),
  'DELETE servers/*/places/*': (_: unknown, id, place) => {
    placesOf(id!).places = placesOf(id!).places.filter((entry) => entry.id !== place)
  },
  'POST servers/*/maintenance': ({ on }: { on: boolean }, id) => {
    if (on) {
      stop(id!)
      setTimeout(() => patch(id!, { state: 'closed' }), REST)
    } else patch(id!, { state: 'stopped' })
  },
  'PUT servers/*/lock': ({ on }: { on: boolean }, id) => {
    if (on && isUp(id!)) stop(id!)
    patch(id!, { held: on ? 'locked' : null })
  },
  'PUT servers/*/owner': ({ user }: { user: string | null }, id) => {
    for (const person of usersOf()) {
      person.servers = person.servers.filter((entry) => !(entry.id === id && entry.owner))
      if (person.id === user) person.servers.push({ id: id!, level: 'manage', areas: [], owner: true })
    }
  },
  'PUT account/look': (look: Look) => {
    replyOf<Session>('session').me!.look = look
  },
  'PUT brand': ({ brand, css }: { brand: Brand; css: string }) => {
    recording.replies.brand = { brand, css }
    replyOf<Session>('session').brand = brand
  },
  'POST users': (input: Pick<User, 'name' | 'admin' | 'role' | 'quota' | 'servers'>) => {
    const id = newId()
    recording.replies[`users/${id}/sessions`] = []
    usersOf().push({
      ...input,
      id,
      note: '',
      blocked: false,
      twoFactor: false,
      createdAt: Date.now(),
      seenAt: null,
      sessions: 0,
      keys: 0,
      servers: input.servers.map((entry) => ({ ...entry, owner: false })),
    })
  },
  'PUT users/*': (input: Partial<User>, id) => {
    const person = usersOf().find((entry) => entry.id === id)!
    const own = person.servers.filter(({ owner }) => owner)
    Object.assign(person, input, { servers: [...own, ...input.servers!.map((entry) => ({ ...entry, owner: false }))] })
  },
  'PUT users/*/block': ({ on }: { on: boolean }, id) => {
    usersOf().find((entry) => entry.id === id)!.blocked = on
  },
  'DELETE users/*': (_: unknown, id) => {
    recording.replies.users = usersOf().filter((entry) => entry.id !== id)
  },
  'POST roles': (input: Omit<Role, 'id' | 'people'>) => {
    rolesOf().push({ ...input, id: newId(), people: 0 })
  },
  'PUT roles/*': (input: Omit<Role, 'id' | 'people'>, id) => {
    Object.assign(
      rolesOf().find((entry) => entry.id === id)!,
      input,
    )
  },
  'DELETE roles/*': (_: unknown, id) => {
    recording.replies.roles = rolesOf().filter((entry) => entry.id !== id)
  },
  'POST board': (input: Omit<BoardNotice, 'id'>) => showBoard([{ ...input, id: newId() }, ...boardOf()]),
  'PUT board/*': (input: Omit<BoardNotice, 'id'>, id) =>
    showBoard(boardOf().map((entry) => (entry.id === id ? { ...input, id: newId() } : entry))),
  'DELETE board/*': (_: unknown, id) => showBoard(boardOf().filter((entry) => entry.id !== id)),
  'PUT settings/entries': (input: EntrySettings) => {
    const reply = replyOf<{ entries: EntrySettings[] }>('settings/entries')
    reply.entries = [...reply.entries.filter(({ kind }) => kind !== input.kind), input]
    showEntries()
  },
  'DELETE settings/entries/*': (_: unknown, kind) => {
    const reply = replyOf<{ entries: EntrySettings[] }>('settings/entries')
    reply.entries = reply.entries.filter((entry) => entry.kind !== kind)
    showEntries()
  },
  'DELETE account/passkeys/*': (_: unknown, id) => {
    recording.replies['account/passkeys'] = replyOf<Passkey[]>('account/passkeys').filter((entry) => entry.id !== id)
  },
  'PUT templates/*': ({ name, text, newest }: { name: string; text: string; newest: boolean }, id) => {
    const found = templatesOf().find((entry) => entry.id === id)!
    Object.assign(found, { name, text }, newest ? { version: null } : {})
  },
  'POST templates': ({ name, text, server, newest }: { name: string; text: string; server: string; newest: boolean }) => {
    const { software, version, memory, settings } = replyOf<ServerDetail>(`servers/${server}`)
    const { name: _name, group: _group, port: _port, extraPorts: _extra, memory: _memory, listed: _listed, ...rest } = settings
    const content = (recording.replies[`servers/${server}/content`] as ContentState | undefined)?.files ?? []
    templatesOf().push({
      id: newId(),
      name,
      text,
      createdAt: Date.now(),
      software,
      version: newest ? null : version,
      memory,
      plan: {
        settings: rest,
        properties: {},
        content: content.flatMap(({ source, project, name: title }) => (source && project ? [{ source, project, title }] : [])),
        tasks: tasksOf(server).map(({ name: title, on, trigger, steps }) => ({ name: title, on, trigger, steps })),
      },
    })
  },
  'DELETE templates/*': (_: unknown, id) => {
    recording.replies.templates = templatesOf().filter((entry) => entry.id !== id)
  },
  'PUT main': (input: MainNode) => {
    Object.assign(replyOf<MainNode>('main'), input)
  },
  'PUT nodes/*': (input: Partial<NodeInfo>, id) => {
    Object.assign(
      replyOf<NodeInfo[]>('nodes').find((entry) => entry.id === id)!,
      input,
    )
  },
  'POST servers/*/ai': (input: { talk: string | null; text: string; about: string }, id) => ai.ask(id!, input),
  'POST servers/*/ai/*/plans/*': (input: { on: boolean }, id, talk) => ai.decide(id!, talk!, input),
  'POST servers/*/ai/*/stop': (_: unknown, _id, talk) => ai.halt(talk!),
  'DELETE servers/*/ai/*': (_: unknown, id, talk) => ai.drop(id!, talk!),
  'PUT settings/ai': (input: Pick<AiSettings, 'audience' | 'limit'>) => ai.rule(input),
  'POST settings/ai/services/*/first': (_: unknown, id) => ai.lead(id!),
  'DELETE settings/ai/services/*': (_: unknown, id) => ai.forget(id!),
  'POST say': ({ text, servers }: { text: string; servers: string[] }) => {
    const reached = servers.filter(isUp)
    for (const id of reached) print(id, `[Not Secure] [Server] ${text}`)
    return { count: reached.length }
  },
}

function write(call: string, input: object): unknown {
  const parts = call.split('/')
  for (const [pattern, run] of Object.entries(WRITES)) {
    const wanted = pattern.split('/')
    if (wanted.length !== parts.length || !wanted.every((part, index) => part === '*' || part === parts[index])) continue
    return run(input as never, ...parts.filter((_, index) => wanted[index] === '*').map(decodeURIComponent)) ?? ok
  }
  throw new Refused(400, NOTE)
}

async function answer(method: string, url: URL, body: string | null): Promise<unknown> {
  const path = decodeURIComponent(url.pathname.replace(/^.*?\/api\//, ''))
  if (method === 'GET') return read(path, url.searchParams)
  await pause(220)
  return recording.replies[`${path} ${body}`] ?? write(`${method} ${path}`, body ? (JSON.parse(body) as object) : {})
}

const realFetch = globalThis.fetch.bind(globalThis)

export async function replay(address: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const text = String(address)
  if (!text.startsWith('/api/')) return realFetch(address, init)
  const respond = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  try {
    return respond(
      200,
      await answer(init?.method ?? 'GET', new URL(text, 'https://demo.example'), typeof init?.body === 'string' ? init.body : null),
    )
  } catch (error) {
    const reason = error instanceof Refused ? error : new Refused(400, NOTE)
    if (!(error instanceof Refused)) console.error(text, error)
    return respond(reason.status, { error: '', text: reason.text } satisfies ErrorBody)
  }
}
