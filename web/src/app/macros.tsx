import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { may } from '@shared/rights.ts'
import type { Macro } from '@shared/stage.ts'
import type { ServerDetail } from '@shared/types.ts'
import { fieldsOf, send, useSend } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { settingsOf, useSettings } from '../lib/settings.ts'
import { Button, Field, Input, Textarea } from '../ui/controls.tsx'
import { complain, complainOutsideFields, Dialog, notify } from '../ui/overlay.tsx'

const IDEAS: Macro[] = [
  { label: t`Tag und Sonne`, commands: 'time set day\nweather clear' },
  { label: t`Nacht`, commands: 'time set night' },
  { label: t`Drops aufräumen`, commands: 'kill @e[type=item]' },
]

function Edit({ server, onClose }: { server: ServerDetail; onClose: () => void }) {
  const [list, setList] = useState(() => {
    const { macros } = settingsOf(server)
    return macros.length > 0 ? macros : IDEAS
  })
  const save = useSettings(server)
  const problems = fieldsOf(save.error)
  const set = (index: number, patch: Partial<Macro>) => setList(list.with(index, { ...list[index]!, ...patch }))
  return (
    <Dialog open onClose={onClose} title={t`Schnellbefehle`} width="max-w-2xl">
      <form
        noValidate
        className="grid grid-cols-1 gap-5"
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate({ macros: list }, { onSuccess: onClose, onError: complainOutsideFields })
        }}
      >
        <p className="text-sm text-soft">{t`Ein Knopf über der Eingabe führt mehrere Befehle nacheinander aus, je Zeile einen.`}</p>
        <ul className="grid gap-4">
          {list.map((macro, index) => (
            <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto]">
              <Field label={t`Name`} error={problems[`macros.${index}.label`] ?? null}>
                {(id) => (
                  <Input id={id} maxLength={40} value={macro.label} onChange={(event) => set(index, { label: event.target.value })} />
                )}
              </Field>
              <Button
                look="quiet"
                aria-label={t`„${macro.label}“ entfernen`}
                icon={<Trash2 size={14} />}
                onClick={() => setList(list.toSpliced(index, 1))}
                className="mt-7 sm:order-last"
              />
              <div className="max-sm:col-span-2">
                <Field label={t`Befehle`} error={problems[`macros.${index}.commands`] ?? null}>
                  {(id) => (
                    <Textarea
                      id={id}
                      rows={2}
                      value={macro.commands}
                      onChange={(event) => set(index, { commands: event.target.value })}
                      className="min-h-9 font-mono text-xs"
                    />
                  )}
                </Field>
              </div>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap justify-between gap-3">
          <Button icon={<Plus size={14} />} onClick={() => setList([...list, { label: '', commands: '' }])}>
            {t`Schnellbefehl hinzufügen`}
          </Button>
          <Button type="submit" look="solid" busy={save.isPending}>
            {t`Speichern`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function Macros({ server }: { server: ServerDetail }) {
  const [editing, setEditing] = useState(false)
  const { macros } = settingsOf(server)
  const edits = may(server, 'settings')
  const run = useSend((label: string) => send('POST', `servers/${server.id}/macro`, { label }), [])
  if (!may(server, 'players') || (macros.length === 0 && !edits)) return null
  return (
    <div className="no-bar flex items-center gap-1.5 overflow-x-auto pt-3">
      {macros.map(({ label }) => (
        <Button
          key={label}
          className="h-7 px-2.5 text-xs"
          disabled={server.state !== 'running'}
          onClick={() => run.mutate(label, { onSuccess: () => notify(label, t`Ausgeführt`), onError: complain })}
        >
          {label}
        </Button>
      ))}
      {edits && (
        <Button
          look="quiet"
          className="h-7 px-2 text-xs"
          aria-label={t`Schnellbefehle bearbeiten`}
          icon={macros.length > 0 ? <Pencil size={13} /> : <Plus size={13} />}
          onClick={() => setEditing(true)}
        >
          {macros.length > 0 ? null : t`Schnellbefehle`}
        </Button>
      )}
      {editing && <Edit server={server} onClose={() => setEditing(false)} />}
    </div>
  )
}
