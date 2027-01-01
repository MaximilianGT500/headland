import { fieldOf, type Field, type Form, type Item, keepItems, keyOf, NUMBER, sameNumber, tell, unescape, Unreadable } from './base.ts'

const STAMP = /^\s*\w{3} \w{3} \d\d \d\d:\d\d:\d\d \S+ \d{4}\s*$/
interface Line {
  from: number
  to: number
  text: string
}
const linesOf = (text: string): Line[] => {
  const lines: Line[] = []
  let from = 0
  for (const { index: to, 0: end } of text.matchAll(/\r\n|\n|\r|$/g)) {
    if (from === text.length) break
    lines.push({ from, to, text: text.slice(from, to) })
    from = to + end.length
  }
  return lines
}

const withoutHashes = (line: string) => {
  let from = 0
  let to = line.length
  while (line[from] === '#') from++
  while (to > from && line[to - 1] === '#') to--
  return line.slice(from, to)
}

const asProperty = (value: string) =>
  value
    .replaceAll('\\', '\\\\')
    .replace(/^ /, '\\ ')
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r')
    .replaceAll('\t', '\\t')
    .replace(/[^\x20-\x7e\xa0-\xff]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)

export function readProperties(text: string, before: Form | null): Form {
  const fields: Field[] = []
  let comments: string[] = []
  const lines = linesOf(text)
  for (let at = 0; at < lines.length; at++) {
    const { from, text: line } = lines[at]!
    const body = line.trimStart()
    if (body === '') {
      comments = []
      continue
    }
    if (body.startsWith('#') || body.startsWith('!')) {
      if (STAMP.test(body.slice(1))) comments = []
      else comments.push(body.replace(/^[#!]+/, ''))
      continue
    }
    while (/(?:^|[^\\])(?:\\\\)*\\$/.test(lines[at]!.text) && at + 1 < lines.length) at++
    const { to } = lines[at]!
    const whole = text.slice(from, to)
    const match = /^\s*((?:[^\s\\:=]|\\[\s\S])+)(?:[ \t\f]*[:=][ \t\f]*|[ \t\f]+|$)/.exec(whole)
    if (!match) throw new Unreadable()
    const start = from + match[0].length
    const value = unescape(text.slice(start, to))
    const base = { path: [unescape(match[1]!)], from: start, to, comments }
    const known = before?.fields[fields.length]?.kind
    if (known !== 'text' && (value === 'true' || value === 'false'))
      fields.push(fieldOf(base, 'switch', value === 'true', (on: boolean) => String(on)))
    else if (known !== 'text' && NUMBER.test(value)) fields.push(fieldOf(base, 'number', value, (next: string) => next))
    else fields.push(fieldOf(base, 'text', value, asProperty))
    comments = []
  }
  return { fields, notes: new Map(), closed: [] }
}

export function readForge(text: string): Form {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const fields: Field[] = []
  const notes = new Map<string, string>()
  const path: string[] = []
  let comments: string[] = []
  const lines = linesOf(text)
  for (let at = 0; at < lines.length; at++) {
    const { from, to, text: line } = lines[at]!
    const body = line.trim()
    if (body === '') continue
    if (body.startsWith('#')) {
      comments.push(withoutHashes(body))
      continue
    }
    if (body === '}') {
      if (path.pop() === undefined) throw new Unreadable()
      comments = []
      continue
    }
    const group = /^(?:"([^"]+)"|([\w.-]+))\s*\{$/.exec(body)
    if (group) {
      const name = group[1] ?? group[2]!
      path.push(name)
      const { note } = tell(comments.filter((entry) => ![name.toLowerCase(), 'configuration file'].includes(entry.trim().toLowerCase())))
      if (note) notes.set(keyOf(path), note)
      comments = []
      continue
    }
    if (/^~/.test(body)) continue
    const match = /^(\s*)([BIDSCMZ]):(?:"([^"]*)"\s*|([^=<"]+))(=|<\s*$)/.exec(line)
    if (!match) throw new Unreadable()
    const [head, pad = '', kind, quoted, bare, sign] = match
    const base = { path: [...path, quoted ?? bare!.trim()], from: from + head.length, to, comments }
    if (sign === '=') {
      const value = line.slice(head.length)
      if (kind === 'B' && /^(?:true|false)$/.test(value))
        fields.push(fieldOf(base, 'switch', value === 'true', (on: boolean) => String(on)))
      else if (NUMBER.test(value) && (kind === 'I' || kind === 'D'))
        fields.push(fieldOf(base, 'number', value, (next: string) => (kind === 'D' ? sameNumber(value, next) : next)))
      else fields.push(fieldOf(base, 'text', value, (next: string) => next.replace(/\s*\n\s*/g, ' ')))
    } else {
      const items: Item[] = []
      let end = at + 1
      while (end < lines.length && lines[end]!.text.trim() !== '>') {
        const raw = lines[end]!.text
        items.push({ value: raw.trim(), raw })
        end++
      }
      if (end >= lines.length) throw new Unreadable()
      const inner = items[0]?.raw.match(/^\s*/)?.[0] ?? `${pad}    `
      fields.push(
        fieldOf(
          { ...base, to: lines[end]!.from },
          'list',
          items.map(({ value }) => value),
          (values: string[]) =>
            eol +
            keepItems(items, values, (value) => inner + value)
              .map((entry) => entry + eol)
              .join(''),
        ),
      )
      at = end
    }
    comments = []
  }
  if (path.length > 0) throw new Unreadable()
  return { fields, notes, closed: [] }
}
