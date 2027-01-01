import { Check, EyeOff, MoreHorizontal, ShieldCheck, UserPlus, X } from 'lucide-react'
import { useState, type SubmitEvent, type ReactNode } from 'react'
import { type GateEntry, type GateGuest, type GateRules, type GateState, HOW_IN, idleOut, type Knock, outAt } from '@shared/gate.ts'
import type { Meeting } from '@shared/meeting.ts'
import { may } from '@shared/rights.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { Server, ServerDetail } from '@shared/types.ts'
import { fieldsOf, get, send, useApi, useSend } from '../lib/api.ts'
import { ago, date, dateTime, duration, few, plural } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { useFilters } from '../lib/search.ts'
import { Button, Choice, Field, Input, SearchField, Select, Switch, Textarea } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Notice, SaveBar, Section, Setting } from '../ui/layout.tsx'
import { Face } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Menu, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'
import { HOUR, Span, Until } from './spans.tsx'

const NAME = /^[.*]?\w{1,16}$/
const areaOf = (server: string) => `servers/${server}/gate`

export function originOf({ how, by }: Pick<GateGuest, 'how' | 'by'>): string {
  if (how === 'key') return t`Mit dem Schlüssel ${by}`
  if (how === 'friend') return t`Eingeladen von ${by}`
  if (how === 'panel') return t`Eingetragen von ${by}`
  return say(HOW_IN[how])
}

function Line({
  uuid,
  name,
  title,
  text,
  children,
}: {
  uuid: string
  name: string
  title: ReactNode
  text: ReactNode
  children: ReactNode
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line py-3 text-sm">
      <span className="flex min-w-0 flex-1 basis-64 items-center gap-3">
        <Face uuid={uuid} name={name} size={28} />
        <span className="min-w-0">
          <span className="block font-medium">{title}</span>
          <span className="block break-words text-soft">{text}</span>
        </span>
      </span>
      <span className="flex gap-2 max-sm:w-full max-sm:flex-row-reverse max-sm:justify-end max-sm:pl-10">{children}</span>
    </li>
  )
}

const wasHere = ({ before }: Knock) =>
  before &&
  (before.what === 'idle' ? t`Flog ${ago(before.at)} raus, weil zu lange nicht da.` : t`Stand bis ${date(before.at)} auf der Liste.`)

export function AtTheDoor({ server, gate }: { server: ServerDetail; gate: GateState }) {
  const area = areaOf(server.id)
  const meeting = useApi<Meeting>(`servers/${server.id}/meeting`)
  const allow = useSend((name: string) => send('POST', `${area}/guests`, { names: [name], how: 'knock' }), [area])
  const hide = useSend((name: string) => send('PUT', `${area}/knocks`, { name, quiet: true }), [area])
  const decide = useSend(
    ({ id, yes }: { id: string; yes: boolean }) => send('POST', `servers/${server.id}/meeting/requests/${id}`, { yes }),
    [area, `servers/${server.id}/meeting`],
  )
  const seat = useSend(({ id, yes }: { id: string; yes: boolean }) => send('POST', `${area}/queue/${id}`, { yes }), [area])
  const requests = (meeting.data?.requests ?? []).filter(({ state }) => state === 'open')
  const knocks = gate.knocks.filter(({ quiet }) => !quiet)
  const on = (name: string) => ({ onSuccess: () => notify(t`Steht auf der Whitelist`, name), onError: complain })
  if (requests.length + knocks.length + gate.waiting.length === 0) return null
  return (
    <Section first title={t`Vor der Tür`} note={gate.waiting.length > 0 ? t`${gate.waiting.length} auf der Warteliste` : undefined}>
      <ul className="border-t border-line">
        {requests.map(({ id, name, text, at }) => (
          <Line key={id} uuid="" name={name} title={t`${name} möchte mitspielen`} text={text || ago(at)}>
            <Button look="quiet" icon={<X size={14} />} onClick={() => decide.mutate({ id, yes: false }, { onError: complain })}>
              {t`Ablehnen`}
            </Button>
            <Button icon={<Check size={14} />} busy={decide.isPending} onClick={() => decide.mutate({ id, yes: true }, on(name))}>
              {t`Annehmen`}
            </Button>
          </Line>
        ))}
        {knocks.map((knock) => (
          <Line
            key={knock.name}
            uuid={knock.uuid ?? ''}
            name={knock.name}
            title={knock.name}
            text={
              <>
                {knock.count === 1
                  ? t`Wollte ${ago(knock.lastAt)} rein.`
                  : t`${plural(knock.count, t`Versuch`, t`Versuche`)}, zuletzt ${ago(knock.lastAt)}.`}{' '}
                {wasHere(knock)}
              </>
            }
          >
            <Button look="quiet" icon={<EyeOff size={14} />} onClick={() => hide.mutate(knock.name, { onError: complain })}>
              {t`Ausblenden`}
            </Button>
            <Button icon={<Check size={14} />} busy={allow.isPending} onClick={() => allow.mutate(knock.name, on(knock.name))}>
              {t`Zulassen`}
            </Button>
          </Line>
        ))}
        {gate.waiting.map(({ id, name, how, by, at }, index) => (
          <Line
            key={id}
            uuid=""
            name={name}
            title={name}
            text={t`Platz ${index + 1} auf der Warteliste seit ${dateTime(at)}. ${originOf({ how, by })}.`}
          >
            <Button look="quiet" icon={<X size={14} />} onClick={() => seat.mutate({ id, yes: false }, { onError: complain })}>
              {t`Streichen`}
            </Button>
            <Button icon={<Check size={14} />} busy={seat.isPending} onClick={() => seat.mutate({ id, yes: true }, on(name))}>
              {t`Vorziehen`}
            </Button>
          </Line>
        ))}
      </ul>
    </Section>
  )
}

function AddDialog({ server, gate, onClose }: { server: ServerDetail; gate: GateState; onClose: () => void }) {
  const [text, setText] = useState('')
  const [until, setUntil] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [everywhere, setEverywhere] = useState(false)
  const others = (useApi<Server[]>('servers').data ?? []).filter(
    (other) => other.id !== server.id && may(other, 'players') && !SOFTWARE_INFO[other.software].proxy,
  )
  const names = [...new Set(text.split(/[\s,;]+/).filter(Boolean))]
  const copy = useSend(async (from: string) => {
    const here = new Set(gate.guests.map(({ name }) => name))
    const { guests } = await get<GateState>(areaOf(from))
    return guests.map(({ name }) => name).filter((name) => !here.has(name))
  }, [])
  const wrong = names.filter((name) => !NAME.test(name))
  const save = useSend(async () => {
    const wish = { names, until, note }
    const result = await send<{ done: string[]; failed: { name: string; why: string }[] }>('POST', `${areaOf(server.id)}/guests`, wish)
    const tries = everywhere ? await Promise.allSettled(others.map(({ id }) => send('POST', `${areaOf(id)}/guests`, wish))) : []
    return { ...result, missed: others.filter((_, index) => tries[index]?.status === 'rejected').map(({ name }) => name) }
  }, [areaOf(server.id), `servers/${server.id}/players`])
  const problems = fieldsOf(save.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: ({ done, failed, missed }) => {
        if (done.length > 0)
          notify(t`Steht auf der Whitelist`, missed.length > 0 ? t`${few(done, 5)}, nur nicht auf ${few(missed, 5)}` : few(done, 5))
        if (failed.length > 0)
          notify(
            t`Nicht eingetragen: ${few(
              failed.map(({ name }) => name),
              5,
            )}`,
            say(failed[0]!.why),
            { tone: 'fail' },
          )
        onClose()
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <Dialog open onClose={onClose} title={t`Auf die Whitelist setzen`}>
      <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-5">
        <Field
          label={t`Spielernamen`}
          hint={t`Einer oder viele, getrennt durch Leerzeichen, Komma oder Zeilen`}
          error={wrong.length > 0 ? t`So heißt kein Spieler: ${few(wrong, 3)}` : (problems.names ?? null)}
        >
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              value={text}
              spellCheck={false}
              aria-invalid={wrong.length > 0 || Boolean(problems.names)}
              onChange={(event) => setText(event.target.value)}
            />
          )}
        </Field>
        {others.length > 0 && (
          <Select
            label={t`Von einem anderen Server übernehmen`}
            value=""
            options={[
              { value: '', label: t`Von einem anderen Server übernehmen` },
              ...others.map(({ id, name }) => ({ value: id, label: name })),
            ]}
            onChange={(from) =>
              from &&
              copy.mutate(from, {
                onSuccess: (found) =>
                  found.length > 0
                    ? setText([...new Set([...names, ...found])].join('\n'))
                    : notify(t`Von dort stehen schon alle auf der Liste`),
                onError: complain,
              })
            }
            className="w-fit max-w-full"
          />
        )}
        <Field label={t`Zugang¦Whitelist`}>{(id) => <Until id={id} label={t`Zugang¦Whitelist`} value={until} onChange={setUntil} />}</Field>
        <Field label={t`Notiz`} error={problems.note ?? null}>
          {(id) => <Input id={id} value={note} maxLength={200} onChange={(event) => setNote(event.target.value)} />}
        </Field>
        {others.length > 0 && (
          <Setting title={t`Auf allen Servern`} hint={t`Sie stehen dann bei jedem Server auf der Whitelist.`}>
            {(id) => <Switch id={id} label={t`Auf allen Servern`} checked={everywhere} onChange={setEverywhere} />}
          </Setting>
        )}
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={save.isPending} disabled={names.length === 0 || wrong.length > 0}>
            {names.length > 1 ? t`${names.length} eintragen` : t`Eintragen`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

const RULED = 'regeln'
const LIMITS = [0, 30, 60, 90, 120, 180, 240, 300, 360, 480]
const limitName = (minutes: number) =>
  minutes === 0
    ? t`Ohne Grenze`
    : minutes % 60 === 0
      ? plural(minutes / 60, t`Stunde¦eine`, t`Stunden¦mehrere`)
      : plural(minutes, t`Minute`, t`Minuten`)
const limitOptions = (now: number) =>
  [...new Set([...LIMITS, now])].sort((a, b) => a - b).map((minutes) => ({ value: String(minutes), label: limitName(minutes) }))

function GuestDialog({ server, guest, rules, onClose }: { server: string; guest: GateGuest; rules: GateRules; onClose: () => void }) {
  const [draft, setDraft] = useState({
    until: guest.until,
    kept: guest.kept,
    away: guest.away,
    note: guest.note,
    daily: guest.daily,
  })
  const area = areaOf(server)
  const save = useSend(() => send('PUT', `${area}/guests/${guest.uuid}`, draft), [area])
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, { onSuccess: onClose, onError: complain })
  }
  return (
    <Dialog open onClose={onClose} title={guest.name}>
      <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-5">
        <p className="text-sm text-soft">
          {originOf(guest)}, {date(guest.at)}. {guest.seconds > 0 ? t`${duration(guest.seconds)} gespielt.` : t`War noch nie da.`}{' '}
          {guest.today > 0 && t`Heute ${duration(guest.today)}.`}{' '}
          {guest.friends > 0 && t`Hat ${plural(guest.friends, t`Person¦eine`, t`Personen¦mehrere`)} eingeladen.`}
        </p>
        <Field label={t`Zugang¦Whitelist`}>
          {(id) => <Until id={id} label={t`Zugang¦Whitelist`} value={draft.until} onChange={(until) => setDraft({ ...draft, until })} />}
        </Field>
        <Field label={t`Abgemeldet`} hint={t`So lange fliegt niemand wegen Inaktivität raus`}>
          {(id) => (
            <Until
              id={id}
              label={t`Abgemeldet`}
              none={t`Nicht abgemeldet`}
              value={draft.away}
              onChange={(away) => setDraft({ ...draft, away })}
            />
          )}
        </Field>
        <Field label={t`Spielzeit am Tag`}>
          {(id) => (
            <Select
              id={id}
              label={t`Spielzeit am Tag`}
              value={draft.daily === null ? RULED : String(draft.daily)}
              options={[{ value: RULED, label: t`Wie in den Regeln: ${limitName(rules.daily)}` }, ...limitOptions(draft.daily ?? 0)]}
              onChange={(value) => setDraft({ ...draft, daily: value === RULED ? null : Number(value) })}
              className="h-9 w-full"
            />
          )}
        </Field>
        <Field label={t`Notiz`}>
          {(id) => (
            <Input id={id} value={draft.note} maxLength={200} onChange={(event) => setDraft({ ...draft, note: event.target.value })} />
          )}
        </Field>
        <Setting title={t`Immer behalten`} hint={t`Fliegt nie von selbst raus, auch nicht nach langer Pause.`}>
          {(id) => <Switch id={id} label={t`Immer behalten`} checked={draft.kept} onChange={(kept) => setDraft({ ...draft, kept })} />}
        </Setting>
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={save.isPending}>
            {t`Speichern`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

const OPEN_HOURS = [1, 2, 4, 8, 24, 72, 168]

function OpenDialog({ server, onClose }: { server: string; onClose: () => void }) {
  const [hours, setHours] = useState('4')
  const [stay, setStay] = useState(true)
  const area = areaOf(server)
  const open = useSend(() => send('POST', `${area}/open`, { hours: Number(hours), stay }), [area, `servers/${server}/players`])
  return (
    <Dialog open onClose={onClose} title={t`Offene Tür`}>
      <form
        noValidate
        className="grid grid-cols-1 gap-5"
        onSubmit={(event) => {
          event.preventDefault()
          open.mutate(undefined, { onSuccess: onClose, onError: complain })
        }}
      >
        <p className="text-sm text-soft">{t`Für eine Weile darf jeder beitreten. Danach schaltet Headland die Whitelist von selbst wieder ein.`}</p>
        <Field label={t`Wie lange`}>
          {(id) => (
            <Select
              id={id}
              label={t`Wie lange`}
              value={hours}
              options={OPEN_HOURS.map((value) => ({
                value: String(value),
                label: value < 24 ? plural(value, t`Stunde¦eine`, t`Stunden¦mehrere`) : plural(value / 24, t`Tag¦einer`, t`Tage`),
              }))}
              onChange={setHours}
              className="h-9 w-full"
            />
          )}
        </Field>
        <Setting title={t`Wer kommt, darf bleiben`} hint={t`Alle, die in der Zeit beitreten, stehen danach auf der Whitelist.`}>
          {(id) => <Switch id={id} label={t`Wer kommt, darf bleiben`} checked={stay} onChange={setStay} />}
        </Setting>
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={open.isPending}>
            {t`Tür öffnen`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

type Shown = '' | 'soon' | 'until' | 'kept' | 'never' | 'online'
const SHOWN: { value: Shown; label: string }[] = [
  { value: '', label: t`Alle` },
  { value: 'online', label: t`Online` },
  { value: 'soon', label: t`Fliegt bald raus` },
  { value: 'until', label: t`Auf Zeit` },
  { value: 'kept', label: t`Bleibt immer` },
  { value: 'never', label: t`Noch nie da` },
]
const SOON = 7 * 24 * HOUR

function Leaves({ guest, rules, now }: { guest: GateGuest; rules: GateRules; now: number }) {
  if (guest.kept)
    return (
      <span className="inline-flex items-center gap-1.5 text-faint">
        <ShieldCheck size={14} aria-hidden="true" />
        {t`Bleibt immer`}
      </span>
    )
  const out = outAt(guest, rules, now)
  if (!out) return <span className="text-faint">{guest.away ? t`Abgemeldet bis ${date(guest.away)}` : '–'}</span>
  const close = out.at - now < 2 * 24 * HOUR
  return (
    <span className={cx(close ? 'text-wait' : 'text-soft')} title={dateTime(out.at)}>
      {out.at <= now ? t`Gleich` : ago(out.at, now)}
      <span className="block text-xs text-faint">{out.why === 'idle' ? t`zu lange nicht da` : t`Zugang läuft ab`}</span>
    </span>
  )
}

export function GuestList({ server, gate }: { server: ServerDetail; gate: GateState }) {
  const [search, setFilters] = useFilters()
  const [adding, setAdding] = useState(false)
  const [opening, setOpening] = useState(false)
  const [open, setOpen] = useState<GateGuest | null>(null)
  const [chosen, setChosen] = useState(new Set<string>())
  const [asked, setAsked] = useState<GateGuest[] | null>(null)
  const area = areaOf(server.id)
  const expel = useSend((uuids: string[]) => send('POST', `${area}/expel`, { uuids }), [area, `servers/${server.id}/players`])
  const change = useSend(({ uuid, ...patch }: { uuid: string; kept: boolean }) => send('PUT', `${area}/guests/${uuid}`, patch), [area])
  const now = Date.now()
  const { rules, guests } = gate
  const picked = guests.filter(({ uuid }) => chosen.has(uuid))
  const shown = (search.status ?? '') as Shown
  const wanted = (search.q ?? '').toLowerCase()
  const fits: Record<Shown, (guest: GateGuest) => boolean> = {
    '': () => true,
    online: ({ online }) => online,
    soon: (guest) => (outAt(guest, rules, now)?.at ?? Infinity) < now + SOON,
    until: ({ until }) => until !== null,
    kept: ({ kept }) => kept,
    never: ({ lastAt }) => lastAt === null,
  }
  const rows = guests
    .filter((guest) => fits[shown](guest) && `${guest.name} ${guest.by} ${guest.note}`.toLowerCase().includes(wanted))
    .sort((a, b) => Number(b.online) - Number(a.online) || (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.name.localeCompare(b.name))
  const columns: Column<GateGuest>[] = [
    {
      key: 'name',
      title: t`Name`,
      sort: (row) => row.name,
      render: (row) => (
        <span className="flex items-center gap-3">
          <Face uuid={row.uuid} name={row.name} />
          <span className="min-w-0">
            <span className="block truncate font-medium">
              {row.name}
              {row.op && <span className="pl-2 text-xs font-normal text-faint">{t`Operator`}</span>}
            </span>
            {row.note && <span className="block truncate text-xs text-faint">{row.note}</span>}
          </span>
        </span>
      ),
    },
    {
      key: 'how',
      title: t`Wie`,
      sort: (row) => originOf(row),
      render: (row) => originOf(row),
      cell: 'text-soft',
      className: '@max-[52rem]:hidden',
    },
    {
      key: 'at',
      title: t`Seit`,
      align: 'right',
      sort: (row) => row.at,
      render: (row) => date(row.at),
      cell: 'text-soft whitespace-nowrap',
      className: '@max-[64rem]:hidden',
    },
    {
      key: 'last',
      title: t`Zuletzt da`,
      align: 'right',
      sort: (row) => row.lastAt,
      render: (row) => (row.online ? t`Jetzt` : row.lastAt ? ago(row.lastAt) : t`Noch nie`),
      cell: 'text-soft whitespace-nowrap',
      className: '@max-[38rem]:hidden',
    },
    {
      key: 'out',
      title: t`Fliegt raus`,
      align: 'right',
      sort: (row) => outAt(row, rules, now)?.at ?? null,
      render: (row) => <Leaves guest={row} rules={rules} now={now} />,
      cell: 'whitespace-nowrap',
    },
    {
      key: 'menu',
      title: '',
      align: 'right',
      cell: 'w-10',
      render: (row) => (
        <Menu
          label={t`Aktionen für ${row.name}`}
          trigger={<Button look="quiet" icon={<MoreHorizontal size={16} />} />}
          items={[
            { label: t`Bearbeiten`, onPick: () => setOpen(row) },
            {
              label: row.kept ? t`Nicht mehr immer behalten` : t`Immer behalten`,
              onPick: () => change.mutate({ uuid: row.uuid, kept: !row.kept }, { onError: complain }),
            },
            null,
            { label: t`Von der Whitelist nehmen`, danger: true, onPick: () => setAsked([row]) },
          ]}
        />
      ),
    },
  ]
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 pb-5">
        <SearchField value={search.q ?? ''} onChange={(q) => setFilters({ q })} placeholder={t`Name`} className="w-full sm:w-60" />
        <Choice label={t`Auswahl`} value={shown} options={SHOWN} onChange={(status) => setFilters({ status })} />
        <div className="ml-auto flex items-center gap-2">
          {picked.length > 0 ? (
            <Button look="danger" onClick={() => setAsked(picked)}>
              {t`${picked.length} streichen`}
            </Button>
          ) : (
            gate.on && <Button onClick={() => setOpening(true)}>{t`Offene Tür`}</Button>
          )}
          <Button look="solid" icon={<UserPlus size={14} />} onClick={() => setAdding(true)}>
            {t`Eintragen`}
          </Button>
        </div>
      </div>
      {rows.length > 0 ? (
        <Table
          label={t`Whitelist`}
          rows={rows}
          columns={columns}
          id={(row) => row.uuid}
          onOpen={setOpen}
          selection={{ ids: chosen, onChange: setChosen }}
        />
      ) : guests.length > 0 ? (
        <Empty
          title={t`Dazu gibt es niemanden`}
          action={<Button onClick={() => setFilters({ q: '', status: '' })}>{t`Filter leeren`}</Button>}
        />
      ) : (
        <Empty title={t`Noch steht niemand auf der Whitelist`}>
          {t`Trag Namen ein, oder leg einen Schlüssel an: Wer den Link öffnet und seinen Namen eintippt, darf sofort mitspielen.`}
        </Empty>
      )}
      {adding && <AddDialog server={server} gate={gate} onClose={() => setAdding(false)} />}
      {opening && <OpenDialog server={server.id} onClose={() => setOpening(false)} />}
      {open && <GuestDialog key={open.uuid} server={server.id} guest={open} rules={rules} onClose={() => setOpen(null)} />}
      <Confirm
        asked={asked !== null}
        onClose={() => setAsked(null)}
        title={
          asked?.length === 1 ? t`${asked[0]!.name} von der Whitelist nehmen?` : t`${asked?.length ?? 0} Leute von der Whitelist nehmen?`
        }
        text={t`Wer gerade spielt, fliegt dabei raus. Inventar und Spielzeit bleiben erhalten.`}
        action={t`Streichen`}
        onConfirm={() =>
          expel.mutateAsync((asked ?? []).map(({ uuid }) => uuid)).then(() => {
            notify(
              t`Nicht mehr auf der Whitelist`,
              few(
                (asked ?? []).map(({ name }) => name),
                5,
              ),
            )
            setChosen(new Set())
          }, complain)
        }
      />
    </>
  )
}

const WARN = [0, 6, 24, 72]

export function RulesForm({ server, gate }: { server: ServerDetail; gate: GateState }) {
  const [draft, setDraft] = useState<GateRules | null>(null)
  const area = areaOf(server.id)
  const save = useSend((rules: GateRules) => send('PUT', `${area}/rules`, rules), [area])
  const problems = fieldsOf(save.error)
  const rules = draft ?? gate.rules
  const { idle, friends } = rules
  const set = (patch: Partial<GateRules>) => setDraft({ ...rules, ...patch })
  const setIdle = (patch: Partial<GateRules['idle']>) => set({ idle: { ...idle, ...patch } })
  const setFriends = (patch: Partial<GateRules['friends']>) => set({ friends: { ...friends, ...patch } })
  const now = Date.now()
  const hit = idle.on && idle.hours > 0 ? gate.guests.filter((guest) => (idleOut(guest, idle, now) ?? Infinity) <= now) : []
  return (
    <>
      <Section
        first
        title={t`Wer zu lange nicht da ist`}
        actions={<Switch label={t`Nach langer Pause von der Whitelist nehmen`} checked={idle.on} onChange={(on) => setIdle({ on })} />}
      >
        <p className="max-w-prose pb-3 text-sm text-soft">
          {t`Headland nimmt Leute von der Whitelist, die eine Weile nicht gespielt haben. Zeiten, in denen der Server aus war, zählen nicht mit. Operatoren sind ausgenommen.`}
        </p>
        {idle.on && (
          <div className="border-t border-line">
            <Setting title={t`Raus nach`} hint={t`Gezählt ab dem letzten Besuch`} error={problems['idle.hours']}>
              {(id) => (
                <Span
                  id={id}
                  label={t`Raus nach`}
                  hours={idle.hours}
                  invalid={Boolean(problems['idle.hours'])}
                  onChange={(hours) => setIdle({ hours })}
                />
              )}
            </Setting>
            <Setting
              title={t`Wer noch nie da war`}
              hint={t`Gezählt ab dem Eintragen, bei 0 gilt dieselbe Zeit wie oben`}
              error={problems['idle.fresh']}
            >
              {(id) => <Span id={id} label={t`Wer noch nie da war`} hours={idle.fresh} onChange={(fresh) => setIdle({ fresh })} />}
            </Setting>
            <Setting
              title={t`Stammspieler behalten`}
              hint={t`Ab so vielen Stunden Spielzeit fliegt niemand mehr raus, 0 heißt keine Ausnahme`}
              error={problems['idle.spare']}
            >
              {(id) => (
                <Input
                  id={id}
                  inputMode="numeric"
                  value={idle.spare || ''}
                  placeholder="0"
                  onChange={(event) => setIdle({ spare: Number(event.target.value.replace(/\D/g, '').slice(0, 5)) })}
                  className="num w-24 text-right"
                />
              )}
            </Setting>
            <Setting
              title={t`Vorher Bescheid geben`}
              hint={t`In der Glocke und überall, wo du Benachrichtigungen zur Whitelist eingeschaltet hast`}
            >
              {(id) => (
                <Select
                  id={id}
                  label={t`Vorher Bescheid geben`}
                  value={String(idle.warn)}
                  options={[...new Set([...WARN, idle.warn])]
                    .sort((a, b) => a - b)
                    .map((hours) => ({
                      value: String(hours),
                      label:
                        hours === 0
                          ? t`Nicht`
                          : hours < 24
                            ? t`${plural(hours, t`Stunde¦eine`, t`Stunden¦mehrere`)} vorher`
                            : t`${plural(hours / 24, t`Tag¦einer`, t`Tage`)} vorher`,
                    }))}
                  onChange={(warn) => setIdle({ warn: Number(warn) })}
                  className="h-9"
                />
              )}
            </Setting>
            <Setting
              title={t`Rückkehr ohne Fragen`}
              hint={t`Wer deshalb rausflog und wieder beitreten will, steht beim zweiten Versuch von selbst wieder drauf.`}
            >
              {(id) => <Switch id={id} label={t`Rückkehr ohne Fragen`} checked={idle.back} onChange={(back) => setIdle({ back })} />}
            </Setting>
          </div>
        )}
        {idle.on && (
          <p className={cx('pt-3 text-sm', hit.length > 0 ? 'text-wait' : 'text-faint')}>
            {hit.length > 0
              ? t`So eingestellt fliegen gleich ${plural(hit.length, t`Person¦eine`, t`Personen¦mehrere`)} raus: ${few(
                  hit.map(({ name }) => name),
                  6,
                )}`
              : t`So eingestellt fliegt gerade niemand raus.`}
          </p>
        )}
      </Section>
      <Section title={t`Plätze¦Whitelist`}>
        <div className="border-t border-line">
          <Setting
            title={t`Höchstens`}
            hint={t`So viele Leute passen auf die Whitelist, 0 heißt ohne Grenze. Von Hand geht es darüber hinaus.`}
            error={problems.places}
          >
            {(id) => (
              <Input
                id={id}
                inputMode="numeric"
                value={rules.places || ''}
                placeholder="0"
                onChange={(event) => set({ places: Number(event.target.value.replace(/\D/g, '').slice(0, 5)) })}
                className="num w-24 text-right"
              />
            )}
          </Setting>
          <Setting
            title={t`Warteliste`}
            hint={t`Wer einen Schlüssel einlöst und keinen Platz bekommt, rückt nach, sobald einer frei wird.`}
          >
            {(id) => <Switch id={id} label={t`Warteliste`} checked={rules.queue} onChange={(queue) => set({ queue })} />}
          </Setting>
        </div>
      </Section>
      <Section title={t`Spielzeit`}>
        <div className="border-t border-line">
          <Setting
            title={t`Höchstens am Tag`}
            hint={t`Danach fliegt die Person für heute raus. Zehn Minuten und eine Minute vorher bekommt sie im Spiel Bescheid. Für einzelne Leute stellst du es in der Liste ein, Operatoren sind ausgenommen.`}
            error={problems.daily}
          >
            {(id) => (
              <Select
                id={id}
                label={t`Höchstens am Tag`}
                value={String(rules.daily)}
                options={limitOptions(rules.daily)}
                onChange={(daily) => set({ daily: Number(daily) })}
                className="h-9"
              />
            )}
          </Setting>
        </div>
      </Section>
      <Section
        title={t`Freunde einladen`}
        actions={<Switch label={t`Spieler dürfen Freunde einladen`} checked={friends.on} onChange={(on) => setFriends({ on })} />}
      >
        <p className="max-w-prose pb-3 text-sm text-soft">{t`Spieler setzen Freunde im Chat selbst auf die Whitelist, zum Beispiel mit !invite Emi. In der Liste steht, wer wen eingeladen hat.`}</p>
        {friends.on && (
          <div className="border-t border-line">
            <Setting title={t`Einladungen je Person`} error={problems['friends.each']}>
              {(id) => (
                <Input
                  id={id}
                  inputMode="numeric"
                  value={friends.each || ''}
                  onChange={(event) => setFriends({ each: Number(event.target.value.replace(/\D/g, '').slice(0, 3)) })}
                  className="num w-24 text-right"
                />
              )}
            </Setting>
            <Setting
              title={t`Erst ab`}
              hint={t`Stunden Spielzeit, damit nicht jeder Neue gleich alle mitbringt`}
              error={problems['friends.after']}
            >
              {(id) => (
                <Input
                  id={id}
                  inputMode="numeric"
                  value={friends.after || ''}
                  placeholder="0"
                  onChange={(event) => setFriends({ after: Number(event.target.value.replace(/\D/g, '').slice(0, 5)) })}
                  className="num w-24 text-right"
                />
              )}
            </Setting>
            <Setting title={t`Zugang für Eingeladene`} hint={t`0 heißt ohne Ende`} error={problems['friends.stay']}>
              {(id) => <Span id={id} label={t`Zugang für Eingeladene`} hours={friends.stay} onChange={(stay) => setFriends({ stay })} />}
            </Setting>
          </div>
        )}
      </Section>
      <Section title={t`Regeln zum Zustimmen`}>
        <Field
          label={t`Text`}
          hint={t`Wer einen Schlüssel einlöst, liest ihn und stimmt zu. Leer lassen, wenn es keine Regeln gibt.`}
          error={problems.text ?? null}
        >
          {(id) => (
            <Textarea id={id} rows={5} maxLength={4000} value={rules.text} onChange={(event) => set({ text: event.target.value })} />
          )}
        </Field>
      </Section>
      <SaveBar
        open={draft !== null}
        busy={save.isPending}
        onReset={() => setDraft(null)}
        onSave={() =>
          save.mutate(rules, {
            onSuccess: () => {
              setDraft((now) => (now === draft ? null : now))
              notify(t`Regeln gespeichert`)
            },
            onError: complainOutsideFields,
          })
        }
      />
    </>
  )
}

function storyOf({ what, name, how, by }: GateEntry): string {
  if (what === 'idle') return t`${name} war zu lange nicht da`
  if (what === 'over') return t`Der Zugang von ${name} ist abgelaufen`
  if (what === 'out') return by ? t`${by} hat ${name} gestrichen` : t`${name} wurde im Spiel gestrichen`
  if (what === 'wait') return t`${name} kam auf die Warteliste`
  if (what === 'open') return by ? t`${by} hat die Tür geöffnet` : t`Die Tür ist offen`
  if (what === 'shut') return t`Die Whitelist gilt wieder`
  if (how === 'key') return t`${name} hat den Schlüssel ${by} eingelöst`
  if (how === 'friend') return t`${by} hat ${name} eingeladen`
  if (how === 'back') return t`${name} ist zurückgekommen`
  if (how === 'queue') return t`${name} rückte von der Warteliste nach`
  if (how === 'door') return t`${name} kam bei offener Tür`
  if (how === 'game') return t`${name} wurde im Spiel eingetragen`
  return t`${by} hat ${name} eingetragen`
}
const SIGN: Record<GateEntry['what'], string> = {
  in: 'text-good',
  open: 'text-good',
  out: 'text-faint',
  idle: 'text-wait',
  over: 'text-wait',
  wait: 'text-soft',
  shut: 'text-soft',
}

export function GateLog({ gate }: { gate: GateState }) {
  if (gate.log.length === 0)
    return <Empty title={t`Noch ist nichts passiert`}>{t`Hier steht, wer wann und wie auf die Whitelist kam und wer rausflog.`}</Empty>
  return (
    <ol className="border-t border-line">
      {gate.log.map((entry) => (
        <li key={entry.id} className="flex items-baseline gap-4 border-b border-line py-2.5 text-sm">
          <span className={cx('w-3 shrink-0 text-center font-medium', SIGN[entry.what])} aria-hidden="true">
            {entry.what === 'in' || entry.what === 'open' ? '+' : entry.what === 'wait' || entry.what === 'shut' ? '·' : '−'}
          </span>
          <span className="min-w-0 flex-1 break-words">{storyOf(entry)}</span>
          <span className="num shrink-0 text-xs text-faint">{dateTime(entry.at)}</span>
        </li>
      ))}
    </ol>
  )
}

export function DoorNotice({ server, gate }: { server: ServerDetail; gate: GateState }) {
  const turn = useSend(
    (on: boolean) => send('PUT', `servers/${server.id}/whitelist`, { on }),
    [areaOf(server.id), `servers/${server.id}/players`],
  )
  if (gate.on) return null
  const button = (
    <Button busy={turn.isPending} onClick={() => turn.mutate(true, { onError: complain })}>
      {gate.door ? t`Jetzt schließen` : t`Einschalten`}
    </Button>
  )
  return gate.door ? (
    <Notice tone="ok" title={t`Offene Tür bis ${dateTime(gate.door.until)}`} action={button}>
      {gate.door.stay
        ? t`Jeder darf beitreten, und wer kommt, steht danach auf der Whitelist.`
        : t`Jeder darf beitreten. Danach gilt die Liste wieder.`}
    </Notice>
  ) : (
    <Notice tone="wait" title={t`Die Whitelist ist aus`} action={button}>
      {t`Gerade darf jeder beitreten, der die Adresse kennt.`}
    </Notice>
  )
}
