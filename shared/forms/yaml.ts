import {
  fieldOf,
  type Field,
  type FieldValue,
  type Form,
  inDouble,
  type Item,
  keepItems,
  keyOf,
  NUMBER,
  tell,
  unescape,
  Unreadable,
} from './base.ts'

const PAIRS: Record<string, string> = { true: 'false', yes: 'no', on: 'off' }
const YES = /^(?:true|True|TRUE|yes|Yes|YES|on|On|ON)$/
const NO = /^(?:false|False|FALSE|no|No|NO|off|Off|OFF)$/
const NOTHING = /^(?:~|null|Null|NULL|)$/
const MISREAD =
  /^(?:[-+]?[\d_.]+(?:[eE][-+]?\d+)?|[-+]?\d+(?::[0-5]?\d)+(?:\.\d*)?|0[xob][\da-fA-F_]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)|\d{4}-\d\d?-\d\d?.*|<<|=|[yYnN])$/

interface Line {
  from: number
  to: number
  indent: number
  body: string
}
type Style = 'plain' | 'single' | 'double'
interface Entry extends Item {
  style: Style
}
interface Scalar {
  value: string
  style: Style
  to: number
  next: number
  comment: string
}

const linesOf = (text: string): Line[] => {
  const lines: Line[] = []
  let from = 0
  while (from <= text.length) {
    const end = text.indexOf('\n', from)
    const stop = end < 0 ? text.length : end
    const to = text[stop - 1] === '\r' && stop > from ? stop - 1 : stop
    const whole = text.slice(from, to)
    const indent = whole.length - whole.trimStart().length
    if (whole.slice(0, indent).includes('\t') && whole.trim() !== '' && !whole.trimStart().startsWith('#')) throw new Unreadable()
    lines.push({ from, to, indent, body: whole.trim() })
    if (end < 0) break
    from = end + 1
  }
  return lines
}
const empty = (line: Line) => line.body === '' || line.body.startsWith('#')
const isItem = ({ body }: Line) => body === '-' || body.startsWith('- ')

function readKey(body: string): { key: string; end: number } | null {
  const sign = body[0]
  if (sign === '"' || sign === "'") {
    const match = sign === '"' ? /^"((?:[^"\\]|\\.)*)"\s*:(?=\s|$)/.exec(body) : /^'((?:[^']|'')*)'\s*:(?=\s|$)/.exec(body)
    return match && { key: sign === '"' ? unescape(match[1]!) : match[1]!.replaceAll("''", "'"), end: match[0].length }
  }
  const match = /^(?![[\]{},#&*!|>%@`]|[-?:](?:\s|$))((?:(?!:(?:\s|$)|\s#).)+):(?=\s|$)/.exec(body)
  return match && { key: match[1]!.trim(), end: match[0].length }
}

const fold = (parts: string[]) => {
  let text = parts[0]!
  let gap = 0
  for (const next of parts.slice(1)) {
    if (next === '') gap++
    else {
      text += gap > 0 ? '\n'.repeat(gap) + next : ` ${next}`
      gap = 0
    }
  }
  return text
}

const plainly = (value: string, inside: boolean) =>
  value !== '' &&
  value === value.trim() &&
  !/^[-?:](?:\s|$)|^[,[\]{}#&*!|>'"%@`]|:(?:\s|$)|\s#|[\p{Cc}\u2028\u2029]/u.test(value) &&
  !(inside && /[,[\]{}]/.test(value)) &&
  !YES.test(value) &&
  !NO.test(value) &&
  !NOTHING.test(value) &&
  !MISREAD.test(value)
const inSingle = (value: string) => `'${value.replaceAll("'", "''")}'`
const scalarFor = (value: string, style: Style, inside = false) => {
  if (/[\p{Cc}\u2028\u2029]/u.test(value) || style === 'double') return inDouble(value)
  return style === 'plain' && plainly(value, inside) ? value : inSingle(value)
}
const switchFor = (old: string, on: boolean) => {
  const lower = old.toLowerCase()
  const [yes, no] = Object.entries(PAIRS).find(([one, other]) => one === lower || other === lower)!
  const word = on ? yes : no
  return old === old.toUpperCase() ? word.toUpperCase() : /^[A-Z]/.test(old) ? word[0]!.toUpperCase() + word.slice(1) : word
}

export function readYaml(text: string): Form {
  const lines = linesOf(text)
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const fields: Field[] = []
  const notes = new Map<string, string>()
  const closed: string[][] = []
  const frames: { indent: number; path: string[] }[] = [{ indent: -1, path: [] }]
  let comments: string[] = []
  let at = 0

  const lineAt = (position: number) => {
    let low = 0
    let high = lines.length - 1
    while (low < high) {
      const middle = (low + high) >> 1
      if (position > lines[middle]!.to) low = middle + 1
      else high = middle
    }
    return position >= lines[low]!.from ? low : low - 1
  }
  const rest = (position: number, row: number): string => {
    const tail = text.slice(position, lines[row]!.to)
    if (!/^\s*(?:#.*)?$/.test(tail) || (tail.trim() !== '' && !/^\s/.test(tail))) throw new Unreadable()
    return tail.trim().replace(/^#+\s?/, '')
  }
  const quotedAt = (from: number): { value: string; style: Style; to: number } => {
    const double = text[from] === '"'
    const pattern = double ? /"((?:[^"\\]|\\[\s\S])*)"/y : /'((?:[^']|'')*)'/y
    pattern.lastIndex = from
    const match = pattern.exec(text)
    if (!match) throw new Unreadable()
    const parts = (double ? match[1]!.replace(/\\\r?\n[ \t]*/g, '') : match[1]!).split(/\r?\n/)
    const last = parts.length - 1
    const whole = fold(
      parts.map((part, index) => (last === 0 ? part : index === 0 ? part.trimEnd() : index === last ? part.trimStart() : part.trim())),
    )
    return {
      value: double ? unescape(whole) : whole.replaceAll("''", "'"),
      style: double ? 'double' : 'single',
      to: from + match[0].length,
    }
  }
  const quoted = (from: number): Scalar => {
    const found = quotedAt(from)
    const row = lineAt(found.to)
    return { ...found, next: row + 1, comment: rest(found.to, row) }
  }
  const plain = (from: number, row: number, indent: number): Scalar => {
    const { to } = lines[row]!
    const whole = text.slice(from, to)
    const mark = whole.search(/\s#/)
    const bare = mark < 0 ? whole : whole.slice(0, mark).trimEnd()
    const comment = mark < 0 ? '' : whole.slice(mark + 2)
    const parts = [bare.trimEnd()]
    let end = from + parts[0]!.length
    let next = row + 1
    if (comment === '' && bare.length === to - from)
      for (let look = next; look < lines.length; look++) {
        const line = lines[look]!
        if (line.body === '') {
          parts.push('')
          continue
        }
        if (line.indent <= indent || line.body.startsWith('#')) break
        if (readKey(line.body)) throw new Unreadable()
        parts.push(line.body)
        end = line.to
        next = look + 1
      }
    while (parts.at(-1) === '') parts.pop()
    return { value: fold(parts.length > 0 ? parts : ['']), style: 'plain', to: end, next, comment: comment.trim() }
  }
  const scalar = (from: number, row: number, indent: number): Scalar | null => {
    const sign = text[from]!
    if (sign === '"' || sign === "'") return quoted(from)
    if (/[[\]{}&*!|>%@`,]/.test(sign)) return null
    return plain(from, row, indent)
  }
  const balanced = (from: number): number => {
    let depth = 0
    for (let position = from; position < text.length; position++) {
      const sign = text[position]!
      if ((sign === '"' || sign === "'") && /[\s,[{:]/.test(text[position - 1] ?? ' ')) position = quotedAt(position).to - 1
      else if (sign === '[' || sign === '{') depth++
      else if ((sign === ']' || sign === '}') && --depth === 0) return position + 1
    }
    throw new Unreadable()
  }
  const skipBelow = (row: number, indent: number) => {
    let next = row
    while (
      next < lines.length &&
      (lines[next]!.body === '' || lines[next]!.indent > indent || (lines[next]!.indent === indent && isItem(lines[next]!)))
    )
      next++
    return next
  }

  const flowItems = (from: number, to: number): Entry[] | null => {
    const items: Entry[] = []
    let position = from
    for (;;) {
      while (position < to && /[\s,]/.test(text[position]!)) position++
      if (position >= to) return items
      const start = position
      if (/[[{&*!#]/.test(text[start]!)) return null
      if (/["']/.test(text[start]!)) {
        const { value, style, to: end } = quotedAt(start)
        items.push({ value, style, raw: text.slice(start, end) })
        position = end
        continue
      }
      while (position < to && !/[,\n]/.test(text[position]!)) position++
      const value = text.slice(start, position).trim()
      if (/:(?:\s|$)|\s#/.test(value)) return null
      items.push({ value, style: 'plain', raw: value })
    }
  }
  const listField = (
    base: { path: string[]; from: number; to: number; comments: string[] },
    items: Entry[],
    before: string | null,
    write: (items: string[]) => string,
  ) => {
    const style = items[0]?.style ?? 'plain'
    const numeric = items.length > 0 && items.every((item) => item.style === 'plain' && NUMBER.test(item.value))
    const fresh = (value: string) => (before ?? '') + (numeric && NUMBER.test(value) ? value : scalarFor(value, style, before === null))
    fields.push(
      fieldOf(
        base,
        'list',
        items.map(({ value }) => value),
        (values: string[]) => write(keepItems(items, values, fresh)),
      ),
    )
  }
  const flowList = (path: string[], from: number): number => {
    const to = balanced(from)
    const row = lineAt(to)
    const comment = rest(to, row)
    const items = flowItems(from + 1, to - 1)
    if (items) listField({ path, from, to, comments: [...comments, comment] }, items, null, (values) => `[${values.join(', ')}]`)
    else closed.push(path)
    return row + 1
  }
  const blockList = (path: string[], colon: number, row: number, owner: number): number => {
    const { indent } = lines[row]!
    const items: Entry[] = []
    let look = row
    let next = row
    let last = colon
    while (look < lines.length) {
      const line = lines[look]!
      if (empty(line)) {
        look++
        continue
      }
      if (line.indent !== indent || !isItem(line)) break
      const gap = /^-\s*/.exec(line.body)![0].length
      const inner = line.body.slice(gap)
      const found =
        inner === '' || isItem({ ...line, body: inner }) || readKey(inner) ? null : scalar(line.from + indent + gap, look, indent)
      if (!found) {
        closed.push(path)
        return skipBelow(row, owner)
      }
      last = found.comment === '' ? found.to : lines[lineAt(found.to)]!.to
      items.push({ value: found.value, style: found.style, raw: text.slice(lines[next]!.from, last) })
      look = next = found.next
    }
    const lead = text.slice(colon, lines[row]!.from)
    listField({ path, from: colon, to: last, comments }, items, `${' '.repeat(indent)}- `, (values) =>
      values.length === 0 ? ` []${lead.trimEnd()}` : lead + values.join(eol),
    )
    return next
  }

  while (at < lines.length) {
    const line = lines[at]!
    if (line.body === '') {
      comments = []
      at++
      continue
    }
    if (line.body.startsWith('#')) {
      comments.push(line.body.replace(/^#+/, ''))
      at++
      continue
    }
    if (/^(?:---|\.\.\.)(?:\s|$)/.test(line.body) || line.body.startsWith('%')) {
      at++
      continue
    }
    while (frames.at(-1)!.indent >= line.indent) frames.pop()
    if (isItem(line)) throw new Unreadable()
    const found = readKey(line.body)
    if (!found) throw new Unreadable()
    const path = [...frames.at(-1)!.path, found.key]
    const colon = line.from + line.indent + found.end
    const after = text.slice(colon, line.to)
    const from = colon + (after.length - after.trimStart().length)
    const value = after.trim()
    if (value === '' || value.startsWith('#')) {
      let look = at + 1
      while (look < lines.length && empty(lines[look]!)) look++
      const next = lines[look]
      if (next && isItem(next) && next.indent >= line.indent) at = blockList(path, colon, look, line.indent)
      else if (next && next.indent > line.indent) {
        const { note } = tell([...comments, value.slice(1)])
        if (note) notes.set(keyOf(path), note)
        frames.push({ indent: line.indent, path })
        at++
      } else {
        fields.push(
          fieldOf({ path, from: colon, to: colon, comments: [...comments, value.slice(1)] }, 'text', '', (next: string) =>
            next === '' ? '' : ` ${scalarFor(next, 'plain')}`,
          ),
        )
        at++
      }
      comments = []
      continue
    }
    if (value.startsWith('[')) at = flowList(path, from)
    else if (value.startsWith('{')) {
      closed.push(path)
      at = lineAt(balanced(from)) + 1
    } else {
      const read = scalar(from, at, line.indent)
      if (!read) {
        closed.push(path)
        at = skipBelow(at + 1, line.indent)
      } else {
        const base = { path, from, to: read.to, comments: [...comments, read.comment] }
        const { style, value: old } = read
        if (style === 'plain' && (YES.test(old) || NO.test(old)))
          fields.push(fieldOf(base, 'switch', YES.test(old), (on: boolean) => switchFor(old, on)))
        else if (style === 'plain' && NUMBER.test(old)) fields.push(fieldOf(base, 'number', old, (next: string) => next))
        else
          fields.push(
            fieldOf(base, 'text', style === 'plain' && NOTHING.test(old) ? '' : old, (next: FieldValue) => scalarFor(String(next), style)),
          )
        at = read.next
      }
    }
    comments = []
  }
  return { fields, notes, closed }
}
