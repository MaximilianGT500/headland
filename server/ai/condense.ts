import { readLine } from '../console.ts'

const FRAMES = 14
const OPENING = 20

const TIMELESS = /^\[[^\]]*\] ?/

export function condense(lines: string[], most: number, longest: number): string {
  const short: { text: string; loud: boolean }[] = []
  let loud = false
  let frames = 0
  let last = ''
  let times = 0
  const settle = () => {
    if (times > 0 && short.length > 0) short.at(-1)!.text += ` (${times + 1} times)`
    times = 0
  }
  const drop = () => {
    if (frames > FRAMES) short.push({ text: `\t… ${frames - FRAMES} more frames`, loud: true })
    frames = 0
  }
  for (const line of lines) {
    if (line.trim() === '') continue
    const { weight, headed } = readLine(line)
    if (headed) loud = weight !== 'info'
    else if (/^\s*(?:at |Caused by|\S+(?:Exception|Error)\b)/.test(line)) loud = true
    if (/^\s+at /.test(line)) {
      settle()
      last = ''
      if (++frames <= FRAMES) short.push({ text: line, loud })
      continue
    }
    drop()
    const bare = line.replace(TIMELESS, '')
    if (bare === last) {
      times++
      continue
    }
    settle()
    last = bare
    short.push({ text: line, loud })
  }
  drop()
  settle()

  const opening = Math.min(OPENING, Math.floor(most / 4))
  const tail = short.length - Math.floor(most / 2)
  const alarms = short.flatMap((entry, index) => (entry.loud && index >= opening && index < tail ? [index] : []))
  const half = Math.floor((Math.ceil(most / 2) - opening) / 2)
  const chosen = new Set(alarms.length > 2 * half ? [...alarms.slice(0, half), ...alarms.slice(alarms.length - half)] : alarms)
  const kept: string[] = []
  let missing = 0
  for (const [index, { text }] of short.entries()) {
    if (short.length > most && index >= opening && index < tail && !chosen.has(index)) {
      missing++
      continue
    }
    if (missing > 0) kept.push(`… ${missing} lines left out …`)
    missing = 0
    kept.push(text.length > 600 ? `${text.slice(0, 600)} …` : text)
  }
  const whole = kept.join('\n')
  return whole.length > longest ? `… beginning left out …\n${whole.slice(-longest).replace(/^[^\n]*\n/, '')}` : whole
}
