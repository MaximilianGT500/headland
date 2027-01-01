import ssh from 'ssh2'
import { z, type ZodError } from 'zod'
import { AI_KINDS } from '../shared/ai.ts'
import { type ContestWish, type Game, GAME_IDS, GAMES, PLACES } from '../shared/contests.ts'
import type { DiscordWish } from '../shared/discord.ts'
import { type DateWish, NO_PAGE, PACK_FOLDERS } from '../shared/meeting.ts'
import { CODE, type GateRules, type KeyWish, NO_GATE, tidyCode } from '../shared/gate.ts'
import { type Gift, LEVELS_OF, MOST_GIVEN, NO_SCORES, SCORE_IDS, TIMES, WEATHERS, type DayTime } from '../shared/gifts.ts'
import { type Announcement, BARS, MOST_COLORS, WAY_IDS } from '../shared/stage.ts'
import { DOOR_IDS, FACE_IDS, FORM_IDS, SCENE_IDS, THEME_IDS } from '../shared/look.ts'
import { AREA_IDS, RIGHT_IDS } from '../shared/rights.ts'
import { JAVA_VERSIONS, SOFTWARE } from '../shared/software.ts'
import { LANGUAGE_IDS, m, packText, unpackText, type Text } from '../shared/speech.ts'
import {
  ENTRY_KINDS,
  type FarMember,
  NOTIFY_EVENT,
  type NotifyEvent,
  type Plan,
  type ServerSettings,
  type TaskInput,
} from '../shared/types.ts'
import { parseCron } from './cron.ts'
import { textOf } from './errors.ts'
import { splitFlags } from './runtime.ts'

function explain(issue: z.core.$ZodRawIssue): Text {
  switch (issue.code) {
    case 'invalid_type':
      return issue.input === undefined || issue.input === null || issue.input === '' ? m`Hier fehlt etwas` : m`Das hat das falsche Format`
    case 'invalid_value':
      return m`Erlaubt sind nur diese Werte: ${{ list: issue.values.map(String) }}`
    case 'too_small':
      return issue.origin === 'number' ? m`Der kleinste erlaubte Wert ist ${Number(issue.minimum)}` : m`Hier fehlt etwas`
    case 'too_big':
      return issue.origin === 'number'
        ? m`Der größte erlaubte Wert ist ${Number(issue.maximum)}`
        : m`Das ist zu lang. Mehr als ${Number(issue.maximum)} geht nicht`
    default:
      return m`Das hat das falsche Format`
  }
}

z.config({ customError: (issue) => packText(explain(issue)) })

export const problemsOf = (error: ZodError): Record<string, Text> =>
  Object.fromEntries(error.issues.toReversed().map((issue) => [issue.path.join('.'), unpackText(issue.message)]))

const name = z
  .string()
  .trim()
  .min(1, m`Trag einen Namen ein`)
  .max(60, m`Höchstens 60 Zeichen`)
const port = z.coerce
  .number(m`Trag eine Zahl ein`)
  .int(m`Trag eine ganze Zahl ein`)
  .min(1024, m`Nimm einen Port ab 1024`)
  .max(65535, m`Höchstens 65535`)
const memory = z.coerce
  .number(m`Trag eine Zahl ein`)
  .int(m`Trag eine ganze Zahl ein`)
  .min(1024, m`Mindestens 1 GB`)
  .max(1024 * 512, m`Höchstens 512 GB`)
const password = z
  .string()
  .min(10, m`Mindestens 10 Zeichen`)
  .max(200, m`Höchstens 200 Zeichen`)
const level = z.enum(['view', 'moderate', 'manage'])
const line = z
  .string()
  .trim()
  .min(1, m`Hier fehlt etwas`)
  .max(500, m`Höchstens 500 Zeichen`)
const source = z.enum(['modrinth', 'curseforge'])
const project = z.string().regex(/^[\w!@$()`.+,"-]{1,64}$/, m`Dieses Projekt gibt es nicht`)
const choice = z.object({ source, project, release: z.string().regex(/^\w{1,32}$/) })
const software = z.enum(SOFTWARE)
const version = z.string().regex(/^[\w.+ -]{0,60}$/, m`Diese Version gibt es nicht`)
const userName = z
  .string()
  .trim()
  .regex(/^[\p{L}\p{N}][\p{L}\p{N}._-]{1,31}$/u, m`Zwei bis 32 Buchstaben, Ziffern, Punkte oder Striche`)
const FORBIDDEN_FLAGS = /^(?:-Xm[sxn]|-Xss\d+[gG]|-javaagent|-agent|-cp$|-classpath|-jar$|@)/

const language = z.enum(LANGUAGE_IDS)
const code = z.string().trim().max(100)
export const setUpInput = z.object({ code, name: userName, password, language: language.optional() })
export const languageInput = z.object({ language: language.nullable() })
export const signInInput = z.object({
  name: z
    .string()
    .trim()
    .min(1, m`Trag deinen Namen ein`)
    .max(200, m`Höchstens 200 Zeichen`),
  password: z
    .string()
    .min(1, m`Trag dein Passwort ein`)
    .max(200, m`Höchstens 200 Zeichen`),
  code: code.default(''),
})
const known = z.string().max(200, m`Höchstens 200 Zeichen`)
export const passwordInput = z.object({ before: known, next: password })
export const twoFactorInput = z.object({ secret: z.string().regex(/^[A-Z2-7]{32}$/), code })
export const confirmInput = z.object({ password: known })
export const keyInput = z.object({ name, level, server: z.string().nullable(), days: z.coerce.number().int().min(0).max(3650) })
const RSA_2048 = 270
export const doorKeyInput = z.object({
  name: z
    .string()
    .trim()
    .max(60, m`Höchstens 60 Zeichen`),
  key: z
    .string()
    .trim()
    .min(1, m`Füg deinen öffentlichen Schlüssel ein`)
    .max(8000)
    .transform((text, check) => {
      const refuse = (message: Text) => {
        check.addIssue({ code: 'custom', message: packText(message) })
        return z.NEVER
      }
      if (/PRIVATE KEY|PuTTY-User-Key-File/.test(text))
        return refuse(m`Das ist dein privater Schlüssel. Behalt ihn für dich und nimm die Datei mit .pub am Ende.`)
      const parsed = ssh.utils.parseKey(text)
      if (parsed instanceof Error) return refuse(m`Das ist kein öffentlicher SSH-Schlüssel`)
      const data = parsed.getPublicSSH()
      if (parsed.type === 'ssh-dss' || (parsed.type === 'ssh-rsa' && data.length < RSA_2048))
        return refuse(m`Der Schlüssel ist zu schwach. Nimm Ed25519 oder RSA mit mindestens 2048 Bit.`)
      return { kind: parsed.type.replace(/^ssh-/, ''), data, comment: (parsed.comment ?? '').slice(0, 60) }
    }),
})
const grants = z.array(z.object({ id: z.string(), level, areas: z.array(z.enum(AREA_IDS)).max(20).default([]) })).max(500)
const quota = z
  .object({
    servers: z.coerce
      .number(m`Trag eine Zahl ein`)
      .int(m`Trag eine ganze Zahl ein`)
      .min(1, m`Mindestens 1`)
      .max(100, m`Höchstens 100`),
    memory,
  })
  .nullable()
  .default(null)
const roleId = z.string().max(60).nullable().default(null)
const remark = z
  .string()
  .trim()
  .max(300, m`Höchstens 300 Zeichen`)
export const userInput = z.object({
  name: userName,
  password,
  admin: z.boolean(),
  role: roleId,
  note: remark.default(''),
  quota,
  servers: grants,
})
export const userChange = userInput.extend({
  name: userName.optional(),
  note: remark.optional(),
  password: z.union([z.literal(''), password]).optional(),
})
export const roleInput = z.object({
  name,
  rights: z.array(z.enum(RIGHT_IDS)).max(20),
  every: level.nullable(),
})
export const resetInput = z.object({ code: z.string().max(100), password })
export const ownerInput = z.object({ user: z.string().max(60).nullable() })

const own = z.templateLiteral(['own-', z.string().regex(/^[a-z0-9]{6}$/)])
const theme = z.union([z.enum(THEME_IDS), own])
const paint = z.string().regex(/^#[\da-f]{6}$/i, packText(m`Eine Farbe sieht so aus: ${'#2f81f7'}`))
const mode = z.enum(['dark', 'light', 'system'])
const short = (most: number) =>
  z
    .string()
    .trim()
    .max(most, packText(m`Das ist zu lang. Mehr als ${most} geht nicht`))
const page = z
  .string()
  .trim()
  .max(500)
  .regex(/^(?:https?:\/\/|mailto:|\/)\S+$/i, m`Eine Adresse beginnt mit https:// oder mailto:`)
export const lookInput = z.object({
  mode,
  dark: theme,
  light: theme,
  size: z.enum(['small', 'normal', 'large']),
  calm: z.boolean().default(false),
})
export const brandInput = z.object({
  brand: z.object({
    name: short(40).min(1, m`Trag einen Namen ein`),
    show: z.enum(['both', 'logo', 'name']),
    accent: paint.nullable(),
    corners: z.enum(['sharp', 'soft', 'round']),
    mode,
    dark: theme,
    light: theme,
    choice: z.boolean(),
    own: z
      .array(
        z.object({
          id: own,
          title: short(40).min(1, m`Trag einen Namen ein`),
          shade: z.enum(['dark', 'light']),
          ground: paint,
          accent: paint,
          second: paint,
          form: z.enum(FORM_IDS),
          face: z.enum(FACE_IDS),
          scene: z.enum(SCENE_IDS),
        }),
      )
      .max(24, m`Höchstens 24 eigene Themes`)
      .default([]),
    door: z.object({
      design: z.enum(DOOR_IDS),
      title: short(80),
      text: short(300),
      back: z.enum(['world', 'picture', 'scene', 'none']),
      seed: short(60),
      dim: z.number().int().min(0).max(90),
    }),
    status: z.object({ title: short(80), text: short(300) }),
    links: z.array(z.object({ label: short(40).min(1, m`Hier fehlt etwas`), url: page })).max(8, m`Höchstens acht Links`),
    credit: z.boolean(),
  }),
  css: z.string().max(50_000, packText(m`Das ist zu lang. Mehr als ${50_000} geht nicht`)),
})
const moment = z.number().int().positive().nullable()
export const noticeInput = z.object({
  tone: z.enum(['ok', 'wait', 'fail', 'off']),
  title: short(120).min(1, m`Hier fehlt etwas`),
  text: short(1000),
  places: z.array(z.enum(['panel', 'door', 'status'])).min(1, m`Wähl mindestens einen Ort aus`),
  from: moment,
  until: moment,
})

const host = z
  .string()
  .trim()
  .max(253)
  .regex(/^[\w.:-]*$/, m`Nur die Adresse, ohne https://`)
const space = {
  place: short(60).default(''),
  open: z.boolean().default(true),
  paused: z.boolean().default(false),
  cap: z.coerce
    .number(m`Trag eine Zahl ein`)
    .int(m`Trag eine ganze Zahl ein`)
    .min(0)
    .max(1024 * 4096)
    .default(0),
}
export const mainInput = z.object({ name: short(60), ...space, alone: z.boolean().default(false) })
export const placeInput = z.object({ memory })
export const nodeInput = z.object({
  ...space,
  name,
  address: host.min(1, m`Trag die Adresse des Rechners ein`),
  port: z.coerce
    .number(m`Trag eine Zahl ein`)
    .int(m`Trag eine ganze Zahl ein`)
    .min(1, m`Mindestens 1`)
    .max(65535, m`Höchstens 65535`),
  players: host,
})
export const moveServerInput = z.object({ node: z.string().nullable() })
export const cloneInput = z.object({ name, worlds: z.boolean() })
export const softwareInput = z.object({ software, version, loader: version.nullable(), backup: z.boolean() })
export const powerInput = z.object({ action: z.enum(['start', 'stop', 'restart', 'kill']) })
export const maintenanceInput = z.object({ on: z.boolean(), text: z.string().trim().max(120).default('') })
export const inviteInput = z.object({
  admin: z.boolean(),
  role: roleId,
  quota,
  servers: grants,
  days: z.coerce.number().int().min(1).max(30),
})
export const acceptInput = z.object({ code, name: userName, password })
export const everywhereInput = z.object({
  action: z.enum(['ban', 'unban', 'allow', 'disallow', 'banIp', 'unbanIp']),
  name: z
    .string()
    .trim()
    .min(1, m`Hier fehlt etwas`)
    .max(64),
  reason: z.string().max(200).default(''),
  until: z.number().int().nullable().default(null),
})
export const commandInput = z.object({ text: line, echo: z.boolean().default(false) })
export const bridgeInput = z.object({ name: z.string().trim().min(1).max(40), text: line })
export const propertiesInput = z.record(z.string().regex(/^[\w.-]{1,80}$/), z.string().max(4000))
export const ruleInput = z.object({ name: z.string(), value: z.string() })
export const sayInput = z.object({ text: line, servers: z.array(z.string()).max(200) })

const thing = z.string().regex(/^(?:[\da-z_.-]{1,60}:)?[\da-z_./-]{1,100}$/, m`Das gibt es nicht`)
const gift = z.object({
  item: thing,
  count: z.coerce
    .number()
    .int()
    .min(1, m`Mindestens 1`)
    .max(MOST_GIVEN),
  name: z.string().trim().max(60).default(''),
  charms: z
    .array(z.object({ id: thing, level: z.coerce.number().int().min(1).max(255) }))
    .max(20)
    .default([]),
}) satisfies z.ZodType<Gift>

const span = (most: number) =>
  z.coerce
    .number(m`Trag eine Zahl ein`)
    .int(m`Nimm eine ganze Zahl`)
    .min(0, m`Nimm 0 oder mehr`)
    .max(most, m`Das ist zu viel`)
const YEARS = 87_600
export const gateInput = z.object({
  idle: z.object({
    on: z.boolean(),
    hours: span(YEARS).min(1, m`Mindestens eine Stunde`),
    fresh: span(YEARS),
    spare: span(100_000),
    warn: span(8760),
    back: z.boolean(),
  }),
  friends: z.object({ on: z.boolean(), each: span(100).min(1, m`Mindestens eins`), after: span(10_000), stay: span(YEARS) }),
  places: span(10_000),
  queue: z.boolean(),
  daily: span(1440).default(0),
  text: z
    .string()
    .trim()
    .max(4000, m`Höchstens 4.000 Zeichen`),
}) satisfies z.ZodType<GateRules>

export const settingsInput = z.object({
  name,
  group: z
    .string()
    .trim()
    .max(40, m`Höchstens 40 Zeichen`)
    .nullable()
    .transform((value) => value || null),
  port,
  extraPorts: z.array(z.object({ port, protocol: z.enum(['tcp', 'udp']), note: z.string().trim().max(40) })).max(20),
  memory,
  cpus: z.coerce
    .number(m`Trag eine Zahl ein`)
    .min(0, m`Nimm 0 oder mehr`)
    .max(256),
  cores: z
    .string()
    .trim()
    .regex(/^(?:\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*)?$/, m`So geht es: 0-3 oder 0,2,4`),
  java: z.union([...JAVA_VERSIONS.map((entry) => z.literal(entry)), z.null()]),
  profile: z.enum(['steady', 'short', 'plain']),
  flags: z
    .string()
    .trim()
    .max(2000)
    .refine((text) => !splitFlags(text).some((flag) => FORBIDDEN_FLAGS.test(flag)), m`Arbeitsspeicher und Startdatei setzt Headland selbst`)
    .refine((text) => splitFlags(text).every((flag) => flag.startsWith('-')), m`Jeder Schalter beginnt mit einem Bindestrich`),
  autostart: z.boolean(),
  crash: z.enum(['stay', 'once', 'always']),
  listed: z.enum(['no', 'count', 'names']).default('no'),
  sleep: z.coerce.number().int().min(0).max(1440),
  autoUpdate: z.boolean(),
  backupOnStop: z.boolean(),
  keepLast: z.coerce
    .number()
    .int()
    .min(1, m`Mindestens eins`)
    .max(500),
  keepDaily: z.coerce.number().int().min(0).max(365),
  keepWeekly: z.coerce.number().int().min(0).max(260),
  skipInBackup: z.string().max(2000),
  buttons: z
    .array(
      z.object({
        label: z
          .string()
          .trim()
          .min(1, m`Hier fehlt der Name`)
          .max(40),
        command: line,
      }),
    )
    .max(20),
  note: z.string().trim().max(4000).default(''),
  macros: z
    .array(
      z.object({
        label: z
          .string()
          .trim()
          .min(1, m`Hier fehlt der Name`)
          .max(40),
        commands: z
          .string()
          .trim()
          .min(1, m`Hier fehlt etwas`)
          .max(2000),
      }),
    )
    .max(20)
    .default([]),
  replies: z
    .array(
      z
        .object({
          word: z
            .string()
            .trim()
            .regex(/^\S{2,30}$/, m`Ein Wort ohne Leerzeichen, zum Beispiel !discord`),
          answer: z.string().trim().max(500),
          command: z.string().trim().max(500),
          to: z.enum(['all', 'one']),
          pause: z.coerce.number().int().min(0).max(3600),
        })
        .refine(({ answer, command }) => answer !== '' || command !== '', {
          message: m`Gib eine Antwort oder einen Befehl an`,
          path: ['answer'],
        }),
    )
    .max(50)
    .default([]),
  rewards: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9]{6,20}$/),
        hours: z.coerce
          .number()
          .min(0.1, m`Nimm mindestens 0,1 Stunden`)
          .max(100_000),
        again: z.boolean(),
        command: z
          .string()
          .trim()
          .min(1, m`Hier fehlt etwas`)
          .max(2000),
        say: z.string().trim().max(300),
      }),
    )
    .max(30)
    .default([]),
  kits: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9]{6,20}$/),
        name: z
          .string()
          .trim()
          .regex(/^[\p{L}\p{N}_-]{1,20}$/u, m`Ein Wort ohne Leerzeichen, höchstens 20 Zeichen`),
        items: z
          .array(gift)
          .min(1, m`Leg etwas hinein`)
          .max(36),
        open: z.boolean(),
        first: z.boolean(),
        wait: z.coerce.number().int().min(0).max(8760),
      }),
    )
    .max(20)
    .default([]),
  scores: z
    .object({
      side: z.array(z.enum(SCORE_IDS)).max(SCORE_IDS.length),
      seconds: z.coerce.number().int().min(5).max(600),
      tab: z.enum([...SCORE_IDS, 'health']).nullable(),
      under: z.enum(['health', 'deaths']).nullable(),
    })
    .default(NO_SCORES),
  post: z.boolean().default(false),
  page: z
    .object({
      on: z.boolean(),
      slug: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?)?$/, m`Nur Kleinbuchstaben, Ziffern und Bindestriche`),
      text: z.string().trim().max(4000),
      map: z.boolean(),
      places: z.boolean(),
      requests: z.boolean(),
      question: z.string().trim().max(200),
      pack: z.boolean().default(false),
      packFolders: z.array(z.enum(PACK_FOLDERS)).max(PACK_FOLDERS.length).default([]),
    })
    .refine(({ on, slug }) => !on || slug !== '', { message: m`Gib der Seite eine Adresse`, path: ['slug'] })
    .default(NO_PAGE),
  gate: gateInput.default(NO_GATE),
}) satisfies z.ZodType<ServerSettings>

const paintColor = z.string().regex(/^#[\da-f]{6}$/i, packText(m`Eine Farbe sieht so aus: ${'#2f81f7'}`))
const playerName = z.string().regex(/^[.*]?\w{1,16}$/, m`So heißt kein Spieler`)
export const announceInput = z.object({
  way: z.enum(WAY_IDS),
  text: z
    .string()
    .trim()
    .min(1, m`Hier fehlt etwas`)
    .max(300, m`Höchstens 300 Zeichen`),
  under: z.string().trim().max(200).default(''),
  colors: z.array(paintColor).min(1).max(MOST_COLORS),
  bold: z.boolean().default(false),
  italic: z.boolean().default(false),
  seconds: z.coerce
    .number()
    .int()
    .min(1, m`Mindestens eine Sekunde`)
    .max(3600),
  bar: z.enum(BARS).default('white'),
}) satisfies z.ZodType<Announcement>
const receiver = z.union([z.literal('@a'), playerName])
export const giveInput = z.object({ to: receiver, gifts: z.array(gift).min(1).max(36) })
export const effectInput = z.object({
  to: receiver,
  effect: thing.nullable(),
  seconds: z.coerce.number().int().min(1).max(1_000_000).nullable(),
  level: z.coerce.number().int().min(1).max(256).default(1),
  hidden: z.boolean().default(false),
})
export const kitInput = z.object({ to: receiver })
export const skyInput = z.union([
  z.object({ time: z.enum(Object.keys(TIMES) as [DayTime, ...DayTime[]]) }),
  z.object({ weather: z.enum(WEATHERS) }),
  z.object({ difficulty: z.enum(LEVELS_OF) }),
])
export const callInput = z.object({ announce: announceInput, player: playerName.nullable().default(null) })
export const speakInput = z.object({
  text: z
    .string()
    .trim()
    .min(1, m`Hier fehlt etwas`)
    .max(256, m`Höchstens 256 Zeichen`),
})
export const macroInput = z.object({ label: z.string().max(40) })
export const pollInput = z.object({
  question: line,
  options: z
    .array(
      z
        .string()
        .trim()
        .min(1, m`Hier fehlt etwas`)
        .max(80),
    )
    .min(2, m`Gib mindestens zwei Antworten vor`)
    .max(6),
  minutes: z.coerce
    .number()
    .int()
    .min(1, m`Mindestens eine Minute`)
    .max(24 * 60),
})
const spot = {
  world: z.string().min(1).max(100),
  dimension: z.string().regex(/^[a-z0-9_.-]+:[a-z0-9_./-]+$/),
  x: z.coerce.number().int().min(-30_000_000).max(30_000_000),
  y: z.coerce.number().int().min(-2048).max(2048).nullable().default(null),
  z: z.coerce.number().int().min(-30_000_000).max(30_000_000),
}
export const spotInput = z.object({
  title: z
    .string()
    .trim()
    .min(1, m`Trag einen Namen ein`)
    .max(60, m`Höchstens 60 Zeichen`),
  color: paintColor,
  ...spot,
})
export const bringInput = z.object({ player: playerName, ...spot })
export const findInput = z.object({
  kind: z.enum(['structure', 'biome']),
  id: z.string().regex(/^#?[\da-z_.-]{1,60}:[\da-z_./-]{1,100}$/),
  dimension: spot.dimension,
  x: spot.x,
  z: spot.z,
})
export const borderInput = z.object({
  dimension: spot.dimension,
  x: spot.x,
  z: spot.z,
  size: z.coerce
    .number()
    .int()
    .min(16, m`Mindestens 16 Blöcke`)
    .max(59_999_968, m`Höchstens 59.999.968 Blöcke`),
})
const kitRef = z.string().regex(/^(?:[a-z0-9]{6,20})?$/)
const gameInput = z
  .object({
    kind: z.enum(GAME_IDS),
    what: z
      .string()
      .trim()
      .max(100)
      .regex(/^(?:[a-z0-9_.-]+:)?[a-z0-9_./-]+$|^$/, m`Das ist kein Name aus dem Spiel`),
    prizes: z.array(kitRef).max(PLACES),
    everyone: kitRef,
  })
  .refine(({ kind, what }) => !GAMES[kind].needs || what !== '', { path: ['what'], error: m`Such etwas aus` }) satisfies z.ZodType<Game>
export const contestInput = z.object({
  title: z
    .string()
    .trim()
    .min(1, m`Trag einen Namen ein`)
    .max(30, m`Höchstens 30 Zeichen`),
  minutes: z.number().int().min(1).max(1440),
  game: gameInput,
}) satisfies z.ZodType<ContestWish>
export const dateInput = z.object({
  title: z
    .string()
    .trim()
    .min(1, m`Trag einen Namen ein`)
    .max(80, m`Höchstens 80 Zeichen`),
  text: z.string().trim().max(1000).default(''),
  at: z
    .number(m`Wann soll es losgehen?`)
    .int()
    .min(0)
    .max(8_640_000_000_000_000),
  minutes: z.coerce
    .number()
    .int()
    .min(5, m`Mindestens 5 Minuten`)
    .max(20_160, m`Höchstens 14 Tage`),
  weekly: z.boolean(),
  remind: z.boolean(),
  wake: z.boolean(),
  game: gameInput.nullable().default(null),
}) satisfies z.ZodType<DateWish>
export const requestInput = z.object({
  name: playerName,
  text: z.string().trim().max(500).default(''),
  mail: z.string().max(0).default(''),
})
export const decideInput = z.object({ yes: z.boolean() })
const eventIds = z.array(z.enum(Object.keys(NOTIFY_EVENT) as [NotifyEvent, ...NotifyEvent[]])).max(40)
const instant = z.number().int().min(0).nullable()
const bounty = z.object({ kit: z.string().trim().max(40).default(''), commands: z.string().trim().max(2000).default('') })
export const admitInput = z.object({
  name: playerName,
  by: z.string().max(60),
  how: z.enum(['key', 'discord']).default('key'),
  until: instant.default(null),
  again: z.boolean().default(false),
  gift: bounty.nullable().default(null),
})
export const guestsInput = z.object({
  names: z
    .array(playerName)
    .min(1, m`Trag einen Namen ein`)
    .max(500, m`Höchstens 500 auf einmal`),
  until: instant.default(null),
  note: z.string().trim().max(200).default(''),
  how: z.enum(['panel', 'knock']).default('panel'),
})
export const guestChange = z
  .object({
    until: instant,
    kept: z.boolean(),
    away: instant,
    note: z
      .string()
      .trim()
      .max(200, m`Höchstens 200 Zeichen`),
    daily: span(1440).nullable(),
  })
  .partial()
export const uuidsInput = z.object({ uuids: z.array(z.string().max(60)).min(1).max(500) })
export const knockInput = z.object({ name: playerName, quiet: z.boolean() })
export const openInput = z.object({
  hours: z.coerce
    .number(m`Trag eine Zahl ein`)
    .int(m`Nimm eine ganze Zahl`)
    .min(1, m`Mindestens eine Stunde`)
    .max(720, m`Höchstens 30 Tage`),
  stay: z.boolean(),
})
export const gateKeyInput = z.object({
  title: z
    .string()
    .trim()
    .min(1, m`Trag einen Namen ein`)
    .max(60, m`Höchstens 60 Zeichen`),
  code: z
    .string()
    .max(40, m`Höchstens 32 Zeichen`)
    .transform(tidyCode)
    .refine((code) => code === '' || CODE.test(code), m`Nimm 6 bis 32 Buchstaben, Ziffern und Bindestriche`)
    .default(''),
  servers: z
    .array(z.string().regex(/^[a-z0-9]{8}$/))
    .min(1, m`Wähl mindestens einen Server`)
    .max(200)
    .transform((servers) => [...new Set(servers)]),
  uses: span(10_000),
  until: instant,
  stay: span(YEARS),
  name: z.union([z.literal(''), playerName]).default(''),
  kit: z.string().trim().max(40).default(''),
  commands: z
    .string()
    .trim()
    .max(2000, m`Höchstens 2.000 Zeichen`)
    .default(''),
}) satisfies z.ZodType<KeyWish>
export const newKeyInput = gateKeyInput.extend({
  count: z.coerce
    .number(m`Trag eine Zahl ein`)
    .int(m`Nimm eine ganze Zahl`)
    .min(1, m`Mindestens eins`)
    .max(100, m`Höchstens 100 auf einmal`)
    .default(1),
})
export const keyUseInput = z.object({ name: playerName, agreed: z.boolean().default(false) })
export const pushInput = z.object({
  endpoint: z.url().max(1000),
  keys: z.object({ p256dh: z.string().regex(/^[\w-]{80,100}$/), auth: z.string().regex(/^[\w-]{20,30}$/) }),
  agent: z.string().max(200),
  events: eventIds,
  servers: z.array(z.string().max(20)).max(500),
  quiet: z
    .object({ from: z.number().int().min(0).max(23), to: z.number().int().min(0).max(23) })
    .nullable()
    .default(null),
  zone: z.string().max(60).default(''),
})
export const pushChange = pushInput.pick({ events: true, servers: true, quiet: true, zone: true })
export const bellInput = z.object({
  events: eventIds,
  servers: z.array(z.string().max(20)).max(500),
  toasts: z.boolean(),
  people: z
    .array(z.object({ uuid: z.string().regex(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i), name: z.string().min(1).max(40) }))
    .max(100)
    .default([]),
})
export const readyInput = z.object({ version })

export const paths = z.array(z.string().min(1).max(1000)).min(1).max(1000)
export const pathsInput = z.object({ paths })
export const toggleInput = pathsInput.extend({ on: z.boolean() })
export const fileInput = z.object({
  path: z.string().min(1).max(1000),
  text: z.string().max(4 * 1024 * 1024),
  changedAt: z.number().nullable(),
})
export const folderInput = z.object({ path: z.string().max(1000), name: z.string().trim().max(200) })
export const moveInput = pathsInput.extend({ target: z.string().max(1000), name: z.string().trim().max(200).nullable() })

export const installInput = z.object({
  source,
  project,
  release: z
    .string()
    .regex(/^\w{1,32}$/)
    .nullable(),
})
export const packInput = choice
export const releaseInput = z.object({ release: z.string().regex(/^\w{1,32}$/) })
export const exportInput = z.object({
  name,
  number: z
    .string()
    .trim()
    .min(1, m`Trag eine Version ein`)
    .max(32),
  folders: z.array(z.string().regex(/^[\w-]+$/)).max(20),
})

export const worldInput = z.object({
  name: z.string().trim(),
  seed: z.string().max(100),
  type: z.enum(['normal', 'flat', 'large_biomes', 'amplified']),
  hardcore: z.boolean(),
  structures: z.boolean(),
})
export const worldImport = z.object({ name: z.string().trim(), upload: z.string() })
export const renameInput = z.object({ name: z.string().trim() })
const chunk = z.tuple([z.number().int().min(-1_875_000).max(1_875_000), z.number().int().min(-1_875_000).max(1_875_000)])
export const sectionInput = z.object({ dimension: z.string().max(100), from: chunk, to: chunk, backup: z.string().nullable() })
export const pastInput = z.object({ backup: z.string() })
export const takeInput = z.object({
  slot: z.number().int().min(-106).max(103),
  chest: z.boolean(),
  id: z.string().max(200),
  count: z.number().int().min(1).max(9999),
})
export const trimInput = z.object({ minutes: z.coerce.number().int().min(0).max(100000), really: z.boolean() })
export const datapackInput = z.object({ file: z.string().min(1).max(200), on: z.boolean() })
export const generateInput = z.object({
  radius: z.coerce
    .number(m`Trag eine Zahl ein`)
    .int()
    .min(100, m`Mindestens 100 Blöcke`)
    .max(50000, m`Höchstens 50.000 Blöcke`),
  realm: z.enum(['overworld', 'the_nether', 'the_end']).default('overworld'),
})
export const generateAction = z.object({ action: z.enum(['pause', 'continue', 'cancel']) })

export const playerInput = z.object({
  action: z.enum(['kick', 'ban', 'unban', 'op', 'deop', 'allow', 'disallow', 'banIp', 'unbanIp']),
  name: z
    .string()
    .trim()
    .min(1, m`Trag einen Namen ein`)
    .max(45),
  reason: z.string().max(200).default(''),
  until: z.number().int().nullable().default(null),
})
export const remarkInput = z.object({
  kind: z.enum(['note', 'warn', 'letter']),
  text: z
    .string()
    .trim()
    .min(1, m`Schreib etwas hinein`)
    .max(500),
})
export const switchInput = z.object({ on: z.boolean() })
export const brakesInput = z.object({ seconds: z.coerce.number().int().min(2).max(120).default(30) })
export const databaseInput = z.object({
  name: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, m`Trag einen Namen ein`)
    .max(20, m`Höchstens 20 Zeichen`)
    .regex(/^[a-z0-9_]+$/, m`Nur Buchstaben von a bis z, Ziffern und Unterstriche`),
})

export const backupInput = z.object({ note: z.string().trim().max(120) })
export const restoreInput = z.object({ only: z.array(z.string().max(1000)).max(100) })

const warn = z.coerce.number().int().min(0).max(30)
const step = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('command'), text: line }),
  z.object({ kind: z.literal('say'), text: line }),
  z.object({ kind: z.literal('notify'), text: line }),
  z.object({
    kind: z.literal('wait'),
    seconds: z.coerce
      .number()
      .int()
      .min(1, m`Mindestens eine Sekunde`)
      .max(3600),
  }),
  z.object({ kind: z.literal('backup') }),
  z.object({ kind: z.literal('start') }),
  z.object({ kind: z.literal('update'), careful: z.boolean().default(false) }),
  z.object({ kind: z.literal('announce'), announce: announceInput }),
  z.object({ kind: z.literal('restart'), warn }),
  z.object({ kind: z.literal('stop'), warn }),
])
export const taskInput = z.object({
  name,
  on: z.boolean(),
  trigger: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('cron'),
      cron: z.string().superRefine((text, context) => {
        try {
          parseCron(text)
        } catch (error) {
          context.addIssue({ code: 'custom', message: packText(textOf(error)) })
        }
      }),
    }),
    z.object({
      kind: z.literal('every'),
      minutes: z.coerce
        .number()
        .int()
        .min(1, m`Mindestens eine Minute`)
        .max(60 * 24 * 30),
    }),
    z.object({
      kind: z.literal('event'),
      event: z.enum(['start', 'stop', 'crash', 'join', 'leave', 'empty', 'lag']),
      minutes: z.coerce.number().int().min(0).max(1440),
    }),
  ]),
  steps: z
    .array(step)
    .min(1, m`Füg mindestens einen Schritt hinzu`)
    .max(20),
}) satisfies z.ZodType<TaskInput>

export const networkInput = z.object({
  servers: z.array(z.string()).max(100),
  first: z.string().nullable(),
  far: z.custom<FarMember[]>(Array.isArray).default([]),
})
const snowflake = z.string().regex(/^\d{15,22}$/, m`Hier fehlt etwas`)
export const discordInput = z.object({
  token: z
    .string()
    .trim()
    .regex(/^[\w-]{20,40}\.[\w-]{5,10}\.[\w-]{25,60}$/, m`So sieht kein Bot-Token aus. Er hat drei Teile mit Punkten dazwischen.`),
})
export const discordLinkInput = z.object({
  guild: snowflake,
  channel: snowflake,
  chat: z.boolean(),
  events: eventIds,
  board: z.union([z.literal(''), snowflake]),
  crew: z.array(snowflake).max(20),
  chiefs: z.array(snowflake).max(20),
  players: z.array(snowflake).max(20).default([]),
}) satisfies z.ZodType<DiscordWish>
export const hookInput = z
  .object({
    name,
    kind: z.enum(['discord', 'telegram', 'slack', 'ntfy', 'json']),
    target: z
      .string()
      .trim()
      .min(1, m`Hier fehlt etwas`)
      .max(2000),
    token: z.string().trim().max(200).optional(),
    board: z.boolean().default(false),
    events: z.array(z.enum(Object.keys(NOTIFY_EVENT) as [NotifyEvent, ...NotifyEvent[]])),
    servers: z.array(z.string()),
  })
  .refine(({ events, board }) => events.length > 0 || board, { path: ['events'], error: m`Wähl mindestens ein Ereignis` })
export const panelInput = z.object({
  language: language.optional(),
  address: host,
  curseforge: z.string().trim().max(200).optional(),
  second: z.enum(['none', 'staff', 'all']).optional(),
  news: z.boolean().optional(),
})
const aiPlace = z.object({
  id: z.string().max(60).nullable().default(null),
  kind: z.enum(AI_KINDS),
  title: z
    .string()
    .trim()
    .max(40, m`Höchstens 40 Zeichen`)
    .default(''),
  url: z.union([z.literal(''), z.url({ protocol: /^https?$/, error: m`Das ist keine Adresse. Sie beginnt mit https://` })]).default(''),
  key: z.string().trim().max(500).default(''),
})
export const aiPlaceInput = aiPlace
export const aiServiceInput = aiPlace.extend({
  model: z.object({
    id: z
      .string()
      .trim()
      .min(1, m`Wähl ein Modell aus`)
      .max(200),
    title: z.string().trim().max(200),
  }),
})
export const aiRulesInput = z.object({
  audience: z.enum(['console', 'staff']),
  limit: z.coerce
    .number(m`Trag eine Zahl ein`)
    .int(m`Trag eine ganze Zahl ein`)
    .min(0)
    .max(10_000),
})
export const aiQuestionInput = z.object({
  talk: z.string().max(60).nullable().default(null),
  text: z
    .string()
    .trim()
    .min(1, m`Hier fehlt etwas`)
    .max(4000, m`Höchstens 4.000 Zeichen`),
  about: z.string().max(20_000).default(''),
  language,
})
const depotFolder = z
  .string()
  .trim()
  .max(500)
  .transform((text) => text.replace(/^\.\/|\/+$/g, ''))
  .refine(
    (text) => /^[\w./-]*$/.test(text) && !text.split('/').includes('..'),
    m`Nur Buchstaben, Ziffern, Punkt, Schrägstrich, Minus und Unterstrich`,
  )
const depotBase = z.object({
  folder: depotFolder,
  user: z
    .string()
    .trim()
    .min(1, m`Hier fehlt etwas`)
    .max(200),
  secret: z.string().max(10_000).default(''),
  phrase: z.string().max(200).default(''),
})
export const depotInput = z.discriminatedUnion('kind', [
  depotBase.extend({
    kind: z.literal('s3'),
    endpoint: z.url({ protocol: /^https?$/, error: m`Das ist keine Adresse. Sie beginnt mit https://` }),
    region: z.string().trim().max(60).default(''),
    bucket: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, m`Das ist kein Name für einen Bucket`),
  }),
  depotBase.extend({
    kind: z.literal('sftp'),
    host: host.refine((text) => text !== '', m`Hier fehlt etwas`),
    port: z.coerce.number().int().min(1).max(65535).default(22),
    print: z.string().trim().max(100).default(''),
  }),
])
export const marketInput = z.object({
  source: source.default('modrinth'),
  kind: z.enum(['mod', 'plugin', 'modpack', 'datapack']),
  q: z.string().max(100).default(''),
  software: software.nullable().default(null),
  version: version.nullable().default(null),
  order: z.enum(['relevance', 'downloads', 'updated']).default('relevance'),
  page: z.coerce.number().int().min(0).max(500).default(0),
})
export const buttonInput = z.object({ label: z.string(), player: z.string().regex(/^[.*]?\w{1,16}$/, m`So heißt kein Spieler`) })
export const cleanInput = z.object({
  kinds: z
    .array(z.enum(['logs', 'reports', 'drawings']))
    .min(1)
    .max(3),
  days: z.number().int().min(0).max(3650),
})
export const updateInput = z.object({ paths: z.array(z.string().max(1000)).max(1000), careful: z.boolean().default(false) })

export const planInput = z.object({
  settings: settingsInput.omit({ name: true, group: true, port: true, extraPorts: true, memory: true, listed: true, note: true }),
  properties: propertiesInput,
  content: z.array(z.object({ source, project, title: z.string().max(200) })).max(500),
  tasks: z.array(taskInput).max(100),
}) satisfies z.ZodType<Plan>
export const newServerInput = z.object({
  node: z.string().nullable().default(null),
  name,
  software,
  version,
  loader: version.optional(),
  memory,
  port,
  eula: z.boolean(),
  start: z.boolean(),
  whitelist: z.boolean(),
  seed: z.string().max(100).optional(),
  pack: choice.optional(),
  upload: z.string().optional(),
  import: z.boolean().optional(),
  template: z.string().max(60).optional(),
  plan: planInput.optional(),
})
export const templateInput = z.object({ name, text: remark.default(''), server: z.string(), newest: z.boolean().default(true) })
export const templateChange = z.object({ name, text: remark.default(''), newest: z.boolean() })

const packed = z
  .string()
  .regex(/^[\w-]+$/)
  .max(8000)
export const passkeyInput = z.object({
  id: packed,
  client: packed,
  authenticator: packed,
  key: packed,
  alg: z.number().int(),
  name: z.string().trim().max(60).default(''),
})
export const passkeyAnswer = z.object({ id: packed, client: packed, authenticator: packed, signature: packed })
export const ticketInput = z.object({ ticket: packed, code: code.default('') })
export const entryInput = z
  .object({
    kind: z.enum(ENTRY_KINDS),
    title: z
      .string()
      .trim()
      .min(1, m`Trag einen Namen ein`)
      .max(40, m`Höchstens 40 Zeichen`),
    issuer: z.string().trim().max(300).default(''),
    client: z
      .string()
      .trim()
      .min(1, m`Hier fehlt etwas`)
      .max(300),
    secret: z.string().trim().max(500).default(''),
    join: z.boolean(),
    role: roleId,
    quota,
  })
  .refine(
    ({ kind, issuer }) => kind !== 'oidc' || /^https:\/\/[^\s]+$|^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/.test(issuer),
    {
      path: ['issuer'],
      error: m`Trag eine Adresse mit https:// ein`,
    },
  )
