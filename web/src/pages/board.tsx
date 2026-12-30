import { MoreHorizontal, Plus } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import type { BoardNotice, NoticePlace, Tone } from '@shared/types.ts'
import { Only } from '../app/session.tsx'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { dateTime } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { Button, Checkbox, Field, Input, Select, Textarea } from '../ui/controls.tsx'
import { Empty, Loaded, Page, Section } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Menu, notify } from '../ui/overlay.tsx'
import { Table } from '../ui/table.tsx'

const PLACES: { value: NoticePlace; label: string }[] = [
  { value: 'panel', label: t`Nach der Anmeldung` },
  { value: 'door', label: t`Auf der Anmeldeseite` },
  { value: 'status', label: t`Auf der Statusseite` },
]
const TONES: { value: Tone; label: string }[] = [
  { value: 'off', label: t`Info` },
  { value: 'ok', label: t`Gute Nachricht` },
  { value: 'wait', label: t`Ankündigung` },
  { value: 'fail', label: t`Störung` },
]

const forInput = (at: number | null) =>
  at === null ? '' : new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
const fromInput = (text: string) => (text ? new Date(text).getTime() : null)

function stateOf({ from, until }: BoardNotice, now = Date.now()) {
  if (until !== null && until <= now) return <StatusMark tone="off" title={t`Vorbei`} />
  if (from !== null && from > now) return <StatusMark tone="wait" title={t`Ab ${dateTime(from)}`} />
  return <StatusMark tone="ok" title={until === null ? t`Zu sehen` : t`Bis ${dateTime(until)}`} />
}

function NoticeForm({ notice, onDone }: { notice: BoardNotice | null; onDone: () => void }) {
  const [draft, setDraft] = useState({
    tone: notice?.tone ?? ('wait' as Tone),
    title: notice?.title ?? '',
    text: notice?.text ?? '',
    places: notice?.places ?? (['panel'] as NoticePlace[]),
    from: forInput(notice?.from ?? null),
    until: forInput(notice?.until ?? null),
  })
  const change = (patch: Partial<typeof draft>) => setDraft((before) => ({ ...before, ...patch }))
  const save = useSend(
    () =>
      send(notice ? 'PUT' : 'POST', notice ? `board/${notice.id}` : 'board', {
        ...draft,
        from: fromInput(draft.from),
        until: fromInput(draft.until),
      }),
    ['board', 'session'],
  )
  const problems = fieldsOf(save.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        onDone()
        notify(t`Hinweis gespeichert`, draft.title)
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      <Field label={t`Überschrift`} error={problems.title}>
        {(id) => (
          <Input
            id={id}
            value={draft.title}
            placeholder={t`Wartung am Sonntag`}
            aria-invalid={Boolean(problems.title)}
            onChange={(event) => change({ title: event.target.value })}
          />
        )}
      </Field>
      <Field label={t`Text`} error={problems.text}>
        {(id) => <Textarea id={id} rows={3} value={draft.text} onChange={(event) => change({ text: event.target.value })} />}
      </Field>
      <Field label={t`Art`}>
        {(id) => (
          <Select id={id} label={t`Art`} value={draft.tone} options={TONES} onChange={(tone) => change({ tone })} className="h-9 w-full" />
        )}
      </Field>
      <div className="grid gap-2 text-sm">
        <span className="font-medium">{t`Wo`}</span>
        <div className="grid gap-2.5">
          {PLACES.map(({ value, label }) => (
            <span key={value} className="flex items-center gap-2.5">
              <Checkbox
                label={label}
                checked={draft.places.includes(value)}
                onChange={(on) => change({ places: on ? [...draft.places, value] : draft.places.filter((entry) => entry !== value) })}
              />
              {label}
            </span>
          ))}
        </div>
        {problems.places && <p className="text-xs text-fail">{problems.places}</p>}
      </div>
      <div className="grid gap-5 sm:grid-cols-2 sm:gap-4">
        {(
          [
            ['from', t`Ab`, t`Leer heißt sofort.`],
            ['until', t`Bis`, t`Leer heißt, bis du ihn löschst.`],
          ] as const
        ).map(([key, label, hint]) => (
          <Field key={key} label={label} hint={hint} error={problems[key] ?? null}>
            {(id) => (
              <Input
                id={id}
                type="datetime-local"
                value={draft[key]}
                onChange={(event) => change({ [key]: event.target.value })}
                className="num"
              />
            )}
          </Field>
        ))}
      </div>
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>
          {notice ? t`Speichern` : t`Veröffentlichen`}
        </Button>
      </div>
    </form>
  )
}

function Board() {
  const notices = useApi<BoardNotice[]>('board')
  const [form, setForm] = useState<{ notice: BoardNotice | null } | null>(null)
  const [doomed, setDoomed] = useState<BoardNotice | null>(null)
  const remove = useSend((id: string) => send('DELETE', `board/${id}`), ['board', 'session'])
  return (
    <Page
      title={t`Hinweise`}
      intro={t`Kündige eine Wartung an oder melde eine Störung. Wer angemeldet ist, kann den Hinweis für sich ausblenden.`}
      actions={
        <Button look="solid" icon={<Plus size={14} />} onClick={() => setForm({ notice: null })}>
          {t`Hinweis schreiben`}
        </Button>
      }
    >
      <Loaded query={notices}>
        {(rows) => (
          <Section>
            {rows.length > 0 ? (
              <Table
                label={t`Hinweise`}
                rows={rows}
                id={({ id }) => id}
                onOpen={(notice) => setForm({ notice })}
                columns={[
                  {
                    key: 'title',
                    title: t`Hinweis`,
                    render: (row) => (
                      <span className="grid">
                        <span className="font-medium">{row.title}</span>
                        {row.text && <span className="line-clamp-1 text-xs text-faint">{row.text}</span>}
                      </span>
                    ),
                    cell: 'max-w-96',
                  },
                  { key: 'state', title: t`Zustand`, render: (row) => stateOf(row) },
                  {
                    key: 'places',
                    title: t`Wo`,
                    render: (row) =>
                      PLACES.filter(({ value }) => row.places.includes(value))
                        .map(({ label }) => label)
                        .join(', '),
                    cell: 'text-soft',
                    className: '@max-[52rem]:hidden',
                  },
                  {
                    key: 'menu',
                    title: '',
                    align: 'right',
                    cell: 'w-10',
                    render: (row) => (
                      <Menu
                        label={t`Aktionen für ${row.title}`}
                        trigger={<Button look="quiet" aria-label={t`Aktionen für ${row.title}`} icon={<MoreHorizontal size={16} />} />}
                        items={[
                          { label: t`Bearbeiten`, onPick: () => setForm({ notice: row }) },
                          null,
                          { label: t`Löschen`, danger: true, onPick: () => setDoomed(row) },
                        ]}
                      />
                    ),
                  },
                ]}
              />
            ) : (
              <Empty title={t`Noch kein Hinweis`} />
            )}
          </Section>
        )}
      </Loaded>
      <Dialog open={form !== null} onClose={() => setForm(null)} title={form?.notice ? t`Hinweis bearbeiten` : t`Hinweis schreiben`}>
        {form && <NoticeForm notice={form.notice} onDone={() => setForm(null)} />}
      </Dialog>
      <Confirm
        asked={doomed !== null}
        onClose={() => setDoomed(null)}
        title={t`„${doomed?.title ?? ''}“ löschen?`}
        text={t`Er verschwindet sofort überall.`}
        action={t`Löschen`}
        onConfirm={() => remove.mutateAsync(doomed!.id).then(() => undefined, complain)}
      />
    </Page>
  )
}

export const BoardPage = () => (
  <Only right="look" title={t`Hinweise`}>
    <Board />
  </Only>
)
