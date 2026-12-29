import { m, type Text } from './speech.ts'

export const NAMED: Record<string, string> = {
  black: '#000000',
  dark_blue: '#0000aa',
  dark_green: '#00aa00',
  dark_aqua: '#00aaaa',
  dark_red: '#aa0000',
  dark_purple: '#aa00aa',
  gold: '#ffaa00',
  gray: '#aaaaaa',
  dark_gray: '#555555',
  blue: '#5555ff',
  green: '#55ff55',
  aqua: '#55ffff',
  red: '#ff5555',
  light_purple: '#ff55ff',
  yellow: '#ffff55',
  white: '#ffffff',
}
export const CODES = '0123456789abcdef'

export const WAYS = {
  chat: { title: m`Im Chat`, hint: m`Bleibt stehen und lässt sich nachlesen` },
  title: { title: m`Groß in der Mitte`, hint: m`Fällt sofort auf, mit einer Zeile darunter` },
  actionbar: { title: m`Über der Leiste`, hint: m`Klein und ohne zu stören` },
  bossbar: { title: m`Balken oben`, hint: m`Läuft sichtbar ab, gut für einen Countdown` },
} as const satisfies Record<string, { title: Text; hint: Text }>
export type Way = keyof typeof WAYS
export const WAY_IDS = Object.keys(WAYS) as Way[]

export const BARS = ['blue', 'green', 'pink', 'purple', 'red', 'white', 'yellow'] as const
export type BarColor = (typeof BARS)[number]
export const BAR_TONES: Record<BarColor, string> = {
  blue: '#00b7ec',
  green: '#1dec00',
  pink: '#ec00b8',
  purple: '#7b00ec',
  red: '#ec3500',
  white: '#ececec',
  yellow: '#e9ec00',
}

export interface Announcement {
  way: Way
  text: string
  under: string
  colors: string[]
  bold: boolean
  italic: boolean
  seconds: number
  bar: BarColor
}

export interface Letter {
  text: string
  color: string
}

export const MOST_COLORS = 5
export const HEX_SINCE = '1.16'
export const STAGE_SINCE = '1.13'
export const SILENT_SINCE = '1.15'

const parts = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number]
const toHex = (values: number[]) => `#${values.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`

export function colorAt(colors: string[], share: number): string {
  if (colors.length < 2) return colors[0] ?? '#ffffff'
  const at = Math.min(0.99999, Math.max(0, share)) * (colors.length - 1)
  const low = Math.floor(at)
  const [from, to] = [parts(colors[low]!), parts(colors[low + 1]!)]
  return toHex(from.map((value, index) => value + (to[index]! - value) * (at - low)))
}

export function nearest(hex: string): string {
  const [red, green, blue] = parts(hex)
  const far = (name: string) => {
    const [r, g, b] = parts(NAMED[name]!)
    const middle = (red + r) / 2
    return (2 + middle / 256) * (red - r) ** 2 + 4 * (green - g) ** 2 + (2 + (255 - middle) / 256) * (blue - b) ** 2
  }
  return Object.keys(NAMED).reduce((best, name) => (far(name) < far(best) ? name : best))
}

export function lettersOf(text: string, colors: string[], exact = true): Letter[] {
  const signs = Array.from(text)
  const letters: Letter[] = []
  for (const [index, sign] of signs.entries()) {
    const wanted = colorAt(colors, signs.length < 2 ? 0 : index / (signs.length - 1))
    const color = exact ? wanted : nearest(wanted)
    const last = letters.at(-1)
    if (last && (last.color === color || sign === ' ')) last.text += sign
    else letters.push({ text: sign, color })
  }
  return letters
}

export const clean = (text: string) =>
  text
    .replace(/\p{Cc}+/gu, ' ')
    .replaceAll('§', '')
    .trim()

export const componentOf = (letters: Letter[], { bold = false, italic = false }: { bold?: boolean; italic?: boolean } = {}) =>
  JSON.stringify({
    text: '',
    ...(bold ? { bold: true } : {}),
    ...(italic ? { italic: true } : {}),
    extra: letters,
  })

export const BAR = 'headland:ansage'

export type Setting = { player: string; objective: string; value: number } | { bar: string; value: number }
const ONE = 'headland:zahl'
export const SILENT_ANSWER = /^(?:Storage headland:zahl has the following contents|eins in storage headland:zahl after scale factor)/
export function setCommands(settings: Setting[], silent: boolean): string[] {
  if (settings.length === 0) return []
  if (!silent)
    return settings.map((entry) =>
      'bar' in entry
        ? `bossbar set ${entry.bar} value ${entry.value}`
        : `scoreboard players set ${entry.player} ${entry.objective} ${entry.value}`,
    )
  return [
    `execute store success storage ${ONE} eins int 1 run data get storage ${ONE}`,
    ...settings.map(
      (entry) =>
        `execute store result ${'bar' in entry ? `bossbar ${entry.bar} value` : `score ${entry.player} ${entry.objective}`} run data get storage ${ONE} eins ${entry.value}`,
    ),
  ]
}

export function announceCommands(wish: Announcement, target: string, exact: boolean): string[] {
  const paint = (text: string) => componentOf(lettersOf(clean(text), wish.colors, exact), wish)
  const plain = (text: string) => componentOf([{ text: clean(text), color: 'white' }])
  switch (wish.way) {
    case 'chat':
      return wish.text.split('\n').map((line) => `tellraw ${target} ${paint(line)}`)
    case 'actionbar':
      return [`title ${target} actionbar ${paint(wish.text)}`]
    case 'title':
      return [
        `title ${target} times 10 ${wish.seconds * 20} 20`,
        `title ${target} subtitle ${wish.under.trim() ? plain(wish.under) : '{"text":""}'}`,
        `title ${target} title ${paint(wish.text)}`,
      ]
    case 'bossbar':
      return [
        `bossbar add ${BAR} ${paint(wish.text)}`,
        `bossbar set ${BAR} color ${wish.bar}`,
        `bossbar set ${BAR} max ${wish.seconds}`,
        `bossbar set ${BAR} value ${wish.seconds}`,
        `bossbar set ${BAR} players ${target}`,
      ]
  }
}

const NARROW: [signs: string, width: number][] = [
  ["!',.:;i|", 1],
  ['`l', 2],
  [' "()*I[]t{}', 3],
  ['<>fk', 4],
  ['@~', 6],
]
const WIDTHS = new Map(NARROW.flatMap(([signs, width]) => Array.from(signs, (sign) => [sign, width] as const)))
const LINE = 266

export function widthOf(line: string): number {
  let [width, bold, code] = [0, false, false]
  for (const sign of line) {
    if (code) {
      code = false
      const wanted = sign.toLowerCase()
      if (wanted === 'l') bold = true
      else if (/[\da-fr]/.test(wanted)) bold = false
    } else if (sign === '§') code = true
    else width += (WIDTHS.get(sign) ?? 5) + 1 + (bold ? 1 : 0)
  }
  return width
}

export const centered = (line: string) => {
  const bare = line.trim()
  return `${' '.repeat(Math.max(0, Math.round((LINE - widthOf(bare)) / 2 / 4)))}${bare}`
}

export const faded = (text: string, colors: string[], format = '') =>
  lettersOf(text.replace(/§./g, ''), colors, false)
    .map(({ text: piece, color }) => `§${CODES[Object.keys(NAMED).indexOf(color)]}${format}${piece}`)
    .join('')

export interface ChatReply {
  word: string
  answer: string
  command: string
  to: 'all' | 'one'
  pause: number
}

export interface Reward {
  id: string
  hours: number
  again: boolean
  command: string
  say: string
}

export interface Macro {
  label: string
  commands: string
}

export interface Poll {
  question: string
  options: string[]
  votes: number[]
  startedAt: number
  endsAt: number
  over: boolean
}
