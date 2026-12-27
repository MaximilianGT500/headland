import { inner, m } from '../shared/speech.ts'
import { Spoken } from './errors.ts'
const FIELDS: [name: string, min: number, max: number][] = [
  [m`Minute`, 0, 59],
  [m`Stunde`, 0, 23],
  [m`Tag`, 1, 31],
  [m`Monat`, 1, 12],
  [m`Wochentag`, 0, 7],
]
const DAY = 24 * 60 * 60 * 1000

export interface Cron {
  minutes: Set<number>
  hours: Set<number>
  days: Set<number>
  months: Set<number>
  weekdays: Set<number>
  anyDay: boolean
  anyWeekday: boolean
}

export function parseCron(text: string): Cron {
  const parts = text.trim().split(/\s+/)
  if (parts.length !== 5) throw new Spoken(m`Ein Zeitplan hat fünf Teile: Minute, Stunde, Tag, Monat und Wochentag`)
  const sets = parts.map((part, index) => {
    const [name, min, max] = FIELDS[index]!
    const values = new Set<number>()
    for (const piece of part.split(',')) {
      const match = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(piece)
      const from = match?.[1] ? Number(match[1]) : min
      const to = match?.[2] ? Number(match[2]) : match?.[1] && !match[3] ? from : max
      const step = Number(match?.[3] ?? 1)
      if (!match || from < min || to > max || from > to || step < 1) throw new Spoken(m`${inner(name)}: „${piece}“ geht nicht`)
      for (let value = from; value <= to; value += step) values.add(index === 4 ? value % 7 : value)
    }
    return values
  }) as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>]
  return {
    minutes: sets[0],
    hours: sets[1],
    days: sets[2],
    months: sets[3],
    weekdays: sets[4],
    anyDay: parts[2]!.startsWith('*'),
    anyWeekday: parts[4]!.startsWith('*'),
  }
}

export function nextRun(cron: Cron, after: number): number | null {
  const at = new Date(after)
  at.setSeconds(0, 0)
  at.setMinutes(at.getMinutes() + 1)
  const end = after + 5 * 366 * DAY
  while (at.getTime() < end) {
    const inDays = cron.days.has(at.getDate())
    const inWeekdays = cron.weekdays.has(at.getDay())
    const rightDay = cron.anyDay || cron.anyWeekday ? inDays && inWeekdays : inDays || inWeekdays
    if (!cron.months.has(at.getMonth() + 1) || !rightDay) {
      at.setDate(at.getDate() + 1)
      at.setHours(0, 0, 0, 0)
    } else if (!cron.hours.has(at.getHours())) {
      const hour = at.getHours()
      at.setMinutes(0)
      at.setTime(at.getTime() + 60 * 60 * 1000)
      if (at.getHours() === hour) at.setTime(at.getTime() + 60 * 60 * 1000)
    } else if (!cron.minutes.has(at.getMinutes())) at.setMinutes(at.getMinutes() + 1)
    else return at.getTime()
  }
  return null
}
