import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { Reward } from '@shared/stage.ts'
import type { Rhythm, ServerDetail } from '@shared/types.ts'
import { Heat } from '../charts/heat.tsx'
import { fieldsOf, useApi } from '../lib/api.ts'
import { DAYS } from '../lib/cron.ts'
import { decimal, plural } from '../lib/format.ts'
import { rich, speech, t } from '../lib/i18n.ts'
import { settingsOf, useSettings } from '../lib/settings.ts'
import { Button, Field, Input, Segments } from '../ui/controls.tsx'
import { Empty, Loaded, SaveBar } from '../ui/layout.tsx'
import { complainOutsideFields, notify } from '../ui/overlay.tsx'

const MONDAY = Date.UTC(2024, 0, 1)
const DAY = 86_400_000
const short = new Intl.DateTimeFormat(speech.locale, { weekday: 'short', timeZone: 'UTC' })
const long = new Intl.DateTimeFormat(speech.locale, { weekday: 'long', timeZone: 'UTC' })
const hour = new Intl.DateTimeFormat(speech.locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
const WEEK = Array.from({ length: DAYS.length }, (_, index) => MONDAY + index * DAY)
const hourName = (value: number) => hour.format(MONDAY + value * 3_600_000)

export function Times({ server }: { server: string }) {
  const rhythm = useApi<Rhythm>(`servers/${server}/rhythm`)
  return (
    <Loaded query={rhythm}>
      {({ grid, weeks, most, least }) =>
        most === null || least === null ? (
          <Empty
            title={t`Noch war niemand da`}
          >{t`Sobald gespielt wird, siehst du hier, an welchen Tagen und zu welcher Uhrzeit am meisten los ist.`}</Empty>
        ) : (
          <>
            <p className="pb-1 text-lg">
              {rich(t`Am meisten los ist <0>${long.format(WEEK[most.day]!)}</0> um <1>${hourName(most.hour)}</1>.`, [
                <span className="font-medium" />,
                <span className="font-medium" />,
              ])}
            </p>
            <p className="max-w-prose pb-6 text-sm text-soft">
              {t`Für Neustarts und Backups passt ${long.format(WEEK[least.day]!)} um ${hourName(least.hour)} am besten, da spielt fast nie jemand. Gezählt sind die letzten ${plural(weeks, t`Woche`, t`Wochen`)}, in der Uhrzeit des Servers.`}
            </p>
            <Heat
              label={t`Spieler je Wochentag und Stunde`}
              rows={WEEK.map((day) => short.format(day))}
              columns={Array.from({ length: 24 }, (_, index) => String(index))}
              grid={grid}
              title={(row, column, value) => t`${long.format(WEEK[row]!)}, ${hourName(column)}: im Schnitt ${decimal(value)} Spieler`}
            />
          </>
        )
      }
    </Loaded>
  )
}

const freshId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (value) => (value % 36).toString(36)).join('')
const IDEAS = (): Reward[] => [
  {
    id: freshId(),
    hours: 10,
    again: false,
    command: 'give {player} minecraft:diamond 3',
    say: t`{player} spielt seit {hours} Stunden mit`,
  },
  { id: freshId(), hours: 1, again: true, command: 'give {player} minecraft:experience_bottle 8', say: '' },
]
const OFTEN = [
  { value: 'once', label: t`Einmal` },
  { value: 'again', label: t`Immer wieder` },
]

export function Rewards({ server }: { server: ServerDetail }) {
  const stored = settingsOf(server).rewards
  const [draft, setDraft] = useState<Reward[] | null>(null)
  const save = useSettings(server)
  const problems = fieldsOf(save.error)
  const list = draft ?? stored
  const set = (index: number, patch: Partial<Reward>) => setDraft(list.with(index, { ...list[index]!, ...patch }))
  return (
    <>
      <p className="max-w-prose pb-5 text-sm text-soft">
        {rich(
          t`Wer lange genug spielt, bekommt etwas geschenkt. Der Befehl läuft, sobald die Zeit voll ist. <0/> steht für den Namen, <1/> für die Stunden.`,
          [<span className="font-mono text-xs">{'{player}'}</span>, <span className="font-mono text-xs">{'{hours}'}</span>],
        )}
      </p>
      {list.length > 0 && (
        <ul className="border-t border-line">
          {list.map((reward, index) => {
            const of = (key: keyof Reward) => problems[`rewards.${index}.${key}`]
            return (
              <li key={reward.id} className="grid gap-3 border-b border-line py-4 lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <Field label={t`Nach Stunden`} error={of('hours') ?? null}>
                  {(id) => (
                    <span className="flex flex-wrap items-center gap-2">
                      <Input
                        id={id}
                        inputMode="decimal"
                        value={String(reward.hours).replace('.', ',')}
                        onChange={(event) => set(index, { hours: event.target.value.replace(',', '.') as unknown as number })}
                        className="num h-8 w-20 text-right"
                      />
                      <Segments
                        label={t`Wie oft`}
                        value={reward.again ? 'again' : 'once'}
                        options={OFTEN}
                        onChange={(often) => set(index, { again: often === 'again' })}
                      />
                    </span>
                  )}
                </Field>
                <Field label={t`Befehl`} error={of('command') ?? null}>
                  {(id) => (
                    <Input
                      id={id}
                      value={reward.command}
                      onChange={(event) => set(index, { command: event.target.value })}
                      className="font-mono"
                    />
                  )}
                </Field>
                <Field label={t`Im Chat sagen`} error={of('say') ?? null}>
                  {(id) => (
                    <Input
                      id={id}
                      value={reward.say}
                      placeholder={t`Muss nicht sein`}
                      onChange={(event) => set(index, { say: event.target.value })}
                    />
                  )}
                </Field>
                <Button
                  look="quiet"
                  aria-label={t`Belohnung entfernen`}
                  icon={<Trash2 size={14} />}
                  onClick={() => setDraft(list.toSpliced(index, 1))}
                  className="self-center lg:mt-5"
                />
              </li>
            )
          })}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-4">
        <Button icon={<Plus size={14} />} onClick={() => setDraft([...list, IDEAS()[list.length === 0 ? 0 : 1]!])}>
          {t`Belohnung hinzufügen`}
        </Button>
      </div>
      <p className="max-w-prose pt-5 text-xs text-faint">
        {t`Einmalige bekommt auch, wer die Zeit schon voll hat, sobald die Person das nächste Mal spielt. Wiederkehrende zählen ab jetzt.`}
      </p>
      <SaveBar
        open={draft !== null && JSON.stringify(draft) !== JSON.stringify(stored)}
        busy={save.isPending}
        onReset={() => {
          setDraft(null)
          save.reset()
        }}
        onSave={() =>
          save.mutate(
            { rewards: list },
            {
              onSuccess: () => {
                setDraft((now) => (now === draft ? null : now))
                notify(t`Gespeichert`, t`Headland prüft die Spielzeit jede Minute.`)
              },
              onError: complainOutsideFields,
            },
          )
        }
      />
    </>
  )
}
