import { Trash2 } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import type { Remark, RemarkKind, ServerDetail } from '@shared/types.ts'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { ago, dateTime, plural } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { Button, Field, Segments, Textarea } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Loaded, Section } from '../ui/layout.tsx'
import { complain, complainOutsideFields, Dialog, notify } from '../ui/overlay.tsx'

const KIND: Record<RemarkKind, string> = {
  note: t`Notiz`,
  warn: t`Verwarnung`,
  kick: t`Rausgeworfen`,
  ban: t`Gesperrt`,
  unban: t`Entsperrt`,
}
type Wish = 'note' | 'warn' | 'letter'
const WISHES: { value: Wish; label: string }[] = [
  { value: 'note', label: t`Notiz` },
  { value: 'warn', label: t`Verwarnung` },
  { value: 'letter', label: t`Nachricht` },
]
const HINTS: Record<Wish, string> = {
  note: t`Sieht nur, wer Spieler verwalten darf.`,
  warn: t`Erscheint groß im Bild. Ist die Person nicht da, liest sie es beim nächsten Besuch.`,
  letter: t`Steht im Chat, sobald die Person das nächste Mal spielt.`,
}

function RemarkDialog({ server, uuid, name, onClose }: { server: string; uuid: string; name: string; onClose: () => void }) {
  const [kind, setKind] = useState<Wish>('note')
  const [text, setText] = useState('')
  const area = `servers/${server}/players/${uuid}/remarks`
  const save = useSend(() => send('POST', area, { kind, text }), [area])
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        notify(kind === 'letter' ? t`Nachricht hinterlassen` : t`Eingetragen`, name)
        onClose()
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <Dialog open onClose={onClose} title={t`Eintrag für ${name}`}>
      <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-5">
        <div>
          <Segments label={t`Art`} value={kind} options={WISHES} onChange={setKind} />
        </div>
        <Field label={t`Text`} hint={HINTS[kind]} error={fieldsOf(save.error).text ?? null}>
          {(id) => <Textarea id={id} autoFocus rows={4} maxLength={500} value={text} onChange={(event) => setText(event.target.value)} />}
        </Field>
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={save.isPending}>
            {kind === 'letter' ? t`Hinterlassen` : t`Eintragen`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function Remarks({ server, uuid, name }: { server: ServerDetail; uuid: string; name: string }) {
  const area = `servers/${server.id}/players/${uuid}/remarks`
  const list = useApi<Remark[]>(area)
  const [adding, setAdding] = useState(false)
  const drop = useSend((id: string) => send('DELETE', `${area}/${id}`), [area])
  const warned = list.data?.filter(({ kind }) => kind === 'warn').length ?? 0
  return (
    <Section
      title={t`Akte`}
      note={warned > 0 ? plural(warned, t`Verwarnung`, t`Verwarnungen`) : undefined}
      actions={<Button onClick={() => setAdding(true)}>{t`Eintrag hinzufügen`}</Button>}
    >
      <Loaded query={list}>
        {(remarks) =>
          remarks.length === 0 ? (
            <p className="text-sm text-soft">{t`Noch nichts. Sperren und Rauswürfe aus dem Panel stehen hier von selbst.`}</p>
          ) : (
            <ul className="border-t border-line">
              {remarks.map((remark) => (
                <li key={remark.id} className="group flex items-start gap-3 border-b border-line py-2.5 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span className={cx('font-medium', remark.kind === 'ban' && 'text-fail', remark.kind === 'warn' && 'text-wait')}>
                        {KIND[remark.kind]}
                      </span>
                      {remark.until && <span className="num text-xs text-wait">{t`bis ${dateTime(remark.until)}`}</span>}
                      <span className="text-xs text-faint">{t`${remark.by}, ${ago(remark.at)}`}</span>
                    </span>
                    {remark.text && <span className="block break-words whitespace-pre-wrap text-soft">{remark.text}</span>}
                  </span>
                  <Button
                    look="quiet"
                    aria-label={t`Eintrag löschen`}
                    icon={<Trash2 size={14} />}
                    onClick={() => drop.mutate(remark.id, { onError: complain })}
                  />
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
      {adding && <RemarkDialog server={server.id} uuid={uuid} name={name} onClose={() => setAdding(false)} />}
    </Section>
  )
}
