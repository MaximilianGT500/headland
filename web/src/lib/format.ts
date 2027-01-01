import { speech, t } from './i18n.ts'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const { locale } = speech
const fine = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
const share = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' })
const shortDay = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' })
const moment = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const words = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })

export const { bytes, count, plural, time } = speech
export const listed = speech.list
export const few = (entries: string[], most: number) =>
  entries.length > most ? t`${entries.slice(0, most).join(', ')} und ${entries.length - most} weitere` : entries.join(', ')
export const decimal = (value: number) => fine.format(value)
export const percent = (value: number) => share.format(value)
const momentOf = (value: number | string) =>
  new Date(typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? `${value}T00:00` : value)
export const date = (value: number | string) => day.format(momentOf(value))
export const dateShort = (value: number | string) => shortDay.format(momentOf(value))
export const dateTime = (value: number) => moment.format(new Date(value))
export const gigabytes = (megabytes: number) => bytes(megabytes * 1024 * 1024)

export function ago(value: number, now = Date.now()): string {
  const gap = value - now
  const size = Math.abs(gap)
  if (size < MINUTE) return gap <= 0 ? t`gerade eben` : t`gleich`
  if (size < HOUR) return words.format(Math.round(gap / MINUTE), 'minute')
  if (size < DAY) return words.format(Math.round(gap / HOUR), 'hour')
  if (size < 30 * DAY) return words.format(Math.round(gap / DAY), 'day')
  return date(value)
}

export function duration(seconds: number): string {
  if (seconds < 60) return `${count(Math.round(seconds))}\u00a0s`
  if (seconds < 3600) return `${count(Math.round(seconds / 60))}\u00a0min`
  const hours = Math.floor(seconds / 3600)
  if (hours < 48) return `${hours}\u00a0h ${count(Math.floor((seconds % 3600) / 60))}\u00a0min`
  return plural(Math.floor(hours / 24), t`Tag¦einer`, t`Tage`)
}
