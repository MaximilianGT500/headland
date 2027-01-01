import { CalendarPlus, Check, ExternalLink, Pencil, Trash2, X } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import { type DateWish, type Meeting, type MeetingDate, nextOf, NO_PAGE, PACK_FOLDERS, type PublicPage, slugOf } from '@shared/meeting.ts'
import { may } from '@shared/rights.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { Server, ServerDetail } from '@shared/types.ts'
import { ServerPage } from '../app/server.tsx'
import { HabitSettings, Moment, nextEvening } from '../app/when.tsx'
import { fieldsOf, linkTo, send, useApi, useSend } from '../lib/api.ts'
import { ago, dateTime } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { useFilters } from '../lib/search.ts'
import { settingsOf, useSettings } from '../lib/settings.ts'
import { Button, Checkbox, CopyButton, Field, Input, Select, Switch, Textarea } from '../ui/controls.tsx'
import { Empty, Loaded, SaveBar, Section, Setting, Tabs } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, notify } from '../ui/overlay.tsx'

const LENGTHS = [60, 120, 180, 240, 360, 1440, 2880].map((minutes) => ({
  value: String(minutes),
  label: minutes < 1440 ? (minutes === 60 ? t`1 Stunde` : t`${minutes / 60} Stunden`) : minutes === 1440 ? t`Den ganzen Tag` : t`Zwei Tage`,
}))

function DateDialog({ server, date, onClose }: { server: string; date: MeetingDate | null; onClose: () => void }) {
  const [wish, setWish] = useState<DateWish>(
    date ?? { title: '', text: '', at: nextEvening(), minutes: 120, weekly: false, remind: true, wake: false, game: null },
  )
  const area = `servers/${server}/meeting`
  const save = useSend(() => {
    const { title, text, at, minutes, weekly, remind, wake, game } = wish
    const body = { title, text, at, minutes, weekly, remind, wake, game }
    return date ? send('PUT', `${area}/dates/${date.id}`, body) : send('POST', `${area}/dates`, body)
  }, [area])
  const problems = fieldsOf(save.error)
  const set = (patch: Partial<DateWish>) => setWish({ ...wish, ...patch })
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, { onSuccess: onClose, onError: complainOutsideFields })
  }
  return (
    <Dialog open onClose={onClose} title={date ? t`Termin ändern` : t`Neuer Termin`}>
      <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-5">
        <Field label={t`Was`} error={problems.title ?? null}>
          {(id) => (
            <Input
              id={id}
              autoFocus
              value={wish.title}
              maxLength={80}
              placeholder={t`Bauabend, Drachenkampf, Umzug`}
              onChange={(event) => set({ title: event.target.value })}
            />
          )}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t`Wann`} error={problems.at ?? null}>
            {(id) => <Moment id={id} value={wish.at} onChange={(at) => set({ at })} />}
          </Field>
          <Field label={t`Wie lange`} error={problems.minutes ?? null}>
            {(id) => (
              <Select
                id={id}
                label={t`Wie lange`}
                value={String(wish.minutes)}
                options={
                  LENGTHS.some(({ value }) => value === String(wish.minutes))
                    ? LENGTHS
                    : [...LENGTHS, { value: String(wish.minutes), label: t`${wish.minutes} Minuten` }]
                }
                onChange={(minutes) => set({ minutes: Number(minutes) })}
                className="h-9 w-full"
              />
            )}
          </Field>
        </div>
        <Field label={t`Worum geht es`} error={problems.text ?? null}>
          {(id) => <Textarea id={id} rows={3} maxLength={1000} value={wish.text} onChange={(event) => set({ text: event.target.value })} />}
        </Field>
        <HabitSettings wish={wish} onChange={set} />
        {wish.game && (
          <p className="text-sm text-soft">{t`Hier beginnt ein Wettbewerb. Disziplin und Preise änderst du in der Spielleitung unter Wettbewerbe.`}</p>
        )}
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={save.isPending}>
            {date ? t`Speichern` : t`Eintragen`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function Dates({ server, meeting }: { server: ServerDetail; meeting: Meeting }) {
  const [open, setOpen] = useState<MeetingDate | 'new' | null>(null)
  const [dropping, setDropping] = useState<MeetingDate | null>(null)
  const area = `servers/${server.id}/meeting`
  const drop = useSend((id: string) => send('DELETE', `${area}/dates/${id}`), [area])
  const manage = may(server, 'players')
  const now = Date.now()
  const over = ({ next, minutes }: MeetingDate) => next + minutes * 60_000 < now
  const dates = meeting.dates.map((date) => ({ ...date, next: nextOf(date, now) })).sort((a, b) => a.next - b.next)
  const row = (date: MeetingDate) => (
    <li key={date.id} className="grid gap-x-6 gap-y-1 border-b border-line py-4 sm:grid-cols-[11rem_minmax(0,1fr)_auto]">
      <span className="num text-sm">
        <span className="block font-medium">{dateTime(date.next)}</span>
        <span className="text-xs text-faint">{over(date) ? t`Vorbei` : date.next <= now ? t`Läuft gerade¦Termin` : ago(date.next)}</span>
      </span>
      <span className="min-w-0 text-sm">
        <span className="block font-medium break-words">{date.title}</span>
        {date.text && <span className="block break-words whitespace-pre-line text-soft">{date.text}</span>}
        <span className="flex flex-wrap gap-x-4 text-xs text-faint">
          {date.weekly && <span>{t`Jede Woche`}</span>}
          {date.wake && <span>{t`Startet den Server`}</span>}
          {date.game && <span>{t`Mit Wettbewerb`}</span>}
        </span>
      </span>
      {manage && (
        <span className="flex items-start gap-1">
          <Button look="quiet" aria-label={t`Termin ändern`} icon={<Pencil size={14} />} onClick={() => setOpen(date)} />
          <Button look="quiet" aria-label={t`Termin löschen`} icon={<Trash2 size={14} />} onClick={() => setDropping(date)} />
        </span>
      )}
    </li>
  )
  const coming = dates.filter((date) => !over(date))
  const past = dates.filter(over).toReversed()
  return (
    <>
      <Section
        first
        title={t`Termine`}
        actions={
          manage && (
            <Button icon={<CalendarPlus size={14} />} onClick={() => setOpen('new')}>
              {t`Neuer Termin`}
            </Button>
          )
        }
      >
        {coming.length === 0 ? (
          <Empty title={t`Gerade steht nichts an`}>
            {t`Verabrede dich zu einem Bauabend oder einem Kampf. Headland erinnert im Spiel und auf der öffentlichen Seite daran.`}
          </Empty>
        ) : (
          <ul className="border-t border-line">{coming.map(row)}</ul>
        )}
      </Section>
      {past.length > 0 && (
        <Section title={t`Vorbei`}>
          <ul className="border-t border-line">{past.map(row)}</ul>
        </Section>
      )}
      {open && <DateDialog server={server.id} date={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
      <Confirm
        asked={dropping !== null}
        onClose={() => setDropping(null)}
        title={t`„${dropping?.title ?? ''}“ löschen?`}
        text={
          dropping?.weekly
            ? t`Damit verschwinden auch alle künftigen Wiederholungen.`
            : t`Der Termin verschwindet auch von der öffentlichen Seite.`
        }
        action={t`Löschen`}
        onConfirm={() => drop.mutateAsync(dropping!.id).catch(complain)}
      />
    </>
  )
}

function Requests({ server, meeting }: { server: ServerDetail; meeting: Meeting }) {
  const area = `servers/${server.id}/meeting`
  const decide = useSend(
    ({ id, yes }: { id: string; yes: boolean }) => send('POST', `${area}/requests/${id}`, { yes }),
    [area, `servers/${server.id}/players`],
  )
  const drop = useSend((id: string) => send('DELETE', `${area}/requests/${id}`), [area])
  const open = meeting.requests.filter(({ state }) => state === 'open')
  const done = meeting.requests.filter(({ state }) => state !== 'open')
  const { page } = settingsOf(server)
  return (
    <>
      {open.length === 0 ? (
        <Empty title={t`Keine offenen Anfragen`}>
          {page.on && page.requests
            ? t`Wer mitspielen möchte, meldet sich über die öffentliche Seite. Nimmst du an, steht die Person sofort auf der Whitelist.`
            : t`Schalte die öffentliche Seite und dort die Anfragen ein, dann können sich Leute für die Whitelist melden.`}
        </Empty>
      ) : (
        <ul className="border-t border-line">
          {open.map(({ id, name, text, at }) => (
            <li key={id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-line py-4 text-sm">
              <span className="min-w-0 flex-1 basis-60">
                <span className="font-medium">{name}</span> <span className="text-xs text-faint">{ago(at)}</span>
                {text && <span className="block break-words whitespace-pre-line text-soft">{text}</span>}
              </span>
              <span className="flex gap-2">
                <Button
                  look="quiet"
                  icon={<X size={14} />}
                  disabled={decide.isPending}
                  onClick={() => decide.mutate({ id, yes: false }, { onError: complain })}
                >
                  {t`Ablehnen`}
                </Button>
                <Button
                  icon={<Check size={14} />}
                  disabled={decide.isPending}
                  onClick={() =>
                    decide.mutate({ id, yes: true }, { onSuccess: () => notify(t`Steht auf der Whitelist`, name), onError: complain })
                  }
                >
                  {t`Annehmen`}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {done.length > 0 && (
        <Section title={t`Entschieden`}>
          <ul className="border-t border-line">
            {done.map(({ id, name, at, state, by }) => (
              <li key={id} className="flex items-center gap-4 border-b border-line py-2.5 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
                <StatusMark tone={state === 'yes' ? 'ok' : 'off'} title={state === 'yes' ? t`Angenommen` : t`Abgelehnt`} />
                <span className="text-xs text-faint max-sm:hidden">{t`${by}, ${ago(at)}`}</span>
                <Button
                  look="quiet"
                  aria-label={t`Eintrag löschen`}
                  icon={<Trash2 size={14} />}
                  onClick={() => drop.mutate(id, { onError: complain })}
                />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  )
}

function PublicSettings({ server }: { server: ServerDetail }) {
  const stored = { ...NO_PAGE, ...settingsOf(server).page }
  const [draft, setDraft] = useState<PublicPage | null>(null)
  const others = useApi<Server[]>('servers').data ?? []
  const save = useSettings(server)
  const problems = fieldsOf(save.error)
  const page = draft ?? stored
  const set = (patch: Partial<PublicPage>) => setDraft({ ...page, ...patch })
  const taken = others.some((other) => other.id !== server.id && other.page !== null && other.page === page.slug)
  const address = linkTo(`/s/${page.slug}`)
  const proxy = SOFTWARE_INFO[server.software].proxy
  return (
    <>
      <p className="max-w-prose pb-4 text-sm text-soft">
        {t`Eine Seite für deine Spieler, ohne Anmeldung: Adresse, wer online ist, Termine und auf Wunsch die Karte.`}
      </p>
      <div className="border-t border-line">
        <Setting title={t`Seite veröffentlichen`} hint={stored.on ? undefined : t`Bis dahin sieht sie niemand`}>
          {(id) => (
            <Switch
              id={id}
              label={t`Seite veröffentlichen`}
              checked={page.on}
              onChange={(on) => set({ on, slug: page.slug || slugOf(server.name) || server.id })}
            />
          )}
        </Setting>
        <Setting
          wide
          title={t`Adresse`}
          error={problems['page.slug'] ?? (taken ? t`Diese Adresse benutzt schon ein anderer Server` : undefined)}
          hint={
            stored.on && page.slug === stored.slug ? (
              <span className="flex items-center gap-1">
                <a
                  href={`/s/${page.slug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-w-0 items-center gap-1 underline underline-offset-4 hover:text-ink"
                >
                  {address}
                  <ExternalLink size={12} />
                </a>
                <CopyButton text={address} label={t`Adresse kopieren`} />
              </span>
            ) : (
              address
            )
          }
        >
          {(id) => (
            <Input
              id={id}
              value={page.slug}
              maxLength={40}
              spellCheck={false}
              onChange={(event) => set({ slug: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })}
              className="font-mono"
            />
          )}
        </Setting>
        {!proxy && (
          <>
            <Setting title={t`Karte zeigen`} hint={t`Flach und in 3D, ohne Spieler. Wer sie ansieht, findet damit auch versteckte Häuser.`}>
              {(id) => <Switch id={id} label={t`Karte zeigen`} checked={page.map} onChange={(map) => set({ map })} />}
            </Setting>
            {page.map && (
              <Setting title={t`Orte auf der Karte`} hint={t`Alle Orte, die ihr auf der Karte gemerkt habt`}>
                {(id) => <Switch id={id} label={t`Orte auf der Karte`} checked={page.places} onChange={(places) => set({ places })} />}
              </Setting>
            )}
          </>
        )}
        {SOFTWARE_INFO[server.software].content === 'mod' && (
          <>
            <Setting
              title={t`Modpack für Mitspieler`}
              hint={
                server.packInfo?.project
                  ? t`Zeigt, mit welchem Modpack und in welcher Version dieser Server läuft.`
                  : t`Headland packt die Mods dieses Servers für deine Mitspieler zusammen. Ändert sich etwas, steht unter demselben Link die neue Fassung.`
              }
            >
              {(id) => <Switch id={id} label={t`Modpack für Mitspieler`} checked={page.pack} onChange={(pack) => set({ pack })} />}
            </Setting>
            {page.pack && !server.packInfo?.project && (
              <Setting
                title={t`Ordner mitnehmen`}
                hint={t`Jeder kann die Datei laden. Nimm config nur mit, wenn darin keine Passwörter stehen. Mods, die es bei Modrinth nicht gibt, liegen selbst im Paket. Prüf, ob ihre Lizenz das erlaubt.`}
              >
                {() => (
                  <div className="grid gap-2.5">
                    {PACK_FOLDERS.map((folder) => (
                      <label key={folder} className="flex cursor-pointer items-center justify-end gap-2.5 font-mono text-xs">
                        {folder}
                        <Checkbox
                          label={folder}
                          checked={page.packFolders.includes(folder)}
                          onChange={(on) =>
                            set({ packFolders: on ? [...page.packFolders, folder] : page.packFolders.filter((entry) => entry !== folder) })
                          }
                        />
                      </label>
                    ))}
                  </div>
                )}
              </Setting>
            )}
          </>
        )}
        <Setting title={t`Anfragen für die Whitelist`} hint={t`Wer mitspielen möchte, trägt dort den Spielernamen ein. Du entscheidest.`}>
          {(id) => (
            <Switch id={id} label={t`Anfragen für die Whitelist`} checked={page.requests} onChange={(requests) => set({ requests })} />
          )}
        </Setting>
        {page.requests && (
          <Setting wide title={t`Frage dazu`} hint={t`Leer lassen, wenn der Name reicht`} error={problems['page.question']}>
            {(id) => (
              <Input
                id={id}
                value={page.question}
                maxLength={200}
                placeholder={t`Woher kennst du uns?`}
                onChange={(event) => set({ question: event.target.value })}
              />
            )}
          </Setting>
        )}
        <Setting
          wide
          title={t`Text auf der Seite`}
          hint={t`Regeln, Besonderheiten, Kontakt. Zeilen mit - werden zur Liste, mit # zur Überschrift.`}
          error={problems['page.text']}
        >
          {(id) => <Textarea id={id} rows={7} maxLength={4000} value={page.text} onChange={(event) => set({ text: event.target.value })} />}
        </Setting>
      </div>
      <SaveBar
        open={draft !== null && JSON.stringify(draft) !== JSON.stringify(stored)}
        busy={save.isPending}
        onReset={() => {
          setDraft(null)
          save.reset()
        }}
        onSave={() =>
          taken
            ? notify(t`Diese Adresse benutzt schon ein anderer Server`, undefined, { tone: 'fail' })
            : save.mutate(
                { page },
                {
                  onSuccess: () => {
                    setDraft((now) => (now === draft ? null : now))
                    notify(t`Gespeichert`)
                  },
                  onError: complainOutsideFields,
                },
              )
        }
      />
    </>
  )
}

export function MeetingPage() {
  const [search, setFilters] = useFilters()
  const view = search.view ?? 'termine'
  return (
    <ServerPage title={t`Treffpunkt`}>
      {(server) => <MeetingView server={server} view={view} onView={(next) => setFilters({ view: next === 'termine' ? '' : next })} />}
    </ServerPage>
  )
}

function MeetingView({ server, view, onView }: { server: ServerDetail; view: string; onView: (view: string) => void }) {
  const meeting = useApi<Meeting>(`servers/${server.id}/meeting`)
  const waiting = meeting.data?.requests.filter(({ state }) => state === 'open').length ?? 0
  return (
    <>
      <Tabs
        value={view}
        onChange={onView}
        tabs={[
          { value: 'termine', label: t`Termine` },
          ...(may(server, 'players') ? [{ value: 'anfragen', label: t`Anfragen`, count: waiting }] : []),
          ...(may(server, 'settings') ? [{ value: 'seite', label: t`Öffentliche Seite` }] : []),
        ]}
      />
      <div className="pt-6">
        {view === 'seite' && may(server, 'settings') ? (
          <PublicSettings server={server} />
        ) : (
          <Loaded query={meeting}>
            {(data) =>
              view === 'anfragen' && may(server, 'players') ? (
                <Requests server={server} meeting={data} />
              ) : (
                <Dates server={server} meeting={data} />
              )
            }
          </Loaded>
        )}
      </div>
    </>
  )
}
