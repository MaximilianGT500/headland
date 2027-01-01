export type Paint = 'plain' | 'good' | 'wait' | 'fail' | 'faint' | 'soft'

export interface Span {
  text: string
  paint: Paint
  bold: boolean
}

export type Weight = 'info' | 'warn' | 'error'

export interface LogLine {
  seq: number
  time: string | null
  weight: Weight
  head: string
  chat: boolean
  plain: string
  spans: Span[]
}

const CODE = /\u001b\[([\d;]*)m/g
const REST = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[@-Z\\-_]/g
const HEAD =
  /^\[(?:\S+ )?(\d\d:\d\d:\d\d)(?:\.\d+)?(?: ([A-Z]+))?\](?: \[([^\]]*?)\/([A-Z]+)\])?(?: \[([^\]]*)\](?=:)| \(([^)]*)\)(?= ))?:? /

const SYSTEM = 'System chat: '

const BASIC: Record<number, Paint> = {
  30: 'faint',
  31: 'fail',
  32: 'good',
  33: 'wait',
  90: 'faint',
  91: 'fail',
  92: 'good',
  93: 'wait',
  37: 'soft',
}

function nearest(red: number, green: number, blue: number): Paint {
  const high = Math.max(red, green, blue)
  const low = Math.min(red, green, blue)
  if (high - low < 60) return high < 110 ? 'faint' : high < 200 ? 'soft' : 'plain'
  if (red === high && green < red * 0.55) return 'fail'
  if (red === high && blue < red * 0.6) return 'wait'
  if (green === high && blue < green * 0.8) return 'good'
  return 'plain'
}

export function spansOf(raw: string): Span[] {
  const spans: Span[] = []
  let paint: Paint = 'plain'
  let bold = false
  let start = 0
  const push = (text: string) => {
    const clean = text.replace(REST, '')
    if (clean) spans.push({ text: clean, paint, bold })
  }
  for (const match of raw.matchAll(CODE)) {
    push(raw.slice(start, match.index))
    start = match.index + match[0].length
    const codes = (match[1] || '0').split(';').map(Number)
    for (let index = 0; index < codes.length; index++) {
      const code = codes[index]!
      if (code === 0) {
        paint = 'plain'
        bold = false
      } else if (code === 1) bold = true
      else if (code === 38 && codes[index + 1] === 2) {
        paint = nearest(codes[index + 2] ?? 0, codes[index + 3] ?? 0, codes[index + 4] ?? 0)
        index += 4
      } else if (code === 38 && codes[index + 1] === 5) index += 2
      else if (code === 39) paint = 'plain'
      else if (BASIC[code]) paint = BASIC[code]
      else if (code >= 34 && code <= 97) paint = 'plain'
    }
  }
  push(raw.slice(start))
  return spans
}

function cutHead(spans: Span[], length: number): Span[] {
  let left = length
  return spans.flatMap((span) => {
    if (left <= 0) return [span]
    const text = span.text.slice(left)
    left -= span.text.length
    return text ? [{ ...span, text }] : []
  })
}

export function readLog({ seq, text }: { seq: number; text: string }, before: Weight = 'info'): LogLine {
  const spans = spansOf(text)
  const whole = spans.map((span) => span.text).join('')
  const match = HEAD.exec(whole)
  const level = match?.[4] ?? match?.[2]
  const weight: Weight = !match
    ? /^\s+at |^Caused by|^\S+(?:Exception|Error)\b/.test(whole)
      ? 'error'
      : before === 'error'
        ? 'error'
        : 'info'
    : level === 'WARN'
      ? 'warn'
      : /ERROR|FATAL|SEVERE/.test(level ?? '')
        ? 'error'
        : 'info'
  const head = match ? match[0].length + (whole.startsWith(SYSTEM, match[0].length) ? SYSTEM.length : 0) : 0
  const plain = whole.slice(head)
  return {
    seq,
    time: match?.[1] ?? null,
    weight,
    head: match?.[0].trim() ?? '',
    chat: /^(?:\[Not Secure\] )?<[^>]+> /.test(plain),
    plain,
    spans: cutHead(spans, head),
  }
}

export function addLines(before: LogLine[], items: { seq: number; text: string }[], most: number): LogLine[] {
  const cleared = items.findLastIndex(({ seq }) => seq === 0)
  const next = cleared >= 0 ? [] : before.slice(-most)
  let { seq: last, weight } = next.at(-1) ?? { seq: 0, weight: 'info' as Weight }
  for (const item of items.slice(cleared + 1).slice(-most)) {
    if (item.seq <= last) continue
    const line = readLog(item, weight)
    weight = line.weight
    last = line.seq
    next.push(line)
  }
  return next.slice(-most)
}
