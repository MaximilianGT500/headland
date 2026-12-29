import { Undo2 } from 'lucide-react'
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react'
import { type Field, type FieldValue, groupsOf, keyOf, NUMBER, readForm, writeField } from '@shared/forms/index.ts'
import { count, decimal, few } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { Button, Input, SearchField, Select, Switch, Textarea } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Section, Setting } from '../ui/layout.tsx'
import { MotdText } from './motd.tsx'

const WIDE_FROM = 22
const COLORED = /[&§][\da-f]/i
const PAINT = /&([\da-fk-or])/gi
const LONG_NOTE = 220
const INDEX_FROM = 4

export function spoken(key: string): string {
  const words = key
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[\s_.-]+/)
    .filter(Boolean)
    .map((word, index) => (index > 0 && /^\p{Lu}\p{Ll}+$/u.test(word) ? word.toLowerCase() : word))
    .join(' ')
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key
}

const same = (one: FieldValue, other: FieldValue) => JSON.stringify(one) === JSON.stringify(other)

function Note({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  if (text.length <= LONG_NOTE) return <span className="block whitespace-pre-line">{text}</span>
  return (
    <>
      <span className={cx('block whitespace-pre-line', !open && 'line-clamp-3')}>{text}</span>
      <button type="button" onClick={() => setOpen(!open)} className="text-soft underline underline-offset-4 hover:text-ink">
        {open ? t`Weniger` : t`Ganz lesen`}
      </button>
    </>
  )
}

const limitsOf = ({ min, max }: Field) =>
  min !== null && max !== null
    ? t`Von ${decimal(min)} bis ${decimal(max)}.`
    : min !== null
      ? t`Mindestens ${decimal(min)}.`
      : max !== null
        ? t`Höchstens ${decimal(max)}.`
        : null

function Draft({
  value,
  onTake,
  children,
}: {
  value: string
  onTake: (text: string) => string | null
  children: (text: string, change: (text: string) => void, leave: () => void, problem: string | null) => ReactNode
}) {
  const [draft, setDraft] = useState<{ text: string; problem: string | null } | null>(null)
  return children(
    draft?.text ?? value,
    (text) => setDraft({ text, problem: onTake(text) }),
    () => setDraft(null),
    draft?.problem ?? null,
  )
}

function Control({ field, id, label, onChange }: { field: Field; id: string; label: string; onChange: (value: FieldValue) => boolean }) {
  const { kind, max, min, options, value } = field
  if (kind === 'switch') return <Switch id={id} label={label} checked={value as boolean} onChange={onChange} />
  if (options.length > 0)
    return (
      <Select
        id={id}
        label={label}
        value={value as string}
        options={options.map((option) => ({ value: option, label: option }))}
        onChange={onChange}
        className="h-9 min-w-40"
      />
    )
  const text = kind === 'list' ? (value as string[]).join('\n') : (value as string)
  const take = (next: string): string | null => {
    if (kind === 'list')
      return onChange(
        next
          .split('\n')
          .map((line) => line.trimEnd())
          .filter((line) => line !== ''),
      )
        ? null
        : t`So lässt es sich hier nicht speichern`
    if (kind === 'text') return onChange(next) ? null : t`So lässt es sich hier nicht speichern`
    const wanted = next.trim().replace(',', '.')
    if (!NUMBER.test(wanted)) return t`Das ist keine Zahl`
    if (field.whole && !/^[-+]?\d+$/.test(wanted)) return t`Hier passt nur eine ganze Zahl`
    if ((min !== null && Number(wanted) < min) || (max !== null && Number(wanted) > max)) return limitsOf(field)
    return onChange(wanted) ? null : t`So lässt es sich hier nicht speichern`
  }
  return (
    <Draft value={text} onTake={take}>
      {(shown, change, leave, problem) => (
        <div className="grid gap-1">
          {kind === 'list' || shown.includes('\n') ? (
            <Textarea
              id={id}
              rows={Math.min(8, Math.max(2, shown.split('\n').length + (kind === 'list' ? 1 : 0)))}
              value={shown}
              spellCheck={false}
              placeholder={kind === 'list' ? t`Ein Eintrag pro Zeile` : undefined}
              onChange={(event) => change(event.target.value)}
              onBlur={leave}
              className="font-mono text-xs"
            />
          ) : (
            <Input
              id={id}
              value={shown}
              spellCheck={false}
              inputMode={kind === 'number' ? 'decimal' : undefined}
              aria-invalid={problem ? true : undefined}
              onChange={(event) => change(event.target.value)}
              onBlur={leave}
              className={kind === 'number' ? 'num w-32 text-right' : isWide(field) ? 'w-full' : 'w-56 max-w-full'}
            />
          )}
          {kind === 'text' && COLORED.test(shown) && (
            <div aria-label={t`So sieht es im Spiel aus`} className="game w-fit max-w-full rounded-sm bg-black px-2 py-1 text-xs text-mc-7">
              <MotdText text={shown.replace(PAINT, '§$1')} />
            </div>
          )}
          {problem && <p className="text-xs text-fail">{problem}</p>}
        </div>
      )}
    </Draft>
  )
}

const isWide = ({ kind, options, value }: Field) =>
  kind === 'list' || (kind === 'text' && options.length === 0 && String(value).length > WIDE_FROM)

function Row({ field, before, onChange }: { field: Field; before: Field | undefined; onChange: (value: FieldValue) => boolean }) {
  const key = field.path.at(-1)!
  const title = spoken(key)
  const changed = before !== undefined && !same(before.value, field.value)
  const { standard } = field
  const facts = [
    limitsOf(field),
    standard !== null && standard !== '' && standard !== String(field.value)
      ? t`Üblich ist ${field.kind === 'switch' ? (standard === 'true' ? t`an` : t`aus`) : standard}.`
      : null,
  ].filter((fact) => fact !== null)
  return (
    <Setting
      wide={isWide(field) || isWide(before ?? field)}
      title={
        <span title={key}>
          {title}
          {changed && (
            <Button
              look="quiet"
              aria-label={t`${title}: Änderung zurücknehmen`}
              icon={<Undo2 size={13} />}
              onClick={() => onChange(before.value)}
              className="-my-1.5 ml-1 text-wait"
            />
          )}
        </span>
      }
      hint={
        (field.note || facts.length > 0) && (
          <>
            {field.note && <Note text={field.note} />}
            {facts.length > 0 && <span className="block">{facts.join(' ')}</span>}
          </>
        )
      }
    >
      {(id) => <Control field={field} id={id} label={title} onChange={onChange} />}
    </Setting>
  )
}

export function ConfigForm({
  name,
  text,
  saved,
  onChange,
}: {
  name: string
  text: string
  saved: string
  onChange: (text: string) => void
}) {
  const [query, setQuery] = useState('')
  const wanted = useDeferredValue(query).trim().toLowerCase()
  const before = useMemo(() => readForm(name, saved), [name, saved])
  const form = useMemo(() => readForm(name, text, before), [name, text, before])
  const base = useMemo(() => name.replace(/[^\p{L}\p{N}]+/gu, '-'), [name])
  if (!form)
    return (
      <Empty title={t`Das geht hier nur im Text`}>
        {t`Headland versteht den Aufbau dieser Datei nicht sicher genug, um sie als Formular zu zeigen.`}
      </Empty>
    )
  const matches = ({ note, path }: Field) =>
    wanted === '' || `${path.join(' ')} ${path.map(spoken).join(' ')} ${note}`.toLowerCase().includes(wanted)
  const groups = groupsOf(form)
    .map((group) => ({ ...group, fields: group.fields.filter(({ field }) => matches(field)) }))
    .filter(({ fields }) => fields.length > 0)
  const titleOf = (path: string[]) => (path.length === 0 ? t`Allgemein` : path.map(spoken).join(' › '))
  const comparable = before?.fields.length === form.fields.length ? before : null
  const change = (index: number, value: FieldValue): boolean => {
    const next = writeField(name, text, index, value, before)
    if (next === null) return false
    onChange(next)
    return true
  }
  const jump = (index: number) => document.getElementById(`${base}-${index}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  return (
    <div className={cx('grid gap-x-10', groups.length >= INDEX_FROM && 'lg:grid-cols-[13rem_minmax(0,1fr)]')}>
      {groups.length >= INDEX_FROM && (
        <nav
          aria-label={t`Abschnitte`}
          className="no-bar sticky top-6 max-h-[calc(100dvh-8rem)] self-start overflow-y-auto pb-6 max-lg:hidden"
        >
          <ul className="grid gap-0.5 text-sm">
            {groups.map(({ path }, index) => (
              <li key={keyOf(path)} style={{ paddingLeft: `${Math.max(0, path.length - 1) * 0.75}rem` }}>
                <button
                  type="button"
                  onClick={() => jump(index)}
                  className="w-full truncate rounded-sm py-1 text-left text-soft hover:text-ink"
                >
                  {path.length === 0 ? t`Allgemein` : spoken(path.at(-1)!)}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-3 pb-6">
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={t`In ${count(form.fields.length)} Einstellungen suchen`}
            className="w-full sm:w-72"
          />
        </div>
        {groups.length === 0 ? (
          <Empty title={t`Dazu gibt es hier nichts`} action={<Button onClick={() => setQuery('')}>{t`Suche leeren`}</Button>} />
        ) : (
          groups.map(({ path, fields }, index) => (
            <div key={keyOf(path)} id={`${base}-${index}`} className="scroll-mt-6">
              <Section first={index === 0} title={titleOf(path)}>
                {form.notes.get(keyOf(path)) && (
                  <div className="max-w-prose pb-3 text-sm text-soft">
                    <Note text={form.notes.get(keyOf(path))!} />
                  </div>
                )}
                <div className="border-t border-line">
                  {fields.map(({ field, index: place }) => (
                    <Row
                      key={`${keyOf(field.path)}\u0000${place}`}
                      field={field}
                      before={comparable?.fields[place]}
                      onChange={(value) => change(place, value)}
                    />
                  ))}
                </div>
              </Section>
            </div>
          ))
        )}
        {form.closed.length > 0 && wanted === '' && (
          <p className="border-t border-line pt-4 pb-6 text-sm text-soft">
            {t`Nur im Text zu ändern: ${few(
              form.closed.map((path) => path.map(spoken).join(' › ')),
              6,
            )}.`}
          </p>
        )}
      </div>
    </div>
  )
}
