import { isIP } from 'node:net'
import { StringDecoder } from 'node:string_decoder'
import type { Text } from '../shared/speech.ts'
import type { ConsoleLine } from '../shared/types.ts'
import { inOwn } from './speech.ts'

const KEEP = 2500
const LONGEST = 4000

export type Weight = 'info' | 'warn' | 'error'

export type Signal =
  | { kind: 'ready' }
  | { kind: 'join' | 'leave'; player: string }
  | { kind: 'uuid'; player: string; uuid: string }
  | { kind: 'login'; player: string; ip: string | null }
  | { kind: 'chat' | 'death' | 'advancement' | 'command'; player: string; text: string }
  | { kind: 'behind'; ms: number }
  | { kind: 'refused'; player: string; uuid: string | null; ip: string | null }
  | { kind: 'generating'; world: string; chunks: number; share: number; left: number; rate: number }
  | { kind: 'generated'; world: string; chunks: number }
  | { kind: 'held'; asked: boolean }
  | { kind: 'dropped' }

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[@-Z\\-_]/g
const HEAD =
  /^\[(?:\S+ )?\d\d:\d\d:\d\d(?:\.\d+)?(?: (?<early>[A-Z]+))?\](?: \[[^\]]*?\/(?<late>[A-Z]+)\])?(?: \[(?<source>[^\]]*)\](?=:)| \((?<mod>[^)]*)\)(?= ))?:? /
const SYSTEM = 'System chat: '
const PROGRESS = '[Chunky] Task running for '
const NAME = String.raw`[.*]?[\w]{1,16}`
const PERSON = new RegExp(`(${NAME}) \\(([\\da-f]{8}(?:-[\\da-f]{4}){3}-[\\da-f]{12})\\)`, 'g')
export const ROLL = /^There are (\d+) of a max(?: of)? \d+ players online:(.*)$/

const addressIn = (text: string) => {
  const host = text
    .slice(text.lastIndexOf('/') + 1)
    .replace(/:\d+$/, '')
    .replace(/^\[|\]$/g, '')
  return isIP(host) ? host : null
}
const numberOf = (text: string) => Number(text.replace(',', '.'))
const REFUSED = new RegExp(`^Disconnecting (?:\\S*?GameProfile[^\\s[]*\\[|(${NAME})(?= \\())`)
const REFUSED_AT = /[\] ]\(([^()]*)\): ./
const PROFILE_NAME = new RegExp(`\\bname=(${NAME})\\b`)
const PROFILE_ID = /\bid=([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})/
function refusedIn(text: string): Signal | null {
  const start = REFUSED.exec(text)
  const rest = start ? text.slice(start[0].length) : ''
  const at = REFUSED_AT.exec(rest)
  const profile = at ? rest.slice(0, at.index) : ''
  const player = start?.[1] ?? PROFILE_NAME.exec(profile)?.[1]
  return at && player ? { kind: 'refused', player, uuid: PROFILE_ID.exec(profile)?.[1] ?? null, ip: addressIn(at[1]!) } : null
}
const RULES: [pattern: RegExp, read: (match: RegExpExecArray) => Signal][] = [
  [/^Done \([\d.,]+s\)!/, () => ({ kind: 'ready' })],
  [new RegExp(`^(${NAME})(?: \\(formerly known as ${NAME}\\))? joined the game$`), (m) => ({ kind: 'join', player: m[1]! })],
  [new RegExp(`^(${NAME}) left the game$`), (m) => ({ kind: 'leave', player: m[1]! })],
  [
    new RegExp(`^UUID of player (${NAME}) is ([\\da-f]{8}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{12})$`),
    (m) => ({ kind: 'uuid', player: m[1]!, uuid: m[2]! }),
  ],
  [new RegExp(`^(${NAME}) ?\\[(.+)\\]:? logged in with entity id`), (m) => ({ kind: 'login', player: m[1]!, ip: addressIn(m[2]!) })],
  [new RegExp(`^(${NAME}) lost connection: `), (m) => ({ kind: 'leave', player: m[1]! })],
  [
    new RegExp(`^\\[connected player\\] (${NAME}) \\((.+)\\) has connected$`),
    (m) => ({ kind: 'login', player: m[1]!, ip: addressIn(m[2]!) }),
  ],
  [new RegExp(`^\\[connected player\\] (${NAME}) \\(.+?\\) has disconnected(?::|$)`), (m) => ({ kind: 'leave', player: m[1]! })],
  [new RegExp(`^(?:\\[Not Secure\\] )?<(${NAME})> (.+)$`), (m) => ({ kind: 'chat', player: m[1]!, text: m[2]! })],
  [
    new RegExp(`^(${NAME}) has (?:made the advancement|completed the challenge|reached the goal) \\[(.+)\\]$`),
    (m) => ({ kind: 'advancement', player: m[1]!, text: m[2]! }),
  ],
  [new RegExp(`^(${NAME}) issued server command: (/.+)$`), (m) => ({ kind: 'command', player: m[1]!, text: m[2]! })],
  [/^Can't keep up! Is the server overloaded\? Running (\d+)ms/, (m) => ({ kind: 'behind', ms: Number(m[1]) })],
  [
    /^\[Chunky\] Task running for (.+)\. Processed: (\d+) chunks \(([\d.,]+)%\), ETA: (\d+):(\d+):(\d+), Rate: ([\d.,]+)/,
    (m) => ({
      kind: 'generating',
      world: m[1]!,
      chunks: Number(m[2]),
      share: numberOf(m[3]!) / 100,
      left: Number(m[4]) * 3600 + Number(m[5]) * 60 + Number(m[6]),
      rate: numberOf(m[7]!),
    }),
  ],
  [/^\[Chunky\] Task finished for (.+)\. Processed: (\d+) chunks/, (m) => ({ kind: 'generated', world: m[1]!, chunks: Number(m[2]) })],
  [/^\[Chunky\] Task (paused|stopped) for /, (m) => ({ kind: 'held', asked: m[1] === 'paused' })],
  [/^\[Chunky\] (?:Task cancelled for |Cancelling all tasks)/, () => ({ kind: 'dropped' })],
]
const DEATH =
  /^(?:was (?:slain|shot|killed|blown|pummeled|fireballed|stung|pricked|poked|impaled|skewered|squashed|squished|struck|roasted|frozen|obliterated|doomed|burned|burnt|speared|smashed|too soft)|drowned|died|burned to death|went (?:up in flames|off with a bang)|walked into|tried to swim in lava|hit the ground too hard|fell |blew up|starved|suffocated|withered away|froze to death|experienced kinetic energy|discovered the floor was lava|left the confines|didn't want to live|was$)/

export const plain = (text: string) => text.replace(ANSI, '')

export function readRoll(line: string): Map<string, string> | null {
  const match = ROLL.exec(line)
  const present = new Map([...(match?.[2] ?? '').matchAll(PERSON)].map(([, name, uuid]) => [name!, uuid!]))
  return match && present.size === Number(match[1]) ? present : null
}

export function readLine(raw: string): { weight: Weight; text: string; headed: boolean } {
  const line = plain(raw)
  const match = HEAD.exec(line)
  const level = match?.groups?.late ?? match?.groups?.early ?? 'INFO'
  return {
    weight: level === 'WARN' ? 'warn' : /ERROR|FATAL|SEVERE/.test(level) ? 'error' : 'info',
    text: match ? line.slice(match[0].length + (line.startsWith(SYSTEM, match[0].length) ? SYSTEM.length : 0)) : line,
    headed: match !== null,
  }
}

export function readSignal(raw: string, online: (name: string) => boolean): Signal | null {
  const { text, weight, headed } = readLine(raw)
  if (!headed || weight === 'error') return null
  for (const [pattern, read] of RULES) {
    const match = pattern.exec(text)
    if (match) return read(match)
  }
  const refused = refusedIn(text)
  if (refused) return refused
  const space = text.indexOf(' ')
  if (space > 0 && online(text.slice(0, space)) && DEATH.test(text.slice(space + 1)))
    return { kind: 'death', player: text.slice(0, space), text: text.slice(space + 1) }
  return null
}

interface Question {
  hides: RegExp
  ends: (lines: string[]) => boolean
  lines: string[]
  done: (lines: string[]) => void
}

export type Console = ReturnType<typeof createConsole>

export function createConsole(onLine: (line: ConsoleLine) => void, onProgress: (text: string) => void = () => undefined) {
  let lines: ConsoleLine[] = []
  let seq = 0
  let rest = ''
  let decoder = new StringDecoder('utf8')
  const questions = new Set<Question>()

  const push = (raw: string) => {
    const text = raw.replace(/\r/g, '').replace(/^\u001b\[K|^> /, '')
    if (questions.size > 0) {
      const { text: message } = readLine(text)
      for (const question of questions)
        if (question.hides.test(message)) {
          question.lines.push(message)
          if (question.ends(question.lines)) {
            questions.delete(question)
            question.done(question.lines)
          }
          return
        }
    }
    if (text.includes(PROGRESS) && readLine(text).text.startsWith(PROGRESS)) return onProgress(text)
    const line = { seq: ++seq, text: text.length > LONGEST ? `${text.slice(0, LONGEST)} …` : text }
    lines.push(line)
    if (lines.length > KEEP * 1.2) lines = lines.slice(-KEEP)
    onLine(line)
  }

  return {
    feed(chunk: Buffer) {
      rest += decoder.write(chunk)
      let start = 0
      let end: number
      while ((end = rest.indexOf('\n', start)) >= 0) {
        push(rest.slice(start, end))
        start = end + 1
      }
      rest = rest.slice(start)
      if (rest.length > LONGEST * 4) {
        push(rest)
        rest = ''
      }
    },
    note: (text: Text) => push(`\u001b[90m${inOwn(text)}\u001b[0m`),
    fill(text: string) {
      for (const line of text.split('\n')) if (line) push(line)
    },
    recall: (text: string) => void lines.push({ seq: ++seq, text }),
    tail: (count = KEEP) => lines.slice(-count),
    text: (count = KEEP) => lines.slice(-count).map((line) => plain(line.text)),
    reset() {
      rest = ''
      decoder = new StringDecoder('utf8')
      for (const question of questions) question.done(question.lines)
      questions.clear()
    },
    clear() {
      lines = []
    },
    ask(hides: RegExp, ends: RegExp | number, wait: number): Promise<string[]> {
      return new Promise((done) => {
        const question: Question = {
          hides,
          ends: typeof ends === 'number' ? (lines) => lines.length >= ends : (lines) => ends.test(lines.at(-1)!),
          lines: [],
          done: (found) => {
            clearTimeout(timer)
            done(found)
          },
        }
        const timer = setTimeout(() => {
          questions.delete(question)
          done(question.lines)
        }, wait)
        questions.add(question)
      })
    },
  }
}
