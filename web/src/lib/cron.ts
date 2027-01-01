import { t } from './i18n.ts'
export type Rhythm = 'daily' | 'weekly' | 'hourly' | 'cron'

export const DAYS = [t`Sonntag`, t`Montag`, t`Dienstag`, t`Mittwoch`, t`Donnerstag`, t`Freitag`, t`Samstag`]

export interface Plan {
  rhythm: Rhythm
  time: string
  day: string
  hours: string
  cron: string
}

export const EMPTY_PLAN: Plan = { rhythm: 'daily', time: '04:00', day: '1', hours: '6', cron: '0 4 * * *' }

const pad = (value: string) => value.padStart(2, '0')

export function readPlan(cron: string): Plan {
  const daily = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6])$/.exec(cron)
  if (daily)
    return {
      ...EMPTY_PLAN,
      cron,
      rhythm: daily[3] === '*' ? 'daily' : 'weekly',
      time: `${pad(daily[2]!)}:${pad(daily[1]!)}`,
      day: daily[3] === '*' ? '1' : daily[3]!,
    }
  const hourly = /^0 \*\/(\d{1,2}) \* \* \*$/.exec(cron)
  if (hourly) return { ...EMPTY_PLAN, cron, rhythm: 'hourly', hours: hourly[1]! }
  return { ...EMPTY_PLAN, cron, rhythm: 'cron' }
}

export function writePlan(plan: Plan): string {
  const [hour = '', minute = ''] = plan.time.split(':')
  if ((plan.rhythm === 'daily' || plan.rhythm === 'weekly') && (hour === '' || minute === '')) return ''
  if (plan.rhythm === 'daily') return `${Number(minute)} ${Number(hour)} * * *`
  if (plan.rhythm === 'weekly') return `${Number(minute)} ${Number(hour)} * * ${plan.day}`
  if (plan.rhythm === 'hourly') return `0 */${plan.hours} * * *`
  return plan.cron
}

export function sayPlan(cron: string): string {
  const plan = readPlan(cron)
  if (plan.rhythm === 'daily') return t`Täglich um ${plan.time}`
  if (plan.rhythm === 'weekly') return t`Jeden ${DAYS[Number(plan.day)]} um ${plan.time}`
  if (plan.rhythm === 'hourly') return plan.hours === '1' ? t`Jede Stunde` : t`Alle ${plan.hours} Stunden`
  return t`Cron ${cron}`
}
