import {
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
type Style = 'double' | 'single' | 'none'
interface Scalar {
  kind: Kind
  value: string
  style: Style
  to: number
}

const SAFE = /^[\p{L}\p{N}_./-](?:[\p{L}\p{N}_./ -]*[\p{L}\p{N}_./-])?$/u
const WORD = /^(?:true|false|null|yes|no|on|off|include\b.*)$/i
const textFor = (value: string, style: Style) => {
  if (style === 'none' && SAFE.test(value) && !value.includes('//') && !WORD.test(value) && !NUMBER.test(value)) return value
  return style === 'single' ? `'${inDouble(value).slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'` : inDouble(value)
}

export function readBraces(text: string, loose: boolean): Form {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const fields: Field[] = []
  const notes = new Map<string, string>()
  const closed: string[][] = []
  let comments: string[] = []
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0

  const isComment = (from: number) => text.startsWith('//', from) || text.startsWith('/*', from) || (loose && text[from] === '#')
  const comment = (): string => {
    if (text.startsWith('/*', at)) {
      const end = text.indexOf('*/', at + 2)
      if (end < 0) throw new Unreadable()
      const inner = text.slice(at + 2, end)
      at = end + 2
      return inner
    }
    const end = text.indexOf('\n', at)
    const inner = text.slice(at, end < 0 ? text.length : end)
    at = end < 0 ? text.length : end
    return inner.replace(/^(?:\/\/+|#+)/, '').trimEnd()
  }
  const blanks = () => {
    while (/[^\S\n]/.test(text[at] ?? '')) at++
  }
  const gap = () => {
    let fresh = false
    for (;;) {
      blanks()
      if (text[at] === '\n') {
        if (fresh) comments = []
        fresh = true
        at++
      } else if (at < text.length && isComment(at)) {
        comments.push(
          ...comment()
            .split('\n')
            .map((line) => line.replace(/^\s*\*+\s?/, '')),
        )
        fresh = false
      } else return
    }
  }
  const isQuote = (sign: string | undefined) => sign === '"' || (!loose && sign === "'")
  const stringAt = (from: number): Scalar | null => {
    const sign = text[from]!
    if (text.startsWith('"""', from)) return null
    const pattern = sign === '"' ? /"(?:[^"\\\n]|\\[\s\S])*"/y : /'(?:[^'\\\n]|\\[\s\S])*'/y
    pattern.lastIndex = from
    const found = pattern.exec(text)?.[0]
    if (!found) throw new Unreadable()
    return { kind: 'text', value: unescape(found.slice(1, -1)), style: sign === '"' ? 'double' : 'single', to: from + found.length }
  }
  const scalarAt = (from: number): Scalar | null => {
    const sign = text[from]!
    if (isQuote(sign)) return stringAt(from)
    let to = from
    while (
      to < text.length &&
      !/[,\]}\n]/.test(text[to]!) &&
      !(isComment(to) && (!loose || text[to] === '#' || /\s/.test(text[to - 1] ?? ' ')))
    )
      to++
    const value = text.slice(from, to).trimEnd()
    to = from + value.length
    if (value === 'true' || value === 'false') return { kind: 'switch', value, style: 'none', to }
    if (NUMBER.test(value)) return { kind: 'number', value, style: 'none', to }
    return loose && value !== '' && !/[${}[\]"\\`]/.test(value) ? { kind: 'text', value, style: 'none', to } : null
  }
  const skipValue = () => {
    let depth = 0
    for (;;) {
      const sign = text[at]
      if (sign === undefined) {
        if (depth > 0) throw new Unreadable()
        return
      }
      if (text.startsWith('"""', at)) {
        const end = text.indexOf('"""', at + 3)
        if (end < 0) throw new Unreadable()
        at = end + 3
      } else if (isQuote(sign)) at = stringAt(at)!.to
      else if (isComment(at)) {
        if (depth === 0) return
        comment()
      } else {
        if (depth === 0 && /[,\]}\n]/.test(sign)) return
        if (sign === '[' || sign === '{') depth++
        if (sign === ']' || sign === '}') depth--
        at++
      }
    }
  }
  const ending = (): string[] => {
    blanks()
    if (text[at] === ',') {
      at++
      blanks()
    }
    return at < text.length && isComment(at) ? comment().split('\n') : []
  }
  const add = (field: Field) => void fields.push(field)

  const list = (path: string[]): boolean => {
    const from = at
    const before = comments
    const items: (Item & Pick<Scalar, 'kind' | 'style'>)[] = []
    let position = from + 1
    let first = position
    let last = position
    for (;;) {
      while (/[\s,]/.test(text[position] ?? '')) position++
      if (text[position] === undefined) throw new Unreadable()
      if (text[position] === ']') break
      const found = isComment(position) || /[[{]/.test(text[position]!) ? null : scalarAt(position)
      if (!found) return false
      if (items.length === 0) first = position
      items.push({ value: found.value, kind: found.kind, style: found.style, raw: text.slice(position, found.to) })
      position = last = found.to
      while (/[^\S\n]/.test(text[position] ?? '')) position++
      if (!/[,\]\n]/.test(text[position] ?? '')) return false
    }
    const lead = text.slice(from + 1, first)
    const tail = text.slice(last, position)
    const split = lead.includes('\n') ? eol + lead.slice(lead.lastIndexOf('\n') + 1) : ' '
    const comma = items.length > 1 && !text.slice(first, last).includes(',') ? '' : ','
    const { kind = 'text', style = 'double' } = items[0] ?? {}
    const fresh = (value: string) =>
      (kind === 'number' && NUMBER.test(value)) || (kind === 'switch' && /^(?:true|false)$/.test(value)) ? value : textFor(value, style)
    at = position + 1
    const base = { path, from, to: at, comments: [...before, ...ending()] }
    add(
      fieldOf(
        base,
        'list',
        items.map(({ value }) => value),
        (values: string[]) => (values.length === 0 ? '[]' : `[${lead}${keepItems(items, values, fresh).join(comma + split)}${tail}]`),
      ),
    )
    return true
  }
  const value = (path: string[]) => {
    const from = at
    if (text[at] === '{') {
      const { note } = tell(comments)
      if (note) notes.set(keyOf(path), note)
      at++
      comments = []
      group(path, true)
      ending()
      return
    }
    const found = text[at] === '[' ? (list(path) ? undefined : null) : scalarAt(at)
    if (found === undefined) return
    if (found) {
      at = found.to
      blanks()
      if (!/[,\]}\n]/.test(text[at] ?? '\n') && !isComment(at)) {
        if (!loose) throw new Unreadable()
      } else {
        const base = { path, from, to: found.to, comments: [...comments, ...ending()] }
        const { kind, style, value: old } = found
        if (kind === 'switch') add(fieldOf(base, 'switch', old === 'true', (on: boolean) => String(on)))
        else if (kind === 'number') add(fieldOf(base, 'number', old, (next: string) => (loose ? next : sameNumber(old, next))))
        else add(fieldOf(base, 'text', old, (next: string) => textFor(next, style)))
        return
      }
    }
    closed.push(path)
    at = from
    skipValue()
    if (at === from) throw new Unreadable()
    ending()
  }
  const keyAt = (): string[] => {
    const sign = text[at]!
    if (isQuote(sign)) {
      const found = stringAt(at)
      if (!found) throw new Unreadable()
      at = found.to
      return [found.value]
    }
    const pattern = loose ? /[^\s:={}[\],"'#]+/y : /[\p{L}\p{N}_$]+/uy
    pattern.lastIndex = at
    const found = pattern.exec(text)?.[0]
    if (!found) throw new Unreadable()
    at += found.length
    return loose ? found.split('.') : [found]
  }
  const group = (path: string[], braced: boolean) => {
    for (;;) {
      gap()
      if (text[at] === ',') {
        at++
        continue
      }
      if (at >= text.length) {
        if (braced) throw new Unreadable()
        return
      }
      if (text[at] === '}') {
        if (!braced) throw new Unreadable()
        at++
        comments = []
        return
      }
      if (loose && /^include\s/.test(text.slice(at, at + 8))) {
        skipValue()
        comments = []
        continue
      }
      const whole = [...path, ...keyAt()]
      blanks()
      if (loose && text.startsWith('+=', at)) throw new Unreadable()
      if (text[at] === ':' || (loose && text[at] === '=')) {
        at++
        while (/\s/.test(text[at] ?? '')) at++
        if (at >= text.length) throw new Unreadable()
        if (isComment(at)) throw new Unreadable()
      } else if (!loose || text[at] !== '{') throw new Unreadable()
      value(whole)
      comments = []
    }
  }

  gap()
  if (text[at] === '{') {
    at++
    comments = []
    group([], true)
    gap()
    if (at < text.length) throw new Unreadable()
  } else if (loose) group([], false)
  else throw new Unreadable()
  return { fields, notes, closed }
}
