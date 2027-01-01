import {
  deeper,
  fieldOf,
  type Field,
  type Form,
  inDouble,
  type Item,
  keepItems,
  keyOf,
  NUMBER,
  sameNumber,
  tell,
  unescape,
  Unreadable,
} from './base.ts'

type Kind = 'text' | 'number' | 'switch'
interface Scalar {
  kind: Kind
  value: string
  literal: boolean
  to: number
}

const BARE = /[A-Za-z0-9_-]+/y
const WORD = /[^\s,\]}#=]+/y
const textFor = (value: string, literal: boolean) => (literal && !/['\p{Cc}]/u.test(value) ? `'${value}'` : inDouble(value))

export function readToml(text: string): Form {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const fields: Field[] = []
  const notes = new Map<string, string>()
  const closed: string[][] = []
  let path: string[] = []
  let hidden = false
  let comments: string[] = []
  let at = 0

  const match = (pattern: RegExp, from = at) => {
    pattern.lastIndex = from
    return pattern.exec(text)?.[0] ?? null
  }
  const blanks = () => {
    while (text[at] === ' ' || text[at] === '\t') at++
  }
  const endOfLine = (): string => {
    blanks()
    const found = match(/(#[^\r\n]*)?(?:\r?\n|$)/y)
    if (found === null) throw new Unreadable()
    at += found.length
    return found.trim().replace(/^#+\s?/, '')
  }
  const stringAt = (from: number): Scalar | null => {
    const sign = text[from]!
    if (text.startsWith(sign.repeat(3), from)) return null
    const found = match(sign === '"' ? /"(?:[^"\\\n]|\\[^\n])*"/y : /'[^'\n]*'/y, from)
    if (!found) throw new Unreadable()
    const inner = found.slice(1, -1)
    return { kind: 'text', value: sign === '"' ? unescape(inner) : inner, literal: sign === "'", to: from + found.length }
  }
  const keyParts = (): string[] => {
    const parts: string[] = []
    for (;;) {
      blanks()
      const sign = text[at]
      if (sign === '"' || sign === "'") {
        const found = stringAt(at)
        if (!found) throw new Unreadable()
        parts.push(found.value)
        at = found.to
      } else {
        const found = match(BARE)
        if (!found) throw new Unreadable()
        parts.push(found)
        at += found.length
      }
      blanks()
      if (text[at] !== '.') return parts
      at++
    }
  }
  const skipValue = () => {
    let depth = 0
    for (;;) {
      const sign = text[at]
      if (sign === undefined) break
      if (sign === '"' || sign === "'") {
        const long = sign.repeat(3)
        if (text.startsWith(long, at)) {
          const end = text.indexOf(long, at + 3)
          if (end < 0) throw new Unreadable()
          at = end + 3
          while (text[at] === sign) at++
        } else at = stringAt(at)!.to
        if (depth === 0) return
        continue
      }
      if (sign === '#' && depth > 0) {
        at += match(/[^\n]*/y)!.length
        continue
      }
      if (sign === '[' || sign === '{') depth++
      if ((sign === ']' || sign === '}') && --depth === 0) return void at++
      if (depth === 0 && (sign === '\n' || sign === '#')) return
      at++
    }
    if (depth > 0) throw new Unreadable()
  }
  const scalarAt = (from: number): Scalar | null => {
    const sign = text[from]!
    if (sign === '"' || sign === "'") return stringAt(from)
    const word = match(WORD, from)
    if (!word) return null
    const to = from + word.length
    if (word === 'true' || word === 'false') return { kind: 'switch', value: word, literal: false, to }
    return NUMBER.test(word) ? { kind: 'number', value: word, literal: false, to } : null
  }
  const list = (whole: string[]): boolean => {
    const from = at
    const items: (Item & Pick<Scalar, 'kind' | 'literal'>)[] = []
    let position = from + 1
    let first = position
    let last = position
    for (;;) {
      const gap = match(/(?:[\s,]|#[^\n]*\n)*/y, position)!
      if (gap.includes('#')) return false
      position += gap.length
      if (text[position] === ']') break
      const found = scalarAt(position)
      if (!found) return false
      if (items.length === 0) first = position
      items.push({ value: found.value, kind: found.kind, literal: found.literal, raw: text.slice(position, found.to) })
      position = last = found.to
    }
    const to = position + 1
    const lead = text.slice(from + 1, first)
    const ending = text.slice(last, position)
    const gap = lead.includes('\n') ? eol + lead.slice(lead.lastIndexOf('\n') + 1) : ' '
    const kind = items[0]?.kind ?? 'text'
    const fresh = (value: string) =>
      (kind === 'number' && NUMBER.test(value)) || (kind === 'switch' && /^(?:true|false)$/.test(value))
        ? kind === 'number'
          ? sameNumber(items[0]!.value, value)
          : value
        : textFor(value, items[0]?.literal ?? false)
    at = to
    const comment = endOfLine()
    fields.push(
      fieldOf(
        { path: whole, from, to, comments: [...comments, comment] },
        'list',
        items.map(({ value }) => value),
        (values: string[]) => (values.length === 0 ? '[]' : `[${lead}${keepItems(items, values, fresh).join(`,${gap}`)}${ending}]`),
      ),
    )
    return true
  }

  while (at < text.length) {
    blanks()
    const sign = text[at]
    if (sign === undefined) break
    if (sign === '\n' || sign === '\r') {
      endOfLine()
      comments = []
      continue
    }
    if (sign === '#') {
      const line = match(/[^\r\n]*/y)!
      at += line.length
      endOfLine()
      comments.push(line.replace(/^#+/, ''))
      continue
    }
    if (sign === '[') {
      const many = text[at + 1] === '['
      at += many ? 2 : 1
      path = deeper(keyParts())
      if (!text.startsWith(many ? ']]' : ']', at)) throw new Unreadable()
      at += many ? 2 : 1
      const { note } = tell([...comments, endOfLine()])
      if (note) notes.set(keyOf(path), note)
      hidden = many
      if (many && !closed.some((entry) => keyOf(entry) === keyOf(path))) closed.push(path)
      comments = []
      continue
    }
    const whole = deeper([...path, ...keyParts()])
    if (text[at] !== '=') throw new Unreadable()
    at++
    blanks()
    const from = at
    if (/[\r\n]/.test(text[from] ?? '\n')) throw new Unreadable()
    if (hidden) {
      skipValue()
      endOfLine()
    } else if (text[from] === '[') {
      if (!list(whole)) {
        closed.push(whole)
        at = from
        skipValue()
        endOfLine()
      }
    } else {
      const found = text[from] === '{' ? null : scalarAt(from)
      at = found?.to ?? from
      if (!found) skipValue()
      const comment = endOfLine()
      if (!found) closed.push(whole)
      else {
        const base = { path: whole, from, to: found.to, comments: [...comments, comment] }
        const { value, literal } = found
        if (found.kind === 'switch') fields.push(fieldOf(base, 'switch', value === 'true', (on: boolean) => String(on)))
        else if (found.kind === 'number') fields.push(fieldOf(base, 'number', value, (next: string) => sameNumber(value, next)))
        else fields.push(fieldOf(base, 'text', value, (next: string) => textFor(next, literal)))
      }
    }
    comments = []
  }
  return { fields, notes, closed }
}
