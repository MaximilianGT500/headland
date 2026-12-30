import { Plus, Sparkles, Trash2 } from 'lucide-react'
import { useMemo } from 'react'
import type { Charm, Gift } from '@shared/gifts.ts'
import { t } from '../lib/i18n.ts'
import { useNames, type Names } from '../lib/names.ts'
import { Button, Input } from '../ui/controls.tsx'
import { Combo } from '../ui/combo.tsx'
import { Thing } from './things.tsx'

export const FRESH_GIFT: Gift = { item: 'diamond', count: 1, name: '', charms: [] }

export const sortedNames = (names: Record<string, string> | undefined) =>
  Object.entries(names ?? {})
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label))

export const withOwn = (options: { value: string; label: string }[], value: string, nameOf: (id: string) => string) =>
  options.some((option) => option.value === value) ? options : [{ value, label: nameOf(value) }, ...options]

export const summaryOf = (gifts: Gift[], nameOf: Names['nameOf']) =>
  gifts.map(({ count, item, name }) => `${count} ${name || nameOf('item', item)}`).join(', ')

export function GiftRow({ server, gifts, nameOf }: { server: string; gifts: Gift[]; nameOf: Names['nameOf'] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-soft">
      {gifts.map((gift, index) => (
        <li key={index} className="flex items-center gap-1.5">
          <Thing server={server} item={{ id: gift.item, enchanted: gift.charms.length > 0 }} size={20} />
          <span>
            <span className="num">{gift.count}</span> {gift.name || nameOf('item', gift.item)}
          </span>
        </li>
      ))}
    </ul>
  )
}

function Charms({
  charms,
  options,
  nameOf,
  onChange,
}: {
  charms: Charm[]
  options: { value: string; label: string }[]
  nameOf: (id: string) => string
  onChange: (charms: Charm[]) => void
}) {
  const set = (index: number, patch: Partial<Charm>) => onChange(charms.with(index, { ...charms[index]!, ...patch }))
  return (
    <ul className="grid grid-cols-1 gap-2">
      {charms.map((charm, index) => (
        <li key={index} className="flex items-center gap-2">
          <Combo
            value={charm.id}
            options={withOwn(options, charm.id, nameOf)}
            onChange={(id) => set(index, { id })}
            className="min-w-0 flex-1"
          />
          <Input
            aria-label={t`Stufe¦Verzauberung`}
            inputMode="numeric"
            value={charm.level}
            onChange={(event) => set(index, { level: Number(event.target.value.replace(/\D/g, '').slice(0, 3)) })}
            className="num w-16 text-right"
          />
          <Button
            look="quiet"
            aria-label={t`Verzauberung entfernen`}
            icon={<Trash2 size={14} />}
            onClick={() => onChange(charms.toSpliced(index, 1))}
          />
        </li>
      ))}
    </ul>
  )
}

export function GiftList({
  server,
  gifts,
  problems,
  most = 36,
  onChange,
}: {
  server: string
  gifts: Gift[]
  problems: (index: number, key: string) => string | undefined
  most?: number
  onChange: (gifts: Gift[]) => void
}) {
  const { words, nameOf } = useNames(server)
  const items = useMemo(() => sortedNames(words?.item), [words])
  const charms = useMemo(() => sortedNames(words?.enchantment), [words])
  const set = (index: number, patch: Partial<Gift>) => onChange(gifts.with(index, { ...gifts[index]!, ...patch }))
  return (
    <div className="grid grid-cols-1 gap-3">
      <ul className="grid grid-cols-1 gap-3 max-sm:gap-5">
        {gifts.map((gift, index) => {
          const problem = ['item', 'count', 'name', 'charms'].map((key) => problems(index, key)).find(Boolean)
          return (
            <li key={index} className="grid grid-cols-1 gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label={t`Anzahl`}
                  inputMode="numeric"
                  value={gift.count || ''}
                  onChange={(event) => set(index, { count: Number(event.target.value.replace(/\D/g, '').slice(0, 4)) })}
                  className="num w-18 text-right"
                />
                <Combo
                  value={gift.item}
                  options={withOwn(items, gift.item, (id) => nameOf('item', id))}
                  onChange={(item) => set(index, { item })}
                  placeholder={t`Gegenstand`}
                  picture={(id) => <Thing server={server} item={{ id }} size={20} />}
                  invalid={Boolean(problem)}
                  className="min-w-40 flex-1 max-sm:min-w-3/4"
                />
                <Input
                  aria-label={t`Eigener Name`}
                  value={gift.name}
                  maxLength={60}
                  placeholder={t`Eigener Name`}
                  onChange={(event) => set(index, { name: event.target.value })}
                  className="w-40 max-sm:flex-1"
                />
                <Button
                  aria-label={t`Verzauberung hinzufügen`}
                  icon={<Sparkles size={14} />}
                  onClick={() => set(index, { charms: [...gift.charms, { id: 'unbreaking', level: 3 }] })}
                />
                <Button
                  look="quiet"
                  aria-label={t`Gegenstand entfernen`}
                  icon={<Trash2 size={14} />}
                  disabled={gifts.length === 1}
                  onClick={() => onChange(gifts.toSpliced(index, 1))}
                />
              </div>
              {gift.charms.length > 0 && (
                <div className="ml-20 max-w-md min-w-0 max-sm:ml-0">
                  <Charms
                    charms={gift.charms}
                    options={charms}
                    nameOf={(id) => nameOf('enchantment', id)}
                    onChange={(next) => set(index, { charms: next })}
                  />
                </div>
              )}
              {problem && <p className="text-xs text-fail">{problem}</p>}
            </li>
          )
        })}
      </ul>
      {gifts.length < most && (
        <Button className="w-fit" icon={<Plus size={14} />} onClick={() => onChange([...gifts, FRESH_GIFT])}>
          {t`Gegenstand hinzufügen`}
        </Button>
      )}
    </div>
  )
}
