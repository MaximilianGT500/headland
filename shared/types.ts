import type { ContentKind, JvmProfile, Software } from './software.ts'
import type { GateRules } from './gate.ts'
import type { Kit, Scores } from './gifts.ts'
import type { Item } from './items.ts'
import type { Brand, Look } from './look.ts'
import type { PublicPage } from './meeting.ts'
import type { Announcement, ChatReply, Macro, Poll, Reward } from './stage.ts'
import type { Access, Area, Quota, Right } from './rights.ts'
import { m, type Language, type Text } from './speech.ts'

export type Level = 'view' | 'moderate' | 'manage'
export type Tone = 'ok' | 'wait' | 'fail' | 'off'

export const LEVELS: Record<Level, { title: Text; hint: Text }> = {
  view: { title: m`Zuschauen`, hint: m`Sieht Zustand, Spieler, Karte und Messwerte` },
  moderate: { title: m`Moderieren`, hint: m`Startet und stoppt, kümmert sich um Spieler` },
  manage: { title: m`Verwalten`, hint: m`Darf alles, außer den Server löschen` },
}

export const LEVEL_ORDER: Record<Level, number> = { view: 0, moderate: 1, manage: 2 }

export type ServerState =
  'installing' | 'broken' | 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed' | 'sleeping' | 'closed' | 'moving' | 'away'

export const SERVER_STATE: Record<ServerState, { title: Text; tone: Tone }> = {
  installing: { title: m`Wird eingerichtet`, tone: 'wait' },
  broken: { title: m`Nicht eingerichtet`, tone: 'fail' },
  stopped: { title: m`Gestoppt`, tone: 'off' },
  starting: { title: m`Startet`, tone: 'wait' },
  running: { title: m`Läuft`, tone: 'ok' },
  stopping: { title: m`Stoppt`, tone: 'wait' },
  crashed: { title: m`Abgestürzt`, tone: 'fail' },
  sleeping: { title: m`Schläft`, tone: 'off' },
  closed: { title: m`Wartung`, tone: 'wait' },
  moving: { title: m`Zieht um`, tone: 'wait' },
  away: { title: m`Nicht erreichbar`, tone: 'fail' },
}

export type PowerAction = 'start' | 'stop' | 'restart' | 'kill'

export interface Me {
  id: string
  name: string
  admin: boolean
  rights: Right[]
  every: Level | null
  role: string | null
  quota: Quota | null
  twoFactor: boolean
  password: boolean
  owes: boolean
  language: Language | null
  look: Look | null
}

export interface Session {
  setUp: boolean
  me: Me | null
  language: Language
  brand: Brand
  notices: PublicNotice[]
  entries: Entry[]
  said: Text | null
}

export const ENTRY_KINDS = ['discord', 'github', 'google', 'oidc'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

export interface Entry {
  kind: EntryKind
  title: string
}

export interface EntrySettings extends Entry {
  issuer: string
  client: string
  join: boolean
  role: string | null
  quota: Quota | null
}

export interface Bond {
  entry: EntryKind
  name: string
  createdAt: number
  usedAt: number | null
}

export interface Passkey {
  id: string
  name: string
  createdAt: number
  usedAt: number | null
}

export type NoticePlace = 'panel' | 'door' | 'status'

export interface PublicNotice {
  id: string
  tone: Tone
  title: string
  text: string
}

export interface BoardNotice extends PublicNotice {
  places: NoticePlace[]
  from: number | null
  until: number | null
}

export type Held = 'locked' | 'paused'

export interface Server {
  id: string
  name: string
  software: Software
  version: string
  loader: string | null
  state: ServerState
  port: number
  memory: number
  group: string | null
  level: Level
  areas: Area[]
  owner: boolean
  held: Held | null
  online: string[]
  slots: number
  cpu: number | null
  used: number | null
  tick: number | null
  startedAt: number | null
  proxy: string | null
  pack: string | null
  task: Text | null
  node: { id: string; name: string } | null
  address: string
  listed: Listing
  page: string | null
  generating: Generating | null
}

export const doorOf = ({ address, port, proxy }: Pick<Server, 'address' | 'port' | 'proxy'>) =>
  proxy || !address ? '' : port === 25565 ? address : `${address}:${port}`

export type Realm = 'overworld' | 'the_nether' | 'the_end'

export interface Generating {
  state: 'preparing' | 'running' | 'paused' | 'done' | 'failed'
  world: string
  chunks: number
  share: number
  left: number | null
  rate: number | null
  note: Text | null
}

export interface GenerateInfo {
  installed: boolean
  needs: 'nothing' | 'start' | 'restart'
}

export type Listing = 'no' | 'count' | 'names'

export interface PublicServer {
  id: string
  name: string
  software: string
  state: ServerState
  online: number
  slots: number
  players: string[] | null
  address: string
  page: string | null
}

export type CrashRule = 'stay' | 'once' | 'always'

export interface ExtraPort {
  port: number
  protocol: 'tcp' | 'udp'
  note: string
}
export const bedrockPortOf = ({ extraPorts }: { extraPorts: ExtraPort[] }): number | null =>
  extraPorts.find(({ protocol, note }) => protocol === 'udp' && /bedrock/i.test(note))?.port ?? null

export interface PlayerButton {
  label: string
  command: string
}

export interface ServerSettings {
  name: string
  group: string | null
  port: number
  extraPorts: ExtraPort[]
  memory: number
  cpus: number
  cores: string
  java: number | null
  profile: JvmProfile
  flags: string
  autostart: boolean
  crash: CrashRule
  sleep: number
  autoUpdate: boolean
  backupOnStop: boolean
  keepLast: number
  keepDaily: number
  keepWeekly: number
  skipInBackup: string
  buttons: PlayerButton[]
  listed: Listing
  note: string
  macros: Macro[]
  replies: ChatReply[]
  rewards: Reward[]
  kits: Kit[]
  scores: Scores
  post: boolean
  page: PublicPage
  gate: GateRules
}

export interface Installed {
  build: string | null
  java: number
  neededJava: number
  heap: number
  command: string
  createdAt: number
}

export interface ServerDetail extends Server {
  settings: ServerSettings
  installed: Installed
  packInfo: PackInfo | null
  problem: Problem | null
}

export interface Problem {
  title: Text
  text: Text
  line: string | null
  fix: Fix | null
  at: number
}

export interface Verdict {
  at: number
  kind: 'culprits' | 'clean' | 'bare' | 'updates'
  files: { path: string; name: string; number: string | null; group: number; problem: Pick<Problem, 'title' | 'text' | 'line'> }[]
  rest: number
  solved: boolean
  runs: number
  seconds: number
}

export type Fix =
  | { kind: 'java'; java: number; label: Text }
  | { kind: 'memory'; memory: number; label: Text }
  | { kind: 'port'; port: number; label: Text }
  | { kind: 'disable'; path: string; label: Text }
  | { kind: 'install'; query: string; label: Text }

export interface Plan {
  settings: Omit<ServerSettings, 'name' | 'group' | 'port' | 'extraPorts' | 'memory' | 'listed' | 'note'>
  properties: Record<string, string>
  content: { source: Source; project: string; title: string }[]
  tasks: TaskInput[]
}

export interface TemplateSource {
  software: Software
  version: string | null
  memory: number
  plan: Plan
}

export interface Template extends TemplateSource {
  id: string
  name: string
  text: string
  createdAt: number
}

export interface NewServer {
  template?: string | undefined
  plan?: Plan | undefined
  node?: string | null | undefined
  name: string
  software: Software
  version: string
  loader?: string | undefined
  memory: number
  port: number
  eula: boolean
  start: boolean
  whitelist: boolean
  seed?: string | undefined
  pack?: PackChoice | undefined
  upload?: string | undefined
  import?: boolean | undefined
}

export interface GameVersion {
  id: string
  stable: boolean
  java: number | null
}

export interface LoaderVersion {
  id: string
  stable: boolean
  note: Text | null
}

export type Source = 'modrinth' | 'curseforge'

export const SOURCE_TITLE: Record<Source, string> = { modrinth: 'Modrinth', curseforge: 'CurseForge' }

export type MarketKind = 'mod' | 'plugin' | 'modpack' | 'datapack'

export interface Hit {
  source: Source
  id: string
  slug: string
  title: string
  text: string
  author: string
  downloads: number
  updatedAt: number
  icon: boolean
  page: string
  side: Side
}

export interface Hits {
  hits: Hit[]
  total: number
}

export type Side = 'both' | 'server' | 'client' | 'unknown'

export const SIDE_TITLE: Record<Side, Text> = {
  both: m`Server und Client`,
  server: m`Nur Server`,
  client: m`Nur Client`,
  unknown: m`Unbekannt`,
}

export interface Release {
  id: string
  name: string
  number: string
  channel: 'release' | 'beta' | 'alpha'
  publishedAt: number
  gameVersions: string[]
  loaders: string[]
  size: number
  blocked: boolean
}

export interface PackChoice {
  source: Source
  project: string
  release: string
}

export interface PackInfo {
  source: Source | 'file'
  project: string | null
  release: string | null
  title: string
  number: string
  installedAt: number
  mods: number
}

export interface PackUpdate {
  release: Release
  added: string[]
  removed: string[]
  changed: string[]
}

export interface ContentFile {
  path: string
  file: string
  name: string
  id: string | null
  version: string | null
  text: string | null
  enabled: boolean
  size: number
  kind: ContentKind | 'datapack'
  source: Source | null
  project: string | null
  side: Side
  page: string | null
  icon: boolean
  update: { release: string; number: string } | null
  needs: string[]
}

export interface VoiceState {
  version: string | null
  port: number
  open: boolean
  file: string | null
}

export interface ConfigFile {
  path: string
  size: number
  changedAt: number
}

export interface ContentState {
  files: ContentFile[]
  missing: { id: string; by: string }[]
  doubles: string[][]
  checkedAt: number | null
}

export interface World {
  name: string
  active: boolean
  size: number
  playedAt: number | null
  version: string | null
  seed: string | null
  days: number | null
  hardcore: boolean
  dimensions: Dimension[]
  datapacks: Datapack[]
}

export interface Dimension {
  id: string
  title: Text
  size: number
  regions: number
}

export interface Datapack {
  file: string
  text: string | null
  enabled: boolean
  size: number
}

export interface NewWorld {
  name: string
  seed: string
  type: 'normal' | 'flat' | 'large_biomes' | 'amplified'
  hardcore: boolean
  structures: boolean
}

export interface MapInfo {
  world: string
  drawing: string
  dimensions: { id: string; title: Text; regions: [x: number, z: number, changedAt: number][]; border: Border | null }[]
  spawn: [x: number, z: number]
  supported: boolean
  finds: boolean
  time: number | null
  slime: { seed: string; salt: string } | null
  players: { name: string; uuid: string; x: number; y: number; z: number; dimension: string; online: boolean }[]
}

export interface Feats {
  people: { uuid: string; name: string; done: number }[]
  reached: Record<string, { count: number; by: { uuid: string; at: number | null }[] }>
}

export type RemarkKind = 'note' | 'warn' | 'kick' | 'ban' | 'unban'
export interface Remark {
  id: string
  kind: RemarkKind
  text: string
  by: string
  at: number
  until: number | null
}

export interface Words {
  version: string
  item: Record<string, string>
  block: Record<string, string>
  placed: string[]
  entity: Record<string, string>
  biome: Record<string, string>
  effect: Record<string, string>
  enchantment: Record<string, string>
  brew: Record<string, string>
  wear: Record<string, number>
  advancement: Record<string, [title: string, text: string, picture: string]>
}

export interface Border {
  x: number
  z: number
  size: number
}

export interface PastMoment {
  id: string
  at: number
  note: Text
  regions: [x: number, z: number, key: string][]
}

export interface Found {
  x: number
  y: number | null
  z: number
  far: number
}

export interface PlaceInput {
  title: string
  color: string
  world: string
  dimension: string
  x: number
  y: number | null
  z: number
}

export interface Place extends PlaceInput {
  id: string
  by: string
  at: number
}

export interface Spot {
  kind: 'death' | 'home'
  name: string
  uuid: string
  dimension: string
  x: number
  y: number
  z: number
}

export interface PlacesState {
  places: Place[]
  spots: Spot[]
}

export interface PollsState {
  now: Poll | null
  past: Poll[]
}

export interface Rhythm {
  weeks: number
  grid: number[][]
  most: { day: number; hour: number; players: number } | null
  least: { day: number; hour: number } | null
}

export interface Review {
  year: number
  years: number[]
  hours: number
  people: number
  fresh: number
  visits: number
  days: number
  months: number[]
  longest: { name: string; uuid: string; seconds: number; at: number } | null
  busiest: { day: string; hours: number; people: number } | null
  crowd: { count: number; at: number } | null
  streak: { name: string; uuid: string; days: number } | null
  top: { name: string; uuid: string; seconds: number }[]
  ever: { label: Text; value: Text }[]
}

export interface ReadyFile {
  path: string
  name: string
  number: string | null
  page: string | null
  state: 'ready' | 'missing' | 'unknown'
}

export interface TrimResult {
  chunks: number
  dropped: number
  before: number
  after: number
}

export interface Player {
  uuid: string
  name: string
  online: boolean
  firstAt: number | null
  lastAt: number | null
  seconds: number
  op: boolean
  whitelisted: boolean
  banned: Text | null
  bedrock: boolean
}

export interface PlayersState {
  players: Player[]
  whitelist: boolean
  online: boolean
  bannedIps: { ip: string; reason: Text }[]
}

export interface PicturesState {
  on: boolean
  stamp: string | null
  version: string | null
  busy: boolean
  problem: Text | null
}

export interface PlayerProfile {
  uuid: string
  name: string
  ip: string | null
  mode: Text | null
  health: number | null
  food: number | null
  xp: number | null
  place: { x: number; y: number; z: number; dimension: string } | null
  savedAt: number | null
  inventory: Item[]
  chest: Item[]
  stats: { label: Text; value: Text }[]
  mined: { id: string; ore: Text; count: number; per: number; limit: number; odd: boolean }[]
  visits: { joinedAt: number; leftAt: number | null }[]
}

export type PlayerAction = 'kick' | 'ban' | 'unban' | 'op' | 'deop' | 'allow' | 'disallow' | 'banIp' | 'unbanIp'

export type EventKind = 'join' | 'leave' | 'chat' | 'death' | 'advancement' | 'command' | 'start' | 'stop' | 'crash'

export const EVENT_TITLE: Record<EventKind, Text> = {
  join: m`Beitritt`,
  leave: m`Verlassen`,
  chat: m`Chat`,
  death: m`Tod`,
  advancement: m`Fortschritt`,
  command: m`Befehl`,
  start: m`Start`,
  stop: m`Stopp`,
  crash: m`Absturz`,
}

export interface GameEvent {
  id: number
  at: number
  kind: EventKind
  player: string | null
  text: Text
}

export interface FileEntry {
  name: string
  folder: boolean
  size: number
  changedAt: number
  text: boolean
}

export interface FileContent {
  path: string
  text: string
  size: number
  changedAt: number
}

export interface Backup {
  id: string
  at: number
  note: Text
  reason: BackupReason
  size: number
  added: number
  files: number
  kept: boolean
  checkedAt: number | null
  damaged: boolean
  awayAt: number | null
}

export type BackupReason = 'manual' | 'task' | 'stop' | 'update' | 'restore' | 'trim' | 'switch'

export const BACKUP_REASON: Record<BackupReason, Text> = {
  manual: m`Von Hand`,
  task: m`Aufgabe`,
  stop: m`Beim Stoppen`,
  update: m`Vor einem Update`,
  restore: m`Vor dem Wiederherstellen`,
  trim: m`Vor dem Verkleinern`,
  switch: m`Vor dem Wechsel`,
}

export interface LogHits {
  hits: { file: string; line: number; text: string }[]
  files: number
  more: boolean
}

export interface Report {
  lines: string[]
  crash: { file: string; at: number; text: string } | null
  machine: { memory: number; reserved: number; cpus: number } | null
}

export interface ResourcePack {
  size: number
  sha1: string
  url: string
}

export interface Ranking {
  title: Text
  rows: { uuid: string; name: string; value: Text }[]
}

export interface Version {
  backup: string
  at: number
  changedAt: number
  size: number
}

export interface BackupsState {
  backups: Backup[]
  stored: number
  away: AwayState
}

export interface AwayState {
  on: boolean
  busy: boolean
  problem: Text | null
}

export interface DepotInfo {
  kind: 's3' | 'sftp'
  address: string
  port: number
  region: string
  bucket: string
  folder: string
  user: string
  print: string
  sealed: boolean
}

export interface DepotServer {
  id: string
  name: string
  software: Software
  version: string
  backups: number
  last: number
  here: boolean
}

export type Trigger =
  { kind: 'cron'; cron: string } | { kind: 'every'; minutes: number } | { kind: 'event'; event: TaskEvent; minutes: number }

export type TaskEvent = 'start' | 'stop' | 'crash' | 'join' | 'leave' | 'empty' | 'lag'

export const TASK_EVENT: Record<TaskEvent, { title: Text; minutes: Text | null }> = {
  start: { title: m`Server ist gestartet`, minutes: null },
  stop: { title: m`Server ist gestoppt`, minutes: null },
  crash: { title: m`Server ist abgestürzt`, minutes: null },
  join: { title: m`Jemand kommt`, minutes: null },
  leave: { title: m`Jemand geht`, minutes: null },
  empty: { title: m`Niemand ist da`, minutes: m`Seit so vielen Minuten` },
  lag: { title: m`Server ruckelt`, minutes: m`Seit so vielen Minuten` },
}

export type Step =
  | { kind: 'command'; text: string }
  | { kind: 'say'; text: string }
  | { kind: 'wait'; seconds: number }
  | { kind: 'backup' }
  | { kind: 'restart'; warn: number }
  | { kind: 'stop'; warn: number }
  | { kind: 'start' }
  | { kind: 'notify'; text: string }
  | { kind: 'update'; careful?: boolean }
  | { kind: 'announce'; announce: Announcement }

export type StepKind = Step['kind']

export const STEP_TITLE: Record<StepKind, Text> = {
  command: m`Befehl ausführen`,
  say: m`Spielern schreiben`,
  wait: m`Warten`,
  backup: m`Backup anlegen`,
  restart: m`Neu starten`,
  stop: m`Stoppen`,
  start: m`Starten`,
  notify: m`Benachrichtigen`,
  update: m`Mods und Plugins aktualisieren`,
  announce: m`Ansage machen`,
}

export interface Task {
  id: string
  name: string
  on: boolean
  trigger: Trigger
  steps: Step[]
  nextAt: number | null
  ranAt: number | null
  result: Text | null
}

export type TaskInput = Pick<Task, 'name' | 'on' | 'trigger' | 'steps'>

export interface Sample {
  at: number
  cpu: number
  used: number
  tick: number | null
  players: number
}

export interface LiveStats {
  at: number
  cpu: number
  used: number
  limit: number
  tick: number | null
  worst: number | null
  heap: number | null
  heapMax: number | null
  pause: number | null
  sent: number
  received: number
}

export interface ConsoleLine {
  seq: number
  text: string
}

export const STOPPED = m`Abgebrochen`

export interface Job {
  id: string
  server: string | null
  title: Text
  state: 'running' | 'done' | 'failed'
  quiet: boolean
  step: Text
  progress: number | null
  startedAt: number
  endedAt: number | null
  error: Text | null
  result: unknown
}

export interface CommandNode {
  n?: Record<string, CommandNode>
  a?: 'player' | 'bool' | 'text'
  x?: true
}

export interface GameRule {
  name: string
  kind: 'bool' | 'number'
  value: string | null
}

export interface GameRules {
  rules: GameRule[]
  savedAt: number | null
}

export interface PackPreview {
  title: string
  number: string
  software: Software
  version: string
  loader: string | null
  mods: number
  size: number
  skipped: number
  blocked: { name: string; page: string | null }[]
}

export interface InstallPreview {
  files: { title: string; number: string; size: number; channel: Release['channel']; blocked: boolean; side: Side; page: string | null }[]
  unsolved: string[]
}

export interface Host {
  cpus: number
  cpu: number | null
  uptime: number
  system: string
  memory: number
  used: number
  reserved: number
  disk: number
  diskUsed: number
  docker: string | null
  problem: Text | null
  address: string | null
}

export interface NodeInfo {
  id: string
  name: string
  address: string
  port: number
  players: string
  place: string
  open: boolean
  paused: boolean
  cap: number
  up: boolean
  problem: Text | null
  version: string | null
  servers: number
  host: Host | null
}

export interface MainNode {
  name: string
  place: string
  open: boolean
  paused: boolean
  cap: number
  alone: boolean
}

export interface MainState extends MainNode {
  version: string
  fixed: boolean
}

export interface HostSample {
  at: number
  cpu: number | null
  used: number | null
  reserved: number | null
}

export interface HostDay {
  day: string
  share: number | null
}

export interface HostPast {
  samples: HostSample[]
  days: HostDay[]
}

export type CheckId =
  'docker' | 'node' | 'version' | 'crashed' | 'disk' | 'memory' | 'backups' | 'depot' | 'hooks' | 'ai' | 'second' | 'https' | 'update'

export interface Check {
  id: CheckId
  key: string
  tone: Tone
  title: Text
  text: Text | null
  to: string | null
}

export interface AdminOverview {
  checks: Check[]
  days: Record<string, HostDay[]>
  people: { all: number; week: number; blocked: number }
  news: { version: string; page: string } | null
}

export interface NodeHello {
  version: string
  host: Host
  hooks: Record<string, Text | null>
}

export interface NodeOrders {
  pictures: boolean
  news: boolean
  name: string
  address: string
  language: Language
  curseforge: string
  hooks: unknown[]
  depot: unknown
}

export interface Overview {
  hosts: Host[]
  servers: Server[]
  events: (GameEvent & { server: string; serverName: string })[]
  days: { day: string; players: number }[]
}

export interface Grant {
  id: string
  level: Level
  areas: Area[]
}

export interface Invite {
  id: string
  admin: boolean
  role: string | null
  quota: Quota | null
  servers: Grant[]
  expiresAt: number
}

export interface User {
  id: string
  name: string
  admin: boolean
  role: string | null
  note: string
  blocked: boolean
  quota: Quota | null
  twoFactor: boolean
  createdAt: number
  seenAt: number | null
  sessions: number
  keys: number
  servers: (Access & { id: string })[]
}

export interface Login {
  id: string
  createdAt: number
  seenAt: number
  ip: string
  agent: string
  own: boolean
}

export const DATABASE_HOST = 'datenbank'
export const DATABASE_PORT = 3306

export interface ServerDatabase {
  name: string
  full: string
  password: string
  size: number | null
  tables: number | null
  createdAt: number
}

export interface DatabasesState {
  host: string
  port: number
  problem: Text | null
  databases: ServerDatabase[]
}

export type BrakeArea =
  'entities' | 'blocks' | 'redstone' | 'spawn' | 'growth' | 'chunks' | 'save' | 'players' | 'functions' | 'commands' | 'tasks' | 'other'

export interface BrakePart {
  area: BrakeArea | null
  name: string
  share: number
  methods: { name: string; share: number }[]
}

export interface Brakes {
  at: number
  seconds: number
  busy: number
  players: number
  tick: number | null
  parts: BrakePart[]
}

export interface DoorKey {
  id: string
  name: string
  kind: string
  print: string
  createdAt: number
  usedAt: number | null
}

export interface Sftp {
  on: boolean
  port: number
  print: string
  problem: Text | null
}

export interface Key {
  id: string
  name: string
  hint: string
  level: Level
  server: string | null
  createdAt: number
  usedAt: number | null
  expiresAt: number | null
}

export interface AuditEntry {
  id: number
  at: number
  user: string
  server: string | null
  serverName: string | null
  action: Text
  detail: Text
  ip: string
}

export type NotifyEvent =
  | 'start'
  | 'stop'
  | 'crash'
  | 'lag'
  | 'join'
  | 'leave'
  | 'newcomer'
  | 'chat'
  | 'death'
  | 'feat'
  | 'request'
  | 'knock'
  | 'gate'
  | 'date'
  | 'backup'
  | 'task'
  | 'update'
  | 'resources'
  | 'node'
  | 'login'
  | 'weekly'

export const NOTIFY_EVENT: Record<NotifyEvent, Text> = {
  start: m`Server gestartet`,
  stop: m`Server gestoppt`,
  crash: m`Server abgestürzt`,
  lag: m`Server ruckelt`,
  join: m`Jemand kommt`,
  leave: m`Jemand geht`,
  newcomer: m`Jemand ist zum ersten Mal da`,
  chat: m`Chat im Spiel`,
  death: m`Jemand stirbt`,
  feat: m`Jemand schafft einen Fortschritt`,
  request: m`Jemand möchte mitspielen`,
  knock: m`Jemand steht vor der Tür, aber nicht auf der Whitelist`,
  gate: m`Whitelist ändert sich von selbst`,
  date: m`Termin steht an`,
  backup: m`Backup fertig oder gescheitert`,
  task: m`Aufgabe gescheitert`,
  update: m`Updates verfügbar`,
  resources: m`CPU, RAM oder Speicherplatz knapp`,
  node: m`Rechner nicht erreichbar`,
  login: m`Anmeldung von einem neuen Gerät`,
  weekly: m`Wochenbericht am Montag`,
}

export const NOTIFY_GROUPS: { title: Text; events: NotifyEvent[] }[] = [
  { title: m`Whitelist`, events: ['request', 'knock', 'gate'] },
  { title: m`Server¦mehrere`, events: ['crash', 'lag', 'start', 'stop', 'resources', 'node'] },
  { title: m`Spieler¦mehrere`, events: ['newcomer', 'join', 'leave', 'chat', 'death', 'feat'] },
  { title: m`Betrieb`, events: ['backup', 'task', 'update', 'login', 'date', 'weekly'] },
]

export interface PushDevice {
  id: string
  agent: string
  events: NotifyEvent[]
  servers: string[]
  quiet: { from: number; to: number } | null
}

export type HookKind = 'discord' | 'telegram' | 'slack' | 'ntfy' | 'json'

export interface Hook {
  id: string
  name: string
  kind: HookKind
  target: string
  board: boolean
  events: NotifyEvent[]
  servers: string[]
  keyed: boolean
  signed: boolean
  lastError: Text | null
}

export interface PanelSettings {
  depot: DepotInfo | null
  sftp: Sftp
  version: string
  address: string
  language: Language
  curseforge: boolean
  second: SecondRule
  news: boolean
  hooks: Hook[]
}

export type SecondRule = 'none' | 'staff' | 'all'

export interface FarMember {
  id: string
  name: string
  address: string
  port: number
  hint: Text | null
  node: string | null
}

export interface Network {
  servers: { id: string; name: string; alias: string; first: boolean; hint: Text | null; node: string | null }[]
  free: { id: string; name: string; node: string | null }[]
}

export interface Advice {
  id: string
  tone: Tone
  title: Text
  text: Text
  apply: Text | null
  source: string | null
}

export interface ErrorBody {
  error: string
  text?: Text
  fields?: Record<string, Text>
}
