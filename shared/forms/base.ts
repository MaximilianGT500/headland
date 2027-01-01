export type FieldKind = 'switch' | 'number' | 'text' | 'list'
export type FieldValue = boolean | string | string[]

export interface Field {
  path: string[]
  kind: FieldKind
  value: FieldValue
  note: string
  min: number | null
  max: number | null
  whole: boolean
  options: string[]
  standard: string | null
  from: number
  to: number
  write: (value: never) => string
}

export interface Form {
  fields: Field[]
  notes: Map<string, string>
  closed: string[][]
}

export class Unreadable extends Error {}

export const keyOf = (path: string[]) => path.join('\u0000')
export const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/
export const isWhole = (raw: string) => /^[-+]?\d+$/.test(raw)

const NO_WORD = /^[^\p{L}\p{N}]*$/u
const EXTREME = 2_147_483_647
const RANGE = /^\s*(?:valid |allowed )?range\s*:\s*(.+)$/i
const VALUES = /^\s*(?:(?:allowed|valid|possible|available|accepted)\s+)?(?:values|options|choices)(?:\s+are)?\s*:\s*(.+)$/i
const VALUES_BELOW = /^\s*(?:(?:allowed|valid|possible|available|accepted)\s+)?(?:values|options|choices)(?:\s+are)?\s*:\s*$/i
const ONE_BELOW = /^\s*[-*]\s*["'`]?([\w.-]{1,40})["'`]?\s*(?:[:=–]|\s-\s|$)/
const STANDARD = /^\s*(?:the\s+)?default(?:\s+value)?\s*(?::|=|is)\s*(.+)$/i
const TAIL = /[[(]\s*((?:range|default|valid values|possible values|allowed values)\s*:.*)[\])]$/i
const LONG_LINE = 60
const LONGEST = 1000
const DRAWN = /[\s|+*#=-]/
const DEEPEST = 100

interface Told {
  note: string
  min: number | null
  max: number | null
  options: string[]
  standard: string | null
}

export const deeper = (path: string[]) => {
  if (path.length > DEEPEST) throw new Unreadable()
  return path
}

function undrawn(line: string): string {
  let from = 0
  let to = line.length
  while (from < to && DRAWN.test(line[from]!)) from++
  while (to > from && DRAWN.test(line[to - 1]!)) to--
  const isFrame = (part: string) => /[|+*#=]/.test(part)
  return line.slice(isFrame(line.slice(0, from)) ? from : 0, isFrame(line.slice(to)) ? to : line.length)
}

const bare = (text: string) => text.trim().replace(/^(["'`])(.*)\1$/, '$2')

function usual(text: string, kind: FieldKind): string | null {
  const word = bare(text.replace(/\.$/, ''))
  if (kind === 'number') return /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?=[\s.,;)]|$)/.exec(word)?.[0] ?? null
  if (kind === 'switch') {
    const on = /^(?:(true|yes|on|enabled)|false|no|off|disabled)\b/i.exec(word)
    return on && String(Boolean(on[1]))
  }
  const quoted = /^(["'`])([^"'`]*)\1/.exec(text.trim())
  return kind === 'text' ? (quoted ? quoted[2]! : /^\S{1,60}$/.test(word) ? word : null) : null
}

function rangeOf(text: string): [min: number | null, max: number | null] | null {
  const between = /^\[?\s*(-?[\d.]+(?:E[-+]?\d+)?)\s*(?:~|\.\.\.?|to|,|–|-)\s*(-?[\d.]+(?:E[-+]?\d+)?)\s*\]?$/i.exec(text.trim())
  const over = /^>=?\s*(-?[\d.]+)$/.exec(text.trim())
  const under = /^<=?\s*(-?[\d.]+)$/.exec(text.trim())
  const [low, high] = between
    ? [Number(between[1]), Number(between[2])]
    : over
      ? [Number(over[1]), null]
      : [null, under && Number(under[1])]
  if ((low === null && high === null) || Number.isNaN(low) || Number.isNaN(high)) return null
  return [low === null || low <= -EXTREME ? null : low, high === null || high >= EXTREME ? null : high]
}

const optionsOf = (text: string) => {
  const parts = text
    .replace(/[.\s]+$/, '')
    .replace(/^\[(.*)\]$/, '$1')
    .split(/\s*(?:,|\||\s\/\s|\/|\sor\s|\sand\s)\s*/)
    .map(bare)
    .filter(Boolean)
  return parts.length > 1 && parts.every((part) => part.length <= 40) ? parts : []
}

function flow(lines: string[]): string {
  let text = ''
  let last = ''
  for (const line of lines) {
    const next = line.trim()
    const goesOn = last.length >= LONG_LINE && /^[\p{Ll}\p{N}(„"'`]/u.test(next) && !/^\d+[.)]\s/.test(next)
    text += text === '' ? next : goesOn ? ` ${next}` : `\n${next}`
    last = next
  }
  return text
}

export function tell(raw: string[], kind: FieldKind | null = null): Told {
  const told: Told = { note: '', min: null, max: null, options: [], standard: null }
  const lines: string[] = []
  const below: string[] = []
  let listing = false
  const learn = (line: string): boolean => {
    const range = RANGE.exec(line)
    const ends = range && rangeOf(range[1]!)
    if (ends) {
      ;[told.min, told.max] = ends
      return true
    }
    const values = VALUES.exec(line)
    const options = values ? optionsOf(values[1]!) : []
    if (options.length > 0) {
      told.options = options
      return true
    }
    const standard = STANDARD.exec(line)?.[1]
    const word = standard && kind ? usual(standard, kind) : null
    if (word === null) return false
    told.standard = word
    return standard!.length < 40
  }
  for (const entry of raw) {
    if (NO_WORD.test(entry)) continue
    if (entry.length > LONGEST) {
      lines.push(entry.trim())
      continue
    }
    const item = listing ? ONE_BELOW.exec(entry)?.[1] : undefined
    if (item) below.push(item)
    if (VALUES_BELOW.test(entry)) listing = true
    const line = undrawn(entry)
    const tail = /[\])]\s*$/.test(line.slice(-LONGEST)) ? TAIL.exec(line.trimEnd()) : null
    const parts = tail ? tail[1]!.split(/,\s*(?=(?:default|range|valid values|possible values|allowed values)\s*:)/i) : []
    const rest = tail && parts.map(learn).some(Boolean) ? line.slice(0, tail.index).trimEnd() : line
    if (rest.trim() !== '' && !learn(rest)) lines.push(rest)
  }
  if (told.options.length === 0 && below.length > 1) told.options = below
  return { ...told, note: flow(lines) }
}

export function fieldOf(
  base: { path: string[]; from: number; to: number; comments: string[] },
  kind: FieldKind,
  value: FieldValue,
  write: Field['write'],
): Field {
  const { path, from, to, comments } = base
  const { note, min, max, options, standard } = tell(comments, kind)
  const number = kind === 'number'
  const known = typeof value === 'string' && !number && options.some((option) => option.toLowerCase() === value.toLowerCase())
  return {
    path,
    kind,
    value,
    note,
    min: number ? min : null,
    max: number ? max : null,
    whole: number && isWhole(String(value)) && (min === null || Number.isInteger(min)) && (max === null || Number.isInteger(max)),
    options: known ? options.map((option) => (option.toLowerCase() === value.toLowerCase() ? value : option)) : [],
    standard,
    from,
    to,
    write,
  }
}

export interface Item {
  value: string
  raw: string
}
export function keepItems(before: Item[], after: string[], fresh: (value: string) => string): string[] {
  let head = 0
  while (head < before.length && head < after.length && before[head]!.value === after[head]) head++
  let tail = 0
  while (tail < before.length - head && tail < after.length - head && before.at(-1 - tail)!.value === after.at(-1 - tail)) tail++
  return after.map((value, index) =>
    index < head ? before[index]!.raw : index >= after.length - tail ? before[before.length - (after.length - index)]!.raw : fresh(value),
  )
}

const ESCAPES: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', '0': '\0', v: '\v', e: '\u001b', a: '\u0007' }
export const unescape = (text: string) =>
  text.replace(/\\(?:u([\da-fA-F]{4})|x([\da-fA-F]{2})|U([\da-fA-F]{8})|(\r?\n)[ \t]*|([\s\S]))/g, (_all, four, two, eight, line, sign) =>
    (four ?? two ?? eight) ? String.fromCodePoint(parseInt(four ?? two ?? eight, 16)) : line ? '' : (ESCAPES[sign] ?? sign),
  )
export const inDouble = (text: string) => JSON.stringify(text)

export const sameNumber = (old: string, next: string) => (old.includes('.') && isWhole(next) ? `${next}.0` : next)
