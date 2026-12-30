import { Link } from '@tanstack/react-router'
import { Download, MoreHorizontal, Plus, Save } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import type { Backup, BackupsState, Job, ServerDetail } from '@shared/types.ts'
import { isUp } from '../app/power.tsx'
import { ServerPage, useServerJob } from '../app/server.tsx'
import { has } from '../app/nav.ts'
import { useMe } from '../app/session.tsx'
import { saveFile, send, useApi, useSend } from '../lib/api.ts'
import { ago, bytes, count, dateTime, percent, plural } from '../lib/format.ts'
import { useFilters } from '../lib/search.ts'
import { rich, say, t } from '../lib/i18n.ts'
import { REASON } from '../lib/words.ts'
import { Button, Checkbox, Field, Input } from '../ui/controls.tsx'
import { Empty, Facts, Figure, Figures, Loaded, Notice, Notices, Section } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, Confirm, Dialog, Drawer, Menu, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'

const DUMPS = '.headland'

interface Part {
  name: string
  size: number
  folder: boolean
}

const Health = ({ backup }: { backup: Backup }) =>
  backup.damaged ? (
    <StatusMark tone="fail" title={t`Beschädigt`} />
  ) : backup.checkedAt ? (
    <StatusMark tone="ok" title={t`Geprüft`} />
  ) : (
    <StatusMark tone="off" title={t`Nicht geprüft`} />
  )

const COLUMNS: Column<Backup>[] = [
  {
    key: 'at',
    title: t`Zeitpunkt`,
    sort: (row) => row.at,
    render: (row) => (
      <span className="grid">
        <span className="font-medium">{dateTime(row.at)}</span>
        <span className="truncate text-xs text-faint">{say(row.note) || REASON[row.reason]}</span>
      </span>
    ),
  },
  { key: 'health', title: t`Zustand`, render: (row) => <Health backup={row} />, className: '@max-[34rem]:hidden' },
  { key: 'kept', title: '', render: (row) => (row.kept ? t`Bleibt` : ''), cell: 'text-soft', className: '@max-[58rem]:hidden' },
  {
    key: 'size',
    title: t`Inhalt`,
    align: 'right',
    sort: (row) => row.size,
    render: (row) => bytes(row.size),
    className: '@max-[44rem]:hidden',
  },
  { key: 'added', title: t`Belegt`, align: 'right', sort: (row) => row.added, render: (row) => bytes(row.added) },
]

const AWAY: Column<Backup> = {
  key: 'away',
  title: t`Fernsicherung`,
  render: (row) => (row.awayAt ? <StatusMark tone="ok" title={t`Liegt dort`} /> : <StatusMark tone="wait" title={t`Unterwegs`} />),
  className: '@max-[50rem]:hidden',
}

function RestoreForm({ server, backup, onDone }: { server: ServerDetail; backup: Backup; onDone: () => void }) {
  const parts = useApi<Part[]>(`servers/${server.id}/backups/${backup.id}`)
  const [chosen, setChosen] = useState(new Set<string>())
  const restore = useSend(() => send<{ job: Job }>('POST', `servers/${server.id}/backups/${backup.id}/restore`, { only: [...chosen] }), [])
  const off = isUp(server)
  return (
    <Section title={t`Wiederherstellen`} note={chosen.size === 0 ? t`Alles` : plural(chosen.size, t`Teil`, t`Teile`)}>
      <Loaded query={parts}>
        {(list) => (
          <>
            <ul className="text-sm">
              {list.map((part) => (
                <li key={part.name} className="flex items-center gap-3 border-b border-line py-2">
                  <Checkbox
                    label={part.name === DUMPS ? t`Datenbanken` : part.name}
                    checked={chosen.has(part.name)}
                    onChange={(on) =>
                      setChosen((before) => new Set(on ? [...before, part.name] : [...before].filter((name) => name !== part.name)))
                    }
                  />
                  {part.name === DUMPS ? (
                    <span className="min-w-0 flex-1 truncate">{t`Datenbanken`}</span>
                  ) : (
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">
                      {part.name}
                      {part.folder && '/'}
                    </span>
                  )}
                  <span className="num text-soft">{bytes(part.size)}</span>
                </li>
              ))}
            </ul>
            <p className="max-w-prose pt-4 text-sm text-soft">
              {off
                ? t`Zum Wiederherstellen muss der Server aus sein.`
                : t`Ohne Auswahl kommt alles zurück. Der jetzige Stand wird vorher gesichert.`}
            </p>
            <Confirm
              trigger={
                <Button className="mt-4" disabled={off} busy={restore.isPending}>
                  {chosen.size === 0 ? t`Alles wiederherstellen` : t`Auswahl wiederherstellen`}
                </Button>
              }
              title={t`Stand vom ${dateTime(backup.at)} wiederherstellen?`}
              text={t`Was seitdem passiert ist, ist danach weg. Es bleibt aber in einem neuen Backup erhalten.`}
              action={t`Wiederherstellen`}
              onConfirm={() => restore.mutateAsync().then(onDone, complain)}
            />
          </>
        )}
      </Loaded>
    </Section>
  )
}

export function BackupsPage() {
  return (
    <ServerPage area="backups" title={t`Backups`}>
      {(server) => <BackupList server={server} />}
    </ServerPage>
  )
}

function BackupList({ server }: { server: ServerDetail }) {
  const [search, setFilters] = useFilters()
  const [making, setMaking] = useState(false)
  const [note, setNote] = useState('')
  const area = `servers/${server.id}/backups`
  const job = useServerJob(server.id)
  const state = useApi<BackupsState>(area)
  const make = useSend(() => send<{ job: Job }>('POST', area, { note }), [])
  const check = useSend((id: string) => send<{ job: Job }>('POST', `${area}/${id}/check`), [])
  const keep = useSend((input: { id: string; on: boolean }) => send('PUT', `${area}/${input.id}`, { on: input.on }), [area])
  const remove = useSend((id: string) => send<{ job: Job }>('DELETE', `${area}/${id}`), [])
  const again = useSend(() => send('POST', `${area}/away`), [area])
  const me = useMe()
  const { keepLast, keepDaily, keepWeekly } = server.settings
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    make.mutate(undefined, {
      onSuccess: () => {
        setNote('')
        setMaking(false)
      },
      onError: complain,
    })
  }
  return (
    <Loaded query={state}>
      {({ backups, stored, away }) => {
        const open = backups.find(({ id }) => id === search.open)
        const whole = backups.reduce((sum, { size }) => sum + size, 0)
        return (
          <>
            {away.problem && (
              <Notices>
                <Notice
                  tone="wait"
                  title={t`Die Fernsicherung klappt gerade nicht`}
                  action={
                    <Button busy={again.isPending || away.busy} onClick={() => again.mutate(undefined, { onError: complain })}>
                      {t`Noch einmal versuchen`}
                    </Button>
                  }
                >
                  {say(away.problem)}
                </Notice>
              </Notices>
            )}
            {backups.length > 0 && (
              <Section>
                <Figures>
                  <Figure label={t`Backups`} value={count(backups.length)} note={t`Das letzte ${ago(backups[0]!.at)}`} />
                  <Figure label={t`Auf der Platte`} value={bytes(stored)} note={t`statt ${bytes(whole)} als einzelne Kopien`} />
                  <Figure
                    label={t`Gespart`}
                    value={percent(Math.max(0, 1 - stored / Math.max(1, whole)))}
                    note={t`Gleiche Teile liegen nur einmal da`}
                  />
                </Figures>
              </Section>
            )}
            <Section
              title={t`Alle Backups`}
              actions={
                <Button
                  look="solid"
                  icon={<Plus size={14} />}
                  disabled={Boolean(job)}
                  title={job ? t`Erst muss „${say(job.title)}“ fertig werden` : undefined}
                  onClick={() => setMaking(true)}
                >
                  {t`Backup anlegen`}
                </Button>
              }
            >
              {backups.length > 0 ? (
                <Table
                  label={t`Backups`}
                  rows={backups}
                  columns={away.on ? [...COLUMNS.slice(0, 2), AWAY, ...COLUMNS.slice(2)] : COLUMNS}
                  id={(row) => row.id}
                  onOpen={(row) => setFilters({ open: row.id })}
                  active={search.open ?? null}
                />
              ) : (
                <Empty title={t`Noch keine Backups`}>
                  {t`Das erste kopiert alles, jedes weitere nur, was sich geändert hat. Der Server darf dabei weiterlaufen.`}
                </Empty>
              )}
              <p className="max-w-prose pt-5 text-xs text-faint">
                {t`Headland behält die letzten ${keepLast}, dazu ${keepDaily} tägliche und ${keepWeekly} wöchentliche. Das änderst du unter Einstellungen, einen Zeitplan legst du unter Aufgaben an.`}
              </p>
              {!away.on && has(me, 'settings') && backups.length > 0 && (
                <p className="max-w-prose pt-2 text-xs text-faint">
                  {rich(t`Sie liegen nur auf diesem Rechner. Mit einer <0>Fernsicherung</0> überstehen sie auch, wenn er kaputtgeht.`, [
                    <Link key="fern" to="/verwaltung/fernsicherung" className="underline underline-offset-4 hover:text-ink" />,
                  ])}
                </p>
              )}
            </Section>
            <Drawer open={Boolean(open)} onClose={() => setFilters({ open: '' })} title={t`Backup`}>
              {open && (
                <>
                  <div className="flex flex-wrap items-center gap-3 pt-8 pb-6">
                    <h2 className="mr-auto text-xl font-medium tracking-[-0.015em]">{dateTime(open.at)}</h2>
                    <Button icon={<Download size={14} />} onClick={() => saveFile(`${area}/${open.id}/download`)}>
                      {t`Als ZIP`}
                    </Button>
                    <Menu
                      label={t`Mehr`}
                      trigger={<Button look="quiet" icon={<MoreHorizontal size={16} />} />}
                      items={[
                        { label: t`Unversehrtheit prüfen`, onPick: () => check.mutate(open.id, { onError: complain }), off: Boolean(job) },
                        open.kept
                          ? {
                              label: t`Darf aufgeräumt werden`,
                              onPick: () => keep.mutate({ id: open.id, on: false }, { onError: complain }),
                            }
                          : {
                              label: t`Dauerhaft behalten`,
                              onPick: () =>
                                keep.mutate(
                                  { id: open.id, on: true },
                                  { onSuccess: () => notify(t`Dieses Backup bleibt`), onError: complain },
                                ),
                            },
                        null,
                        {
                          label: t`Löschen`,
                          danger: true,
                          off: Boolean(job),
                          onPick: () => remove.mutate(open.id, { onSuccess: () => setFilters({ open: '' }), onError: complain }),
                        },
                      ]}
                    />
                  </div>
                  <Section title={t`Angaben`}>
                    <Facts
                      items={[
                        [t`Anlass`, REASON[open.reason]],
                        ...(open.note ? [[t`Notiz`, say(open.note)] as [string, string]] : []),
                        [t`Inhalt`, t`${bytes(open.size)} in ${plural(open.files, t`Datei`, t`Dateien`)}`],
                        [t`Neu belegt`, bytes(open.added)],
                        [t`Zustand`, <Health key="health" backup={open} />],
                        ...(open.checkedAt ? [[t`Zuletzt geprüft`, ago(open.checkedAt)] as [string, string]] : []),
                        ...(away.on
                          ? [
                              [t`Fernsicherung`, open.awayAt ? t`Liegt dort seit ${dateTime(open.awayAt)}` : t`Unterwegs`] as [
                                string,
                                string,
                              ],
                            ]
                          : []),
                        ...(open.kept ? [[t`Aufräumen`, t`Bleibt, bis du es löschst`] as [string, string]] : []),
                      ]}
                    />
                  </Section>
                  <RestoreForm key={open.id} server={server} backup={open} onDone={() => setFilters({ open: '' })} />
                </>
              )}
            </Drawer>
            <Dialog open={making} onClose={() => setMaking(false)} title={t`Backup anlegen`}>
              <form onSubmit={submit} className="grid grid-cols-1 gap-5">
                <Field label={t`Notiz`} hint={t`Hilft dir später beim Wiederfinden.`}>
                  {(id) => (
                    <Input id={id} value={note} placeholder={t`Muss nicht sein`} onChange={(event) => setNote(event.target.value)} />
                  )}
                </Field>
                <div className="flex justify-end">
                  <Button type="submit" look="solid" icon={<Save size={14} />} busy={make.isPending}>
                    {t`Backup anlegen`}
                  </Button>
                </div>
              </form>
            </Dialog>
          </>
        )
      }}
    </Loaded>
  )
}
