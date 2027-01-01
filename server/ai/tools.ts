import { posix } from 'node:path'
import type { AiChange } from '../../shared/ai.ts'
import { MANAGED } from '../../shared/properties.ts'
import { may, type Access, type Area } from '../../shared/rights.ts'
import { atLeast, JAVA_VERSIONS, SOFTWARE_INFO, type Software } from '../../shared/software.ts'
import { createSpeech, m, type Text } from '../../shared/speech.ts'
import type {
  Advice,
  Brakes,
  ContentFile,
  ContentState,
  FileContent,
  FileEntry,
  GameRules,
  Hit,
  Hits,
  InstallPreview,
  LogHits,
  Release,
  Report,
  Sample,
  ServerDetail,
} from '../../shared/types.ts'
import { Refusal, textOf } from '../errors.ts'
import { commandInput, propertiesInput, settingsInput } from '../input.ts'
import { condense } from './condense.ts'
import { namesIn, SEALED, withoutChat, withoutLoggedChat, type Knows, type Veil } from './veil.ts'
import type { Input, Tool } from './wires.ts'

const MOST_FILE = 60_000
const MOST_FRESH = 60_000
const LOGS = /(?:^|\/)logs?\/|\.log(?:\.|$)/i
const AROUND = 4
const COVERED = /\[removed\]|\*\*\.\*\*/
const { say } = createSpeech('en')

export interface Hands {
  server: string
  access: Access
  small: boolean
  veil: Veil
  get: <T>(path: string) => Promise<T>
  ask: <T>(path: string, body: unknown) => Promise<T>
  look: <T>(path: string) => Promise<T>
}

export interface Order {
  change: AiChange
  find: string
  replace: string
}

export interface PlanWish {
  title: string
  reason: string
  orders: Order[]
  restart: boolean
}

export class Hint extends Error {}

const text = (description: string) => ({ type: 'string', description })
const whole = (description: string) => ({ type: 'integer', description })

const CHECK_LASTS = 10 * 60 * 1000
const CHECK_WAIT = 8000
const AREA_OF: Record<AiChange['kind'], Area> = {
  memory: 'settings',
  java: 'settings',
  flags: 'settings',
  property: 'settings',
  rule: 'settings',
  edit: 'files',
  rename: 'files',
  toggle: 'content',
  remove: 'content',
  update: 'content',
  install: 'content',
  software: 'content',
  command: 'console',
}

const STEP_KINDS = {
  set_memory: 'value = megabytes, for example 6144',
  set_java: `value = one of ${JAVA_VERSIONS.join(', ')}, or "auto" for the version that fits the server`,
  set_jvm_flags: 'value = the complete new list of extra JVM flags, may be empty. Never -Xmx, -Xms or -jar, Headland sets those',
  set_property: 'key and value = one entry of server.properties',
  set_game_rule: 'key and value = one game rule. Needs a running server',
  edit_file: 'path, find, replace. find must occur exactly once in the file, copy it literally with enough surrounding text',
  create_file: 'path, value = the whole content. Only for files that do not exist yet',
  rename_file: 'path, name = the new name in the same folder. Use this instead of deleting',
  enable_content: 'path = a mod or plugin from list_content',
  disable_content: 'path = a mod or plugin from list_content. Prefer this to removing',
  remove_content: 'path = a mod or plugin from list_content',
  update_content: 'path = a mod or plugin for which list_content shows an update',
  install_content: 'project = Modrinth project id, release = release id from list_releases or empty for the newest that fits',
  change_version: 'version = Minecraft version, loader = loader version or empty for the recommended one. Never an older Minecraft version',
  run_command: 'value = one server command without the slash. Needs a running server',
} as const
type StepKind = keyof typeof STEP_KINDS

interface StepWish {
  kind?: StepKind
  key?: string
  value?: string
  path?: string
  name?: string
  find?: string
  replace?: string
  project?: string
  release?: string
  version?: string
  loader?: string
}

const PLAN: Tool = {
  name: 'propose_fix',
  text: `Show the person a concrete fix that Headland can carry out after one click. Nothing is changed until they accept. Headland makes a backup first, stops the server if needed, applies the steps in order, starts it and reports back to you whether it came up. Call this as soon as you know what to change, with the fewest steps that solve the problem. Propose one fix at a time.`,
  schema: {
    type: 'object',
    properties: {
      title: text('What this does, as a short sentence in the language of the person'),
      reason: text('Why this helps, one or two sentences in the language of the person'),
      restart: {
        type: 'boolean',
        description: 'true if the server has to be started or restarted afterwards for the change to take effect',
      },
      steps: {
        type: 'array',
        description: `The steps. What each kind needs:\n${Object.entries(STEP_KINDS)
          .map(([kind, needs]) => `- ${kind}: ${needs}`)
          .join('\n')}`,
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: Object.keys(STEP_KINDS) },
            key: text('For set_property and set_game_rule'),
            value: text('The new value, content or command'),
            path: text('Path inside the server folder'),
            name: text('New file name for rename_file'),
            find: text('Text to replace, for edit_file'),
            replace: text('What to put there, for edit_file'),
            project: text('Modrinth project id, for install_content'),
            release: text('Modrinth release id, for install_content'),
            version: text('Minecraft version, for change_version'),
            loader: text('Loader version, for change_version'),
          },
          required: ['kind'],
        },
      },
    },
    required: ['title', 'reason', 'restart', 'steps'],
  },
}

export const PLAN_TOOL = PLAN.name

interface Look extends Tool {
  area: Area | null
  outside?: true
  shows: (input: Input) => Text
  run: (hands: Hands, input: Input) => Promise<string>
}

const wordOf = (input: Input, key: string) => (typeof input[key] === 'string' ? input[key].trim() : '')
const numberOf = (input: Input, key: string, usual: number, most: number) => {
  const value = Number(input[key])
  return Number.isFinite(value) && value > 0 ? Math.min(most, Math.round(value)) : usual
}
const cleanPath = (path: string) => posix.normalize(`/${path}`).replace(/^\/+|\/+$/g, '')
const query = (values: Record<string, string>) => new URLSearchParams(values).toString()
const fitting = (software: Software, version: string): Record<string, string> =>
  SOFTWARE_INFO[software].proxy ? { software } : { software, version }
const newestOf = (releases: Release[]) => releases.find(({ channel }) => channel === 'release') ?? releases[0]

export const consoleText = ({ lines }: Report, small: boolean, knows: Knows, most = small ? 120 : 320) =>
  condense(withoutChat(lines, knows), most, small ? 12_000 : 45_000)
export const crashText = (crash: NonNullable<Report['crash']>, small: boolean) => crash.text.slice(0, small ? 8000 : 24_000)

export function describeContent({ files, missing, doubles }: ContentState): string {
  const rows = files.map((file) =>
    [
      file.path,
      file.name,
      file.id ? `id ${file.id}` : '',
      file.version ?? 'version unknown',
      file.enabled ? '' : 'DISABLED',
      file.side === 'client' ? 'CLIENT ONLY' : '',
      file.update ? `update available: ${file.update.number}` : '',
      file.source === 'modrinth' && file.project ? `modrinth ${file.project}` : '',
      file.needs.length > 0 ? `needs ${file.needs.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' | '),
  )
  return [
    ...rows,
    ...missing.map(({ id, by }) => `MISSING DEPENDENCY: ${by} needs ${id}`),
    ...doubles.map((paths) => `TWICE THE SAME: ${paths.join(', ')}`),
  ].join('\n')
}

export async function freshContent({ get, ask }: Pick<Hands, 'get' | 'ask'>): Promise<ContentState> {
  const known = await get<ContentState>('content')
  if (known.files.length === 0 || (known.checkedAt ?? 0) > Date.now() - CHECK_LASTS) return known
  let timer: NodeJS.Timeout | undefined
  const late = new Promise((done) => (timer = setTimeout(done, CHECK_WAIT)))
  await Promise.race([ask('content/check', {}).catch(() => undefined), late])
  clearTimeout(timer)
  return get<ContentState>('content')
}

const LOOKS: Look[] = [
  {
    name: 'read_console',
    text: 'The console output since the last start, shortened. Chat is left out.',
    schema: {
      type: 'object',
      properties: { search: text('Only lines that contain this text, with their neighbours'), lines: whole('At most this many lines') },
    },
    area: 'console',
    shows: () => m`Liest die Konsole`,
    async run({ get, small, veil }, input) {
      const report = await get<Report>('report')
      veil.learn(namesIn(report.lines))
      const wanted = wordOf(input, 'search').toLowerCase()
      const most = numberOf(input, 'lines', small ? 120 : 320, small ? 200 : 1200)
      if (!wanted) return consoleText(report, small, veil.knows, most) || 'The console is empty.'
      const lines = report.lines.filter((_, index) =>
        report.lines.slice(Math.max(0, index - 2), index + 3).some((line) => line.toLowerCase().includes(wanted)),
      )
      return consoleText({ ...report, lines }, small, veil.knows, most) || 'No line contains this text.'
    },
  },
  {
    name: 'read_crash_report',
    text: 'The newest crash report of the last seven days.',
    schema: { type: 'object', properties: {} },
    area: 'console',
    shows: () => m`Liest den Absturzbericht`,
    async run({ get, small }) {
      const { crash } = await get<Report>('report')
      return crash ? `${crash.file}, ${new Date(crash.at).toISOString()}\n${crashText(crash, small)}` : 'There is no recent crash report.'
    },
  },
  {
    name: 'search_logs',
    text: 'Searches all kept log files, also older ones. Newest lines first.',
    schema: { type: 'object', properties: { text: text('Text to look for, at least two characters') }, required: ['text'] },
    area: 'console',
    shows: (input) => m`Durchsucht die Protokolle nach „${wordOf(input, 'text')}“`,
    async run({ get, small, veil }, input) {
      const { hits, more } = await get<LogHits>(`logs?${query({ q: wordOf(input, 'text') })}`)
      veil.learn(namesIn(hits.map(({ text }) => text)))
      const lines = hits
        .flatMap(({ file, line, text }) => withoutChat([text], veil.knows).map((clean) => `${file}:${line}: ${clean}`))
        .slice(0, small ? 40 : 150)
      return lines.length > 0 ? `${lines.join('\n')}${more ? '\n… and more' : ''}` : 'Nothing found.'
    },
  },
  {
    name: 'list_files',
    text: 'The files and folders in one folder of the server.',
    schema: { type: 'object', properties: { path: text('Folder, empty for the main folder') } },
    area: 'files',
    shows: (input) => m`Sieht in ${cleanPath(wordOf(input, 'path')) || '/'} nach`,
    async run({ get }, input) {
      const entries = await get<FileEntry[]>(`files?${query({ path: cleanPath(wordOf(input, 'path')) })}`)
      const rows = entries
        .slice(0, 400)
        .map(({ name, folder, size, changedAt }) =>
          folder ? `${name}/` : `${name} | ${size} bytes | ${new Date(changedAt).toISOString().slice(0, 16)}`,
        )
      return rows.join('\n') || 'This folder is empty.'
    },
  },
  {
    name: 'read_file',
    text: 'A text file of the server, for example a configuration file. Secrets are replaced by [removed].',
    schema: {
      type: 'object',
      properties: {
        path: text('Path inside the server folder'),
        from: whole('First line, 1 if left out'),
        lines: whole('Number of lines'),
      },
      required: ['path'],
    },
    area: 'files',
    shows: (input) => m`Öffnet ${cleanPath(wordOf(input, 'path'))}`,
    async run({ get, small, veil }, input) {
      const path = cleanPath(wordOf(input, 'path'))
      if (SEALED.test(path)) throw new Hint('Headland does not hand out this file, because it only holds a secret.')
      const { text: content } = await get<FileContent>(`files/text?${query({ path })}`)
      const raw = content.split('\n')
      veil.learn(namesIn(raw))
      const quiet = LOGS.test(path) ? withoutChat(raw, veil.knows) : withoutLoggedChat(raw, veil.knows)
      const from = numberOf(input, 'from', 1, quiet.length) - 1
      const until = from + numberOf(input, 'lines', small ? 150 : 800, 4000)
      const read = quiet.slice(0, until).map((line) => line.slice(0, MOST_FILE))
      const part = veil.hide(read.join('\n')).split('\n').slice(from)
      const shown = part.join('\n').slice(0, small ? 12_000 : MOST_FILE)
      return `Lines ${from + 1} to ${from + part.length} of ${quiet.length}\n${shown}`
    },
  },
  {
    name: 'list_content',
    text: 'All installed mods or plugins with version, available updates, missing dependencies and duplicates.',
    schema: { type: 'object', properties: {} },
    area: 'content',
    shows: () => m`Sieht die Mods und Plugins durch`,
    run: async (hands) => describeContent(await freshContent(hands)) || 'Nothing is installed.',
  },
  {
    name: 'search_modrinth',
    text: 'Searches Modrinth for mods or plugins that fit the software and version of this server.',
    schema: { type: 'object', properties: { query: text('Name or id of the mod or plugin') }, required: ['query'] },
    area: 'content',
    outside: true,
    shows: (input) => m`Sucht bei Modrinth nach „${wordOf(input, 'query')}“`,
    async run({ get, look }, input) {
      const { software, version } = await get<ServerDetail>('')
      const kind = SOFTWARE_INFO[software].content
      if (!kind) throw new Hint('This server software does not load mods or plugins.')
      const { hits } = await look<Hits>(`market?${query({ kind, ...fitting(software, version), q: wordOf(input, 'query').slice(0, 100) })}`)
      const rows = hits.slice(0, 12).map(({ id, slug, title, text, side }) => `${id} | ${title} (${slug}) | ${side} | ${text}`)
      return rows.join('\n') || 'Nothing on Modrinth fits this software and version.'
    },
  },
  {
    name: 'list_releases',
    text: 'The releases of a Modrinth project that fit the software and version of this server, newest first.',
    schema: { type: 'object', properties: { project: text('Modrinth project id') }, required: ['project'] },
    area: 'content',
    outside: true,
    shows: (input) => m`Vergleicht die Versionen von ${wordOf(input, 'project')}`,
    async run({ get, look }, input) {
      const { software, version } = await get<ServerDetail>('')
      const releases = await look<Release[]>(
        `market/modrinth/${encodeURIComponent(wordOf(input, 'project'))}/releases?${query(fitting(software, version))}`,
      )
      const rows = releases
        .slice(0, 20)
        .map(({ id, number, channel, publishedAt, gameVersions }) =>
          [id, number, channel, new Date(publishedAt).toISOString().slice(0, 10), gameVersions.slice(-6).join(' ')].join(' | '),
        )
      return rows.join('\n') || 'No release fits this software and version.'
    },
  },
  {
    name: 'read_settings',
    text: 'Memory, Java, JVM flags, server.properties and game rules of this server.',
    schema: { type: 'object', properties: {} },
    area: 'settings',
    shows: () => m`Liest die Einstellungen`,
    async run({ get }) {
      const [{ settings, installed }, properties, rules] = await Promise.all([
        get<ServerDetail>(''),
        get<Record<string, string>>('properties'),
        get<GameRules>('rules').catch((): GameRules => ({ rules: [], savedAt: null })),
      ])
      const { memory, cpus, java, profile, flags, autostart, crash, sleep } = settings
      return [
        `memory ${memory} MB, cpus ${cpus || 'no limit'}, java ${java ?? `auto (${installed.java})`}, collector profile ${profile}`,
        `extra JVM flags: ${flags || 'none'}`,
        `autostart ${autostart}, after a crash: ${crash}, sleeps after ${sleep || 'never'} minutes without players`,
        '',
        'server.properties',
        ...Object.entries(properties).map(([key, value]) => `${key}=${value}`),
        '',
        'game rules',
        ...rules.rules.map(({ name, value }) => `${name} = ${value ?? 'unknown'}`),
      ].join('\n')
    },
  },
  {
    name: 'read_performance',
    text: 'Tick times, CPU and memory of the last 24 hours, what slows the server down and the suggestions of Headland.',
    schema: { type: 'object', properties: {} },
    area: null,
    shows: () => m`Sieht sich die Leistung an`,
    async run({ get, access }) {
      const [samples, brakes, advice] = await Promise.all([
        get<Sample[]>('history?minutes=1440'),
        may(access, 'settings') ? get<Brakes | null>('brakes').catch(() => null) : null,
        may(access, 'settings') ? get<Advice[]>('advice').catch((): Advice[] => []) : [],
      ])
      const ticks = samples.flatMap(({ tick }) => (tick === null ? [] : [tick])).sort((one, other) => one - other)
      const at = (share: number) => ticks[Math.min(ticks.length - 1, Math.floor(ticks.length * share))]?.toFixed(1)
      const highest = (key: 'cpu' | 'used' | 'players') => Math.max(0, ...samples.map((sample) => sample[key]))
      return [
        ticks.length > 0
          ? `tick time: median ${at(0.5)} ms, 95 percent below ${at(0.95)} ms, longest ${at(1)} ms (50 ms is the limit)`
          : '',
        samples.length > 0
          ? `highest CPU ${Math.round(highest('cpu'))} % (100 % is one core), highest memory ${Math.round(highest('used') / 1024 ** 2)} MB, most players ${highest('players')}`
          : 'No measurements yet.',
        ...(brakes
          ? [
              `last measurement of what slows the server down, ${new Date(brakes.at).toISOString()}:`,
              ...brakes.parts.slice(0, 15).map(({ name, area, share }) => `${(share * 100).toFixed(1)} % ${name || area}`),
            ]
          : []),
        ...advice.map(({ title, text }) => `suggestion of Headland: ${say(title)}: ${say(text)}`),
      ]
        .filter(Boolean)
        .join('\n')
    },
  },
]

export const toolsFor = (access: Access): Tool[] => [
  ...LOOKS.filter(({ area }) => area === null || may(access, area)).map(({ name, text, schema }) => ({ name, text, schema })),
  PLAN,
]
const withPath = (name: string, path: string) => (name === path.split('/').at(-1) ? name : `${name} (${path})`)
const unixLines = (text: string) => text.replaceAll('\r\n', '\n')
export const lookOf = (name: string) => LOOKS.find((entry) => entry.name === name) ?? null

function part(content: string, start: number, length: number, around = AROUND): string {
  const before = content.slice(0, start).split('\n')
  const lines = content.split('\n')
  const first = before.length - 1
  const last = first + content.slice(start, start + length).split('\n').length - 1
  return lines.slice(Math.max(0, first - around), last + around + 1).join('\n')
}

interface Swapped {
  text: string
  before: string
  after: string
}

export function swap(content: string, find: string, replace: string, around = AROUND): Swapped | null {
  const at = content.indexOf(find)
  if (at < 0 || content.indexOf(find, at + 1) >= 0) return null
  const next = content.slice(0, at) + replace + content.slice(at + find.length)
  return { text: next, before: part(content, at, find.length, around), after: part(next, at, replace.length, around) }
}

export async function planFrom(hands: Hands, input: Input): Promise<PlanWish> {
  const { get, ask, look, access, veil } = hands
  const wishes = Array.isArray(input.steps) ? (input.steps as StepWish[]) : []
  if (wishes.length === 0) throw new Hint('A fix needs at least one step.')
  if (wishes.length > 25) throw new Hint('That are too many steps. Propose at most 25 at a time.')
  const detail = await get<ServerDetail>('')
  const drafts = new Map<string, string>()
  let version = detail.version
  let content: ContentState | null = null
  const contentAt = async (path: string): Promise<ContentFile> => {
    content ??= await get<ContentState>('content')
    const file = content.files.find((entry) => entry.path === path)
    if (!file) throw new Hint(`There is no mod or plugin at ${path}. Use the exact path from list_content.`)
    return file
  }
  const fileAt = async (path: string) => {
    if (!path || SEALED.test(path)) throw new Hint(`Headland does not change ${path || 'this path'}.`)
    const known = drafts.get(path)
    if (known !== undefined) return known
    const found = await get<FileContent>(`files/text?${query({ path })}`).catch((error: unknown) => {
      if (error instanceof Refusal && error.status === 404) return null
      throw error
    })
    return found?.text ?? null
  }

  const read = async (wish: StepWish): Promise<Order> => {
    const word = (key: keyof StepWish) => veil.show(String(wish[key] ?? '')).trim()
    const only = (change: AiChange): Order => ({ change, find: '', replace: '' })
    if (Object.values(wish).some((value) => typeof value === 'string' && COVERED.test(value)))
      throw new Hint('This touches a hidden value. Choose a piece of text without it.')
    const path = cleanPath(word('path'))
    switch (wish.kind) {
      case 'set_memory': {
        const memory = Number(word('value'))
        if (!Number.isInteger(memory) || memory < 1024 || memory > 512 * 1024) throw new Hint('value must be megabytes, at least 1024.')
        return only({ kind: 'memory', memory, before: detail.settings.memory })
      }
      case 'set_java': {
        const java = word('value') === 'auto' ? null : Number(word('value'))
        if (java !== null && !(JAVA_VERSIONS as readonly number[]).includes(java))
          throw new Hint(`Java must be one of ${JAVA_VERSIONS.join(', ')} or auto.`)
        return only({ kind: 'java', java, before: detail.settings.java })
      }
      case 'set_jvm_flags': {
        const read = settingsInput.shape.flags.safeParse(word('value'))
        if (!read.success) throw new Hint('Headland sets memory, collector and jar itself. Every other flag begins with a dash.')
        return only({ kind: 'flags', flags: read.data, before: detail.settings.flags })
      }
      case 'set_property': {
        const key = word('key')
        if (!/^[\w.-]{1,80}$/.test(key)) throw new Hint('key must be the name of an entry in server.properties.')
        if ((MANAGED as readonly string[]).includes(key)) throw new Hint(`Headland manages ${key} itself.`)
        const properties = await get<Record<string, string>>('properties')
        const value = veil.show(String(wish.value ?? ''))
        if (!propertiesInput.safeParse({ [key]: value }).success) throw new Hint('value is too long.')
        return only({ kind: 'property', key, value, before: properties[key] ?? null })
      }
      case 'set_game_rule': {
        const { rules } = await get<GameRules>('rules')
        const plain = (name: string) => name.replace(/^minecraft:/, '')
        const rule = rules.find(({ name }) => plain(name) === plain(word('key')))
        if (!rule) throw new Hint(`This version has no game rule ${word('key')}.`)
        const value = word('value')
        if (!/^(?:true|false|-?\d+)$/.test(value)) throw new Hint('value must be true, false or a whole number.')
        return only({ kind: 'rule', key: rule.name, value, before: rule.value })
      }
      case 'edit_file': {
        const before = await fileAt(path)
        if (before === null) throw new Hint(`${path} does not exist. Look with list_files, or use create_file.`)
        const find = unixLines(veil.show(String(wish.find ?? '')))
        const replace = unixLines(veil.show(String(wish.replace ?? '')))
        const done = find ? swap(unixLines(before), find, replace) : null
        if (!done) throw new Hint(`find must occur exactly once in ${path}. Read the file again and copy the text literally.`)
        drafts.set(path, done.text)
        return { change: { kind: 'edit', path, before: done.before, after: done.after, fresh: false }, find, replace }
      }
      case 'create_file': {
        if ((await fileAt(path)) !== null) throw new Hint(`${path} exists already. Use edit_file.`)
        const value = unixLines(veil.show(String(wish.value ?? '')))
        if (value.length > MOST_FRESH) throw new Hint(`This file is too long. At most ${MOST_FRESH} characters fit.`)
        drafts.set(path, value)
        return { change: { kind: 'edit', path, before: '', after: value, fresh: true }, find: '', replace: value }
      }
      case 'rename_file': {
        const name = word('name')
        if (!path || !name || /[/\\]/.test(name)) throw new Hint('path and name are needed. name is only the file name.')
        const folder = path.split('/').slice(0, -1).join('/')
        if (SEALED.test(path) || SEALED.test(name)) throw new Hint(`Headland does not change ${path}, because it only holds a secret.`)
        const entries = await get<FileEntry[]>(`files?${query({ path: folder })}`)
        if (!entries.some((entry) => entry.name === path.split('/').at(-1))) throw new Hint(`${path} does not exist.`)
        return only({ kind: 'rename', path, name })
      }
      case 'enable_content':
      case 'disable_content': {
        const file = await contentAt(path)
        const on = wish.kind === 'enable_content'
        if (file.enabled === on) throw new Hint(`${path} is already ${on ? 'enabled' : 'disabled'}.`)
        return only({ kind: 'toggle', path, name: withPath(file.name, path), on })
      }
      case 'remove_content':
        return only({ kind: 'remove', path, name: withPath((await contentAt(path)).name, path) })
      case 'update_content': {
        const file = await contentAt(path)
        if (!file.update) throw new Hint(`Headland knows no update for ${path}. Try list_releases and install_content.`)
        return only({ kind: 'update', path, name: withPath(file.name, path), from: file.version, to: file.update.number })
      }
      case 'install_content': {
        const project = word('project')
        const place = `market/modrinth/${encodeURIComponent(project)}`
        const hit = await look<Hit>(place).catch(() => {
          throw new Hint(`Modrinth has no project ${project}. Use the id from search_modrinth.`)
        })
        const release =
          word('release') || newestOf(await look<Release[]>(`${place}/releases?${query(fitting(detail.software, version))}`))?.id
        if (!release) throw new Hint(`Nothing of ${project} fits this server.`)
        const { files, unsolved } = await ask<InstallPreview>('content/preview', { source: 'modrinth', project, release })
        const [main, ...needed] = files
        if (!main) throw new Hint(`Nothing of ${project} fits this server.`)
        if (main.page !== hit.page) throw new Hint(`Release ${release} does not belong to ${project}. Use an id from list_releases.`)
        if (unsolved.length > 0) throw new Hint(`These dependencies of ${project} cannot be solved: ${unsolved.join(', ')}.`)
        return only({
          kind: 'install',
          project,
          release,
          name: `${hit.title} (${hit.slug})`,
          number: [main.number, ...needed.map(({ title, number }) => `${title} ${number}`)].join(' + '),
        })
      }
      case 'change_version': {
        const wanted = word('version') || detail.version
        if (wanted !== detail.version && !atLeast(wanted, detail.version))
          throw new Hint('Going back to an older Minecraft version destroys the world. Headland does not do this.')
        version = wanted
        return only({
          kind: 'software',
          version,
          loader: word('loader') || null,
          before: [detail.version, detail.loader].filter(Boolean).join(' '),
        })
      }
      case 'run_command': {
        const command = word('value').replace(/^[/\s]+/, '')
        if (/[\r\n]/.test(command) || !commandInput.safeParse({ text: command }).success)
          throw new Hint('value must be exactly one command of at most 500 characters.')
        return only({ kind: 'command', text: command })
      }
      default:
        throw new Hint(`kind must be one of ${Object.keys(STEP_KINDS).join(', ')}.`)
    }
  }

  const orders: Order[] = []
  for (const [index, wish] of wishes.entries()) {
    try {
      const order = await read(wish)
      if (!may(access, AREA_OF[order.change.kind]))
        throw new Hint('The person is not allowed to do this here. Tell them what to ask the administrator for.')
      orders.push(order)
    } catch (error) {
      throw new Hint(`Step ${index + 1} does not work: ${error instanceof Hint ? error.message : say(textOf(error))}`)
    }
  }
  const restart = input.restart === true
  if (restart && !may(access, 'power')) throw new Hint('The person is not allowed to start or stop this server.')
  return { title: veil.show(wordOf(input, 'title')), reason: veil.show(wordOf(input, 'reason')), orders, restart }
}
