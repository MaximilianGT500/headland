import { CalendarPlus, Pencil, Trash2 } from 'lucide-react'
import { useMemo, useState, type SubmitEvent, type ReactNode } from 'react'
import { type Contest, type Contests, type Game, GAME_IDS, type GameKind, GAMES, type Needs, placeOf, PLACES } from '@shared/contests.ts'
import { type Meeting, type MeetingDate, nextOf } from '@shared/meeting.ts'
import { may } from '@shared/rights.ts'
import type { ServerDetail, Words } from '@shared/types.ts'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { ago, count, dateTime, plural } from '../lib/format.ts'
import { rich, say, t } from '../lib/i18n.ts'
import { type Names, useNames } from '../lib/names.ts'
import { settingsOf } from '../lib/settings.ts'
import { Button, Field, Input, Segments, Select } from '../ui/controls.tsx'
import { Combo } from '../ui/combo.tsx'
import { Empty, Loaded, Section } from '../ui/layout.tsx'
import { Progress } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, notify } from '../ui/overlay.tsx'
import { sortedNames, withOwn } from './gifts.tsx'
import { goalOf, Ranks, scoreFor } from './ranks.tsx'
import { Thing } from './things.tsx'
import { HabitSettings, Left, Moment, nextEvening, useNow } from './when.tsx'

const MINUTE = 60_000
const LONGEST_NAME = 30
const FIRST: Record<Needs, string> = { block: 'diamond_ore', item: 'bread', entity: 'zombie' }
const WHAT: Record<Needs, string> = { block: t`Welcher Block`, item: t`Welcher Gegenstand`, entity: t`Welche Kreatur` }
const LENGTHS = [5, 10, 15, 20, 30, 45, 60, 90, 120]
const lengthOf = (minutes: number) => plural(minutes, t`Minute`, t`Minuten`)
const DISCIPLINES = GAME_IDS.map((kind) => ({ value: kind, label: say(GAMES[kind].name), hint: say(GAMES[kind].title) }))
const PLACE_NAMES = [t`Erster Platz`, t`Zweiter Platz`, t`Dritter Platz`]

const EGGLESS = ['ender_dragon', 'wither', 'iron_golem', 'snow_golem']
function thingsOf({ block, entity, item, placed }: Words, needs: Needs) {
  if (needs === 'item') return sortedNames(item)
  if (needs === 'block') return sortedNames({ ...block, ...Object.fromEntries(placed.map((id) => [id, item[id]!])) })
  const mobs = Object.entries(entity).filter(([id]) => item[`${id}_spawn_egg`] || EGGLESS.includes(id))
  return sortedNames(mobs.length > EGGLESS.length ? Object.fromEntries(mobs) : entity)
}

const thingOf = ({ kind, what }: Game, nameOf: Names['nameOf']) => {
  const { needs } = GAMES[kind]
  return needs ? nameOf(needs, what) : ''
}
const aimOf = (game: Game, nameOf: Names['nameOf']) => goalOf(game.kind, thingOf(game, nameOf))

const prizesOf = (server: ServerDetail, { prizes, everyone }: Game) => {
  const { kits } = settingsOf(server)
  const names = [...new Set([...prizes, everyone])].flatMap((id) => kits.find((kit) => kit.id === id)?.name ?? [])
  return names.length > 0 ? t`Preise: ${names.join(', ')}` : null
}

function Running({ server, contest, nameOf }: { server: ServerDetail; contest: Contest; nameOf: Names['nameOf'] }) {
  const [asking, setAsking] = useState(false)
  const stop = useSend((on: boolean) => send('POST', `servers/${server.id}/contests/stop`, { on }), [`servers/${server.id}/contests`])
  const now = useNow(5000)
  const manage = may(server, 'players')
  const { endsAt, game, minutes, title } = contest
  return (
    <Section
      first
      title={title}
      note={rich(t`Noch <0/>`, [<Left until={endsAt} />])}
      actions={
        manage && (
          <>
            <Button look="quiet" disabled={stop.isPending} onClick={() => setAsking(true)}>
              {t`Abbrechen`}
            </Button>
            <Button busy={stop.isPending} onClick={() => stop.mutate(true, { onError: complain })}>
              {t`Jetzt werten`}
            </Button>
          </>
        )
      }
    >
      <p className="pb-3 text-sm text-soft">{[aimOf(game, nameOf), prizesOf(server, game)].filter(Boolean).join(', ')}</p>
      <Progress label={t`Vergangene Zeit`} share={1 - (endsAt - now) / (minutes * MINUTE)} className="mb-5" />
      <Ranks kind={game.kind} ranks={contest.ranks} most={20} />
      {server.state !== 'running' && (
        <p className="pt-4 text-sm text-faint">{t`Der Server ist aus. Der Stand bleibt, die Zeit läuft weiter.`}</p>
      )}
      <Confirm
        asked={asking}
        onClose={() => setAsking(false)}
        title={t`„${title}“ abbrechen?`}
        text={t`Der Stand verfällt, und niemand bekommt einen Preis.`}
        action={t`Wettbewerb abbrechen`}
        onConfirm={() => stop.mutateAsync(false).catch(complain)}
      />
    </Section>
  )
}

function Prizes({ server, game, onChange }: { server: ServerDetail; game: Game; onChange: (patch: Partial<Game>) => void }) {
  const { kits } = settingsOf(server)
  const options = [{ value: '', label: t`Kein Preis` }, ...kits.map(({ id, name }) => ({ value: id, label: name }))]
  const chosen = [...Array.from({ length: PLACES }, (_, index) => game.prizes[index] ?? ''), game.everyone]
  if (kits.length === 0 && chosen.every((id) => id === ''))
    return <p className="text-sm text-soft">{t`Preise sind Kits. Leg nebenan unter Kits eins an, dann kannst du es hier verschenken.`}</p>
  const pick = (index: number, id: string) =>
    index === PLACES ? onChange({ everyone: id }) : onChange({ prizes: chosen.slice(0, PLACES).with(index, id) })
  return (
    <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
      {[...PLACE_NAMES, t`Alle mit Punkten`].map((label, index) => (
        <Field key={label} label={label}>
          {(id) => (
            <Select
              id={id}
              label={label}
              value={chosen[index]!}
              options={
                options.some(({ value }) => value === chosen[index])
                  ? options
                  : [...options, { value: chosen[index]!, label: t`Gelöschtes Kit` }]
              }
              onChange={(kit) => pick(index, kit)}
              className="h-9 w-full"
            />
          )}
        </Field>
      ))}
    </div>
  )
}

function ContestDialog({ server, date, onClose }: { server: ServerDetail; date: MeetingDate | null; onClose: () => void }) {
  const running = server.state === 'running'
  const [game, setGame] = useState<Game>(date?.game ?? { kind: 'fish', what: '', prizes: [], everyone: '' })
  const [title, setTitle] = useState<string | null>(date?.title ?? null)
  const [minutes, setMinutes] = useState(date?.minutes ?? 30)
  const [later, setLater] = useState(date !== null || !running)
  const [when, setWhen] = useState(() => ({
    at: date?.at ?? nextEvening(),
    weekly: date?.weekly ?? false,
    remind: date?.remind ?? true,
    wake: date?.wake ?? true,
  }))
  const { words, nameOf } = useNames(server.id)
  const { needs, name } = GAMES[game.kind]
  const things = useMemo(() => (needs && words ? thingsOf(words, needs) : []), [words, needs])
  const save = useSend(() => {
    const base = { title: title ?? say(name), minutes, game }
    if (!later) return send('POST', `servers/${server.id}/contests`, base)
    const body = { ...base, ...when, text: date?.text ?? '' }
    const dates = `servers/${server.id}/meeting/dates`
    return date ? send('PUT', `${dates}/${date.id}`, body) : send('POST', dates, body)
  }, [`servers/${server.id}/contests`, `servers/${server.id}/meeting`])
  const problems = fieldsOf(save.error)
  const change = (patch: Partial<Game>) => setGame({ ...game, ...patch })
  const choose = (kind: GameKind) => {
    const { needs: next } = GAMES[kind]
    change({ kind, what: !next ? '' : next === needs ? game.what : FIRST[next] })
  }
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        notify(later ? t`Wettbewerb eingetragen` : t`Der Wettbewerb läuft`, title ?? say(name))
        onClose()
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <Dialog open onClose={onClose} title={date ? t`Wettbewerb ändern` : t`Neuer Wettbewerb`}>
      <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-5">
        <Field label={t`Disziplin`} hint={say(GAMES[game.kind].title)}>
          {(id) => <Select id={id} label={t`Disziplin`} value={game.kind} options={DISCIPLINES} onChange={choose} className="h-9 w-full" />}
        </Field>
        {needs && (
          <Field label={WHAT[needs]} error={problems['game.what'] ?? null}>
            {(id) => (
              <Combo
                id={id}
                value={game.what}
                options={withOwn(things, game.what, (entry) => nameOf(needs, entry))}
                onChange={(what) => change({ what })}
                picture={needs === 'entity' ? undefined : (id) => <Thing server={server.id} item={{ id }} size={20} />}
                invalid={Boolean(problems['game.what'])}
              />
            )}
          </Field>
        )}
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t`Name`} error={problems.title ?? null}>
            {(id) => (
              <Input id={id} value={title ?? say(name)} maxLength={LONGEST_NAME} onChange={(event) => setTitle(event.target.value)} />
            )}
          </Field>
          <Field label={t`Wie lange`} error={problems.minutes ?? null}>
            {(id) => (
              <Select
                id={id}
                label={t`Wie lange`}
                value={String(minutes)}
                options={[...new Set([...LENGTHS, minutes])]
                  .sort((a, b) => a - b)
                  .map((value) => ({ value: String(value), label: lengthOf(value) }))}
                onChange={(value) => setMinutes(Number(value))}
                className="h-9 w-full"
              />
            )}
          </Field>
        </div>
        <fieldset className="grid gap-4">
          <legend className="pb-3 text-sm font-medium">{t`Preise`}</legend>
          <Prizes server={server} game={game} onChange={change} />
        </fieldset>
        <Field label={t`Wann`} error={problems.at ?? null}>
          {(id) => (
            <div className="flex flex-wrap items-center gap-3">
              {!date && running && (
                <Segments
                  label={t`Wann`}
                  value={later ? 'later' : 'now'}
                  options={[
                    { value: 'now', label: t`Gleich anfangen` },
                    { value: 'later', label: t`Später` },
                  ]}
                  onChange={(next) => setLater(next === 'later')}
                />
              )}
              {later && (
                <div className="min-w-52 flex-1">
                  <Moment id={id} value={when.at} onChange={(at) => setWhen({ ...when, at })} />
                </div>
              )}
            </div>
          )}
        </Field>
        {later && <HabitSettings wish={when} onChange={(patch) => setWhen({ ...when, ...patch })} />}
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={save.isPending}>
            {date ? t`Speichern` : later ? t`Eintragen` : t`Starten`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function Line({ when, under, title, text, children }: { when: string; under: string; title: string; text: string; children: ReactNode }) {
  return (
    <li className="grid gap-x-6 gap-y-1 border-b border-line py-4 text-sm sm:grid-cols-[11rem_minmax(0,1fr)_auto]">
      <span className="num">
        <span className="block font-medium">{when}</span>
        <span className="text-xs text-faint">{under}</span>
      </span>
      <span className="min-w-0">
        <span className="block font-medium break-words">{title}</span>
        <span className="block break-words text-soft">{text}</span>
      </span>
      {children}
    </li>
  )
}

export function ContestView({ server }: { server: ServerDetail }) {
  const area = `servers/${server.id}/contests`
  const state = useApi<Contests>(area)
  const meeting = useApi<Meeting>(`servers/${server.id}/meeting`)
  const { nameOf } = useNames(server.id)
  const [open, setOpen] = useState<MeetingDate | 'new' | null>(null)
  const [dropping, setDropping] = useState<MeetingDate | null>(null)
  const forget = useSend((id: string) => send('DELETE', `${area}/${id}`), [area])
  const cancel = useSend((id: string) => send('DELETE', `servers/${server.id}/meeting/dates/${id}`), [`servers/${server.id}/meeting`])
  const manage = may(server, 'players')
  const now = Date.now()
  const planned = (meeting.data?.dates ?? [])
    .map((date) => ({ ...date, next: nextOf(date, now) }))
    .filter(({ game, next }) => game !== null && next > now)
    .sort((a, b) => a.next - b.next)
  return (
    <Loaded query={state}>
      {({ running, past }) => (
        <>
          {running && <Running server={server} contest={running} nameOf={nameOf} />}
          <Section
            first={!running}
            title={running ? t`Geplant` : t`Wettbewerbe`}
            actions={
              manage && (
                <Button look={running ? 'line' : 'solid'} icon={<CalendarPlus size={14} />} onClick={() => setOpen('new')}>
                  {t`Neuer Wettbewerb`}
                </Button>
              )
            }
          >
            {planned.length === 0 ? (
              running ? (
                <p className="border-t border-line py-4 text-sm text-soft">{t`Danach steht nichts an.`}</p>
              ) : (
                <Empty title={t`Gerade steht kein Wettbewerb an`}>
                  {t`Wer fängt in 30 Minuten die meisten Fische? Headland zählt mit, zeigt den Stand rechts im Spiel und verteilt am Ende die Preise.`}
                </Empty>
              )
            ) : (
              <ul className="border-t border-line">
                {planned.map((date) => (
                  <Line
                    key={date.id}
                    when={dateTime(date.next)}
                    under={date.weekly ? t`Jede Woche` : ago(date.next)}
                    title={date.title}
                    text={[aimOf(date.game!, nameOf), lengthOf(date.minutes), prizesOf(server, date.game!)].filter(Boolean).join(', ')}
                  >
                    {manage && (
                      <span className="flex items-start gap-1">
                        <Button look="quiet" aria-label={t`Wettbewerb ändern`} icon={<Pencil size={14} />} onClick={() => setOpen(date)} />
                        <Button
                          look="quiet"
                          aria-label={t`Wettbewerb löschen`}
                          icon={<Trash2 size={14} />}
                          onClick={() => setDropping(date)}
                        />
                      </span>
                    )}
                  </Line>
                ))}
              </ul>
            )}
          </Section>
          {past.length > 0 && (
            <Section title={t`Vorbei`}>
              <ul className="border-t border-line">
                {past.map((contest) => {
                  const list = contest.ranks.slice(0, 3)
                  const board = list.map(
                    ({ name, value }, index) => `${placeOf(contest.ranks, index)}. ${name}, ${scoreFor(contest.game.kind, value)}`,
                  )
                  const more = contest.ranks.length - list.length
                  return (
                    <Line
                      key={contest.id}
                      when={dateTime(contest.startedAt)}
                      under={aimOf(contest.game, nameOf)}
                      title={contest.title}
                      text={
                        board.length === 0
                          ? t`Niemand hat etwas geschafft`
                          : [...board, ...(more > 0 ? [t`${count(more)} weitere`] : [])].join(' · ')
                      }
                    >
                      {manage && (
                        <Button
                          look="quiet"
                          aria-label={t`Ergebnis löschen`}
                          icon={<Trash2 size={14} />}
                          onClick={() => forget.mutate(contest.id, { onError: complain })}
                        />
                      )}
                    </Line>
                  )
                })}
              </ul>
            </Section>
          )}
          {open && <ContestDialog server={server} date={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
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
            onConfirm={() => cancel.mutateAsync(dropping!.id).catch(complain)}
          />
        </>
      )}
    </Loaded>
  )
}
