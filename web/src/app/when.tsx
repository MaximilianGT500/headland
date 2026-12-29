import { useEffect, useState } from 'react'
import type { DateWish } from '@shared/meeting.ts'
import { t } from '../lib/i18n.ts'
import { Input, Switch } from '../ui/controls.tsx'
import { Setting } from '../ui/layout.tsx'

export function useNow(every: number): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(timer)
  }, [every])
  return now
}

const two = (value: number) => String(value).padStart(2, '0')

export function Left({ until }: { until: number }) {
  const seconds = Math.max(0, Math.round((until - useNow(1000)) / 1000))
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]
  return <span className="num">{`${hours > 0 ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}`}</span>
}

const local = (at: number) => {
  const date = new Date(at)
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`
}
export const nextEvening = () => {
  const date = new Date()
  if (date.getHours() >= 19) date.setDate(date.getDate() + 1)
  return date.setHours(20, 0, 0, 0)
}

export function Moment({ id, value, onChange }: { id: string; value: number; onChange: (at: number) => void }) {
  return (
    <Input
      id={id}
      type="datetime-local"
      value={local(value)}
      onChange={(event) => event.target.value && onChange(new Date(event.target.value).getTime())}
      className="num"
    />
  )
}

type Habits = Pick<DateWish, 'weekly' | 'remind' | 'wake'>

export function HabitSettings({ wish, onChange }: { wish: Habits; onChange: (patch: Partial<Habits>) => void }) {
  return (
    <div className="border-t border-line">
      <Setting title={t`Jede Woche`} hint={t`Immer am selben Tag zur selben Zeit`}>
        {(id) => <Switch id={id} label={t`Jede Woche`} checked={wish.weekly} onChange={(weekly) => onChange({ weekly })} />}
      </Setting>
      <Setting title={t`Vorher erinnern`} hint={t`Eine Stunde und 15 Minuten vorher im Chat, zu Beginn groß im Bild`}>
        {(id) => <Switch id={id} label={t`Vorher erinnern`} checked={wish.remind} onChange={(remind) => onChange({ remind })} />}
      </Setting>
      <Setting title={t`Server dafür starten`} hint={t`Zehn Minuten vorher, falls er aus ist oder schläft`}>
        {(id) => <Switch id={id} label={t`Server dafür starten`} checked={wish.wake} onChange={(wake) => onChange({ wake })} />}
      </Setting>
    </div>
  )
}
