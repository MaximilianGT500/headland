import { useState } from 'react'
import { t } from '../lib/i18n.ts'
import { plural } from '../lib/format.ts'
import { Input, Select } from '../ui/controls.tsx'
import { Moment } from './when.tsx'

export const HOUR = 3_600_000
type Unit = 'hours' | 'days' | 'weeks'
const SIZE: Record<Unit, number> = { hours: 1, days: 24, weeks: 168 }
const UNITS: { value: Unit; label: string }[] = [
  { value: 'hours', label: t`Stunden¦mehrere` },
  { value: 'days', label: t`Tage` },
  { value: 'weeks', label: t`Wochen` },
]
const unitOf = (hours: number): Unit =>
  hours > 0 && hours % 168 === 0 && hours > 336 ? 'weeks' : hours > 0 && hours % 24 === 0 ? 'days' : 'hours'

export const spanOf = (hours: number) =>
  hours % 168 === 0 && hours > 336
    ? plural(hours / 168, t`Woche`, t`Wochen`)
    : hours % 24 === 0
      ? plural(hours / 24, t`Tag¦einer`, t`Tage`)
      : plural(hours, t`Stunde¦eine`, t`Stunden¦mehrere`)

export function Span({
  id,
  label,
  hours,
  invalid = false,
  onChange,
}: {
  id?: string
  label: string
  hours: number
  invalid?: boolean
  onChange: (hours: number) => void
}) {
  const [unit, setUnit] = useState<Unit>(() => unitOf(hours))
  return (
    <span className="flex items-center gap-2">
      <Input
        id={id}
        aria-label={label}
        inputMode="numeric"
        value={hours === 0 ? '' : Math.round(hours / SIZE[unit])}
        placeholder="0"
        aria-invalid={invalid}
        onChange={(event) => onChange(Number(event.target.value.replace(/\D/g, '').slice(0, 5)) * SIZE[unit])}
        className="num w-18 text-right"
      />
      <Select
        label={t`Einheit`}
        value={unit}
        options={UNITS}
        onChange={(next) => {
          setUnit(next)
          onChange(Math.max(hours > 0 ? 1 : 0, Math.round(hours / SIZE[unit])) * SIZE[next])
        }}
        className="h-9 min-w-28"
      />
    </span>
  )
}

const ENDS = [0, 1, 24, 168, 720]

export function Until({
  id,
  label,
  none = t`Ohne Ende`,
  value,
  onChange,
}: {
  id?: string
  label: string
  none?: string
  value: number | null
  onChange: (at: number | null) => void
}) {
  const [choice, setChoice] = useState<string>(value === null ? '0' : 'own')
  return (
    <span className="grid gap-2">
      <Select
        id={id}
        label={label}
        value={choice}
        options={[
          ...ENDS.map((hours) => ({ value: String(hours), label: hours === 0 ? none : t`Noch ${spanOf(hours)}` })),
          { value: 'own', label: t`Bis zu einem Tag` },
        ]}
        onChange={(next) => {
          setChoice(next)
          onChange(next === '0' ? null : next === 'own' ? (value ?? Date.now() + 168 * HOUR) : Date.now() + Number(next) * HOUR)
        }}
        className="h-9 w-full"
      />
      {choice === 'own' && value !== null && <Moment id={`${id ?? 'bis'}-tag`} value={value} onChange={onChange} />}
    </span>
  )
}
