import { Plus, Send, Trash2 } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { may } from '@shared/rights.ts'
import type { Announcement, ChatReply, Poll } from '@shared/stage.ts'
import type { EventKind, GameEvent, PollsState, ServerDetail } from '@shared/types.ts'
import { AnnounceFields, FRESH_CALL } from '../app/announce.tsx'
import { ServerPage } from '../app/server.tsx'
import { fieldsOf, send, useApi, usePages, useSend } from '../lib/api.ts'
import { ago, date, percent, plural, time } from '../lib/format.ts'
import { rich, say, t } from '../lib/i18n.ts'
import { useLive } from '../lib/live.ts'
import { useFilters } from '../lib/search.ts'
import { settingsOf, useSettings } from '../lib/settings.ts'
import { Button, Field, Input, Segments, Select, Switch } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Loaded, SaveBar, Section, Setting, Tabs } from '../ui/layout.tsx'
import { Face, Meter } from '../ui/marks.tsx'
import { complain, complainOutsideFields, notify } from '../ui/overlay.tsx'

const HEARD = new Set<EventKind>(['chat', 'join', 'leave', 'death', 'advancement'])
const FROM_PANEL = '[Panel] '

const wordsOf = (event: GameEvent) => {
  if (event.kind === 'join') return t`ist beigetreten`
  if (event.kind === 'leave') return t`ist gegangen`
  return event.kind === 'advancement' ? t`hat „${say(event.text)}“ geschafft` : say(event.text)
}
const dayOf = (at: number) => new Date(at).toDateString()

function Line({ event, uuid }: { event: GameEvent; uuid: string | undefined }) {
  const panel = event.player?.startsWith(FROM_PANEL)
  const name = panel ? event.player!.slice(FROM_PANEL.length) : (event.player ?? '')
  const talk = event.kind === 'chat'
  return (
    <li className={cx('flex items-start gap-3 py-1.5 text-sm', !talk && 'text-faint')}>
      <span className="num w-11 shrink-0 pt-px text-xs text-faint">{time(event.at)}</span>
      {talk && !panel ? <Face uuid={uuid ?? ''} name={name} size={20} /> : <span className="w-5 shrink-0" />}
      <span className="min-w-0 break-words">
        <span className={cx('font-medium', talk ? 'text-ink' : 'text-soft')}>{name}</span>
        {panel && <span className="text-xs text-faint"> {t`aus dem Panel`}</span>}{' '}
        {talk ? <span className="text-soft">{say(event.text)}</span> : wordsOf(event)}
      </span>
    </li>
  )
}

function Talk({ server }: { server: ServerDetail }) {
  const past = usePages<GameEvent>(`servers/${server.id}/events`, {})
  const players = useApi<{ players: { name: string; uuid: string }[] }>(`servers/${server.id}/players`)
  const [fresh, setFresh] = useState<GameEvent[]>([])
  const [text, setText] = useState('')
  const [stuck, setStuck] = useState(true)
  const box = useRef<HTMLDivElement>(null)
  const speak = useSend(() => send('POST', `servers/${server.id}/chat`, { text }), [])
  useLive<GameEvent>(`events:${server.id}`, (items) => setFresh((before) => [...before, ...items].slice(-300)))
  const older = (past.data ?? []).toReversed()
  const known = new Set(older.map(({ id }) => id))
  const lines = [...older, ...fresh.filter(({ id }) => !known.has(id))].filter(({ kind }) => HEARD.has(kind))
  const uuids = new Map(players.data?.players.map(({ name, uuid }) => [name, uuid]))
  const last = lines.at(-1)?.id
  useLayoutEffect(() => {
    if (stuck && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [last, stuck])
  const running = server.state === 'running'
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!text.trim()) return
    speak.mutate(undefined, { onSuccess: () => setText(''), onError: complain })
  }
  return (
    <Loaded query={past}>
      {() => (
        <div className="flex h-[calc(100dvh-17rem-var(--room,0rem))] min-h-96 flex-col">
          <div
            ref={box}
            role="log"
            aria-label={t`Chat`}
            tabIndex={0}
            onScroll={({ currentTarget }) =>
              setStuck(currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 40)
            }
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-b border-line focus-visible:-outline-offset-2"
          >
            {past.more && (
              <Button look="quiet" className="mb-2" busy={past.loading} onClick={past.more}>
                {t`Ältere laden`}
              </Button>
            )}
            {lines.length === 0 ? (
              <Empty title={t`Noch hat niemand geschrieben`}>{t`Hier steht der Chat der letzten 30 Tage, dazu Beitritte und Tode.`}</Empty>
            ) : (
              <ul>
                {lines.map((event, index) => (
                  <Fragment key={event.id}>
                    {dayOf(event.at) !== dayOf(lines[index - 1]?.at ?? 0) && (
                      <li className="pt-5 pb-1.5 text-xs font-medium text-faint first:pt-0">{date(event.at)}</li>
                    )}
                    <Line event={event} uuid={uuids.get(event.player ?? '')} />
                  </Fragment>
                ))}
              </ul>
            )}
          </div>
          {may(server, 'players') && (
            <form onSubmit={submit} className="flex gap-2 pt-4">
              <Input
                aria-label={t`Nachricht`}
                value={text}
                maxLength={256}
                disabled={!running}
                placeholder={
                  running
                    ? server.online.length > 0
                      ? t`An ${plural(server.online.length, t`Person¦eine`, t`Personen¦mehrere`)} im Spiel schreiben`
                      : t`Gerade liest niemand mit`
                    : t`Der Server ist aus`
                }
                onChange={(event) => setText(event.target.value)}
              />
              <Button
                type="submit"
                look="solid"
                className="h-9"
                busy={speak.isPending}
                disabled={!running || !text.trim()}
                icon={<Send size={14} />}
              >
                {t`Senden`}
              </Button>
            </form>
          )}
        </div>
      )}
    </Loaded>
  )
}

const EVERYONE = ''

function Announce({ server }: { server: ServerDetail }) {
  const [wish, setWish] = useState<Announcement>(FRESH_CALL)
  const [player, setPlayer] = useState(EVERYONE)
  const call = useSend(() => send('POST', `servers/${server.id}/announce`, { announce: wish, player: player || null }), [])
  const running = server.state === 'running'
  const submit = (event: FormEvent) => {
    event.preventDefault()
    call.mutate(undefined, { onSuccess: () => notify(t`Ansage gemacht`), onError: complainOutsideFields })
  }
  return (
    <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-6">
      <AnnounceFields wish={wish} onChange={setWish} problems={fieldsOf(call.error)} />
      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5">
        <p className="mr-auto max-w-prose text-sm text-faint">
          {running ? t`Dieselbe Ansage gibt es als Schritt in jeder Aufgabe, zum Beispiel zur Begrüßung.` : t`Der Server ist aus.`}
        </p>
        <Select
          label={t`An wen`}
          value={player}
          options={[{ value: EVERYONE, label: t`An alle` }, ...server.online.map((name) => ({ value: name, label: name }))]}
          onChange={setPlayer}
          className="h-9 min-w-32"
        />
        <Button type="submit" look="solid" className="h-9" busy={call.isPending} disabled={!running}>
          {t`Ansage machen`}
        </Button>
      </div>
    </form>
  )
}

const LENGTHS = [1, 2, 5, 10, 30, 60, 720].map((value) => ({
  value: String(value),
  label: value < 60 ? plural(value, t`Minute`, t`Minuten`) : plural(value / 60, t`Stunde¦eine`, t`Stunden¦mehrere`),
}))

function Result({ poll }: { poll: Poll }) {
  const all = poll.votes.reduce((sum, votes) => sum + votes, 0)
  const best = Math.max(...poll.votes)
  return (
    <ul className="grid gap-3">
      {poll.options.map((option, index) => {
        const votes = poll.votes[index]!
        return (
          <li key={index} className="grid gap-1.5 text-sm">
            <span className="flex items-baseline justify-between gap-4">
              <span className={cx('min-w-0 break-words', poll.over && votes === best && best > 0 && 'font-medium')}>
                {!poll.over && <span className="num mr-2 text-faint">{index + 1}</span>}
                {option}
              </span>
              <span className="num shrink-0 text-soft">
                {plural(votes, t`Stimme`, t`Stimmen`)}
                {all > 0 && `, ${percent(votes / all)}`}
              </span>
            </span>
            <Meter label={option} share={all > 0 ? votes / all : 0} />
          </li>
        )
      })}
    </ul>
  )
}

function Left({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.round((until - now) / 1000))
  return <span className="num">{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</span>
}

function Polls({ server }: { server: ServerDetail }) {
  const area = `servers/${server.id}/polls`
  const state = useApi<PollsState>(area)
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [minutes, setMinutes] = useState('5')
  const start = useSend(() => send<Poll>('POST', area, { question, options, minutes: Number(minutes) }), [area])
  const stop = useSend(() => send('POST', `${area}/stop`), [area])
  const drop = useSend((at: number) => send('DELETE', `${area}/${at}`), [area])
  const problems = fieldsOf(start.error)
  const manage = may(server, 'players')
  const running = server.state === 'running'
  const submit = (event: FormEvent) => {
    event.preventDefault()
    start.mutate(undefined, {
      onSuccess: () => {
        setQuestion('')
        setOptions(['', ''])
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <Loaded query={state}>
      {({ now, past }) => (
        <>
          {now ? (
            <Section
              first
              title={now.question}
              note={rich(t`Noch <0/>`, [<Left until={now.endsAt} />])}
              actions={
                manage && (
                  <Button busy={stop.isPending} onClick={() => stop.mutate(undefined, { onError: complain })}>
                    {t`Jetzt beenden`}
                  </Button>
                )
              }
            >
              <Result poll={now} />
              <p className="pt-4 text-sm text-faint">{t`Abgestimmt wird im Chat mit der Zahl vor der Antwort. Wer noch einmal schreibt, ändert die eigene Stimme.`}</p>
            </Section>
          ) : manage ? (
            <form noValidate onSubmit={submit}>
              <Section first title={t`Neue Umfrage`}>
                <div className="grid max-w-2xl grid-cols-1 gap-5">
                  <Field label={t`Frage¦Titel`} error={problems.question ?? null}>
                    {(id) => (
                      <Input
                        id={id}
                        value={question}
                        placeholder={t`Welche Karte spielen wir heute?`}
                        onChange={(event) => setQuestion(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field
                    label={t`Antworten`}
                    error={problems.options ?? options.flatMap((_, index) => problems[`options.${index}`] ?? [])[0] ?? null}
                  >
                    {() => (
                      <div className="grid gap-2">
                        {options.map((option, index) => (
                          <span key={index} className="flex items-center gap-2">
                            <span className="num w-4 text-sm text-faint">{index + 1}</span>
                            <Input
                              aria-label={t`Antwort ${index + 1}`}
                              value={option}
                              maxLength={80}
                              onChange={(event) => setOptions(options.with(index, event.target.value))}
                            />
                            {options.length > 2 && (
                              <Button
                                look="quiet"
                                aria-label={t`Antwort ${index + 1} entfernen`}
                                icon={<Trash2 size={14} />}
                                onClick={() => setOptions(options.toSpliced(index, 1))}
                              />
                            )}
                          </span>
                        ))}
                        {options.length < 6 && (
                          <Button className="w-fit" icon={<Plus size={14} />} onClick={() => setOptions([...options, ''])}>
                            {t`Antwort hinzufügen`}
                          </Button>
                        )}
                      </div>
                    )}
                  </Field>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Select label={t`Dauer`} value={minutes} options={LENGTHS} onChange={setMinutes} className="h-9 min-w-32" />
                    <span className="flex items-center gap-4">
                      {!running && <span className="text-sm text-faint">{t`Der Server ist aus.`}</span>}
                      <Button type="submit" look="solid" className="h-9" busy={start.isPending} disabled={!running}>
                        {t`Umfrage starten`}
                      </Button>
                    </span>
                  </div>
                </div>
              </Section>
            </form>
          ) : (
            <Empty title={t`Gerade läuft keine Umfrage`} />
          )}
          {past.length > 0 && (
            <Section title={t`Frühere Umfragen`}>
              <ul className="grid gap-x-12 gap-y-8 md:grid-cols-2">
                {past.map((poll) => (
                  <li key={poll.startedAt}>
                    <div className="mb-3 flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block font-medium break-words">{poll.question}</span>
                        <span className="text-xs text-faint">{ago(poll.endsAt)}</span>
                      </span>
                      {manage && (
                        <Button
                          look="quiet"
                          aria-label={t`„${poll.question}“ löschen`}
                          icon={<Trash2 size={14} />}
                          onClick={() => drop.mutate(poll.startedAt, { onError: complain })}
                        />
                      )}
                    </div>
                    <Result poll={poll} />
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
    </Loaded>
  )
}

const TO: { value: ChatReply['to']; label: string }[] = [
  { value: 'one', label: t`Nur der Person` },
  { value: 'all', label: t`Allen` },
]
const FRESH: ChatReply = { word: '!', answer: '', command: '', to: 'one', pause: 5 }
const IDEAS: ChatReply[] = [
  { word: '!discord', answer: t`Unser Discord: https://discord.example.com`, command: '', to: 'one', pause: 10 },
  { word: '!spawn', answer: t`Gute Reise, {player}`, command: 'tp {player} 0 100 0', to: 'one', pause: 30 },
  { word: '!online', answer: t`Gerade spielen {players} auf {server}`, command: '', to: 'all', pause: 30 },
]

function Replies({ server }: { server: ServerDetail }) {
  const stored = settingsOf(server).replies
  const [draft, setDraft] = useState<ChatReply[] | null>(null)
  const save = useSettings(server)
  const problems = fieldsOf(save.error)
  const list = draft ?? stored
  const set = (index: number, patch: Partial<ChatReply>) => setDraft(list.with(index, { ...list[index]!, ...patch }))
  const unused = IDEAS.filter(({ word }) => !list.some((entry) => entry.word === word))
  return (
    <>
      <p className="max-w-prose pb-5 text-sm text-soft">
        {rich(
          t`Schreibt jemand eines dieser Wörter in den Chat, antwortet der Server oder führt einen Befehl aus. <0/>, <1/> und <2/> füllt Headland aus.`,
          [
            <span className="font-mono text-xs">{'{player}'}</span>,
            <span className="font-mono text-xs">{'{players}'}</span>,
            <span className="font-mono text-xs">{'{server}'}</span>,
          ],
        )}
      </p>
      {list.length > 0 && (
        <ul className="border-t border-line">
          {list.map((reply, index) => {
            const of = (key: keyof ChatReply) => problems[`replies.${index}.${key}`]
            return (
              <li key={index} className="grid gap-3 border-b border-line py-4 lg:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <Field label={t`Wort`} error={of('word') ?? null}>
                  {(id) => (
                    <Input
                      id={id}
                      value={reply.word}
                      onChange={(event) => set(index, { word: event.target.value })}
                      className="font-mono"
                    />
                  )}
                </Field>
                <Field label={t`Antwort`} error={of('answer') ?? null}>
                  {(id) => <Input id={id} value={reply.answer} onChange={(event) => set(index, { answer: event.target.value })} />}
                </Field>
                <Field label={t`Befehl`} error={of('command') ?? null}>
                  {(id) => (
                    <Input
                      id={id}
                      value={reply.command}
                      placeholder={t`Muss nicht sein`}
                      onChange={(event) => set(index, { command: event.target.value })}
                      className="font-mono"
                    />
                  )}
                </Field>
                <Button
                  look="quiet"
                  aria-label={t`„${reply.word}“ entfernen`}
                  icon={<Trash2 size={14} />}
                  onClick={() => setDraft(list.toSpliced(index, 1))}
                  className="self-center lg:mt-5"
                />
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 lg:col-span-3 lg:col-start-2">
                  <Segments label={t`Antwort sehen`} value={reply.to} options={TO} onChange={(to) => set(index, { to })} />
                  <span className="flex items-center gap-2 text-sm text-soft">
                    {t`Pause`}
                    <Input
                      aria-label={t`Pause in Sekunden`}
                      inputMode="numeric"
                      value={reply.pause}
                      onChange={(event) => set(index, { pause: Number(event.target.value.replace(/\D/g, '').slice(0, 4)) })}
                      className="num h-8 w-16 text-right"
                    />
                    {t`Sekunden`}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-4">
        <Button icon={<Plus size={14} />} onClick={() => setDraft([...list, FRESH])}>
          {t`Chatbefehl hinzufügen`}
        </Button>
        {unused.map((idea) => (
          <Button key={idea.word} look="quiet" className="font-mono" onClick={() => setDraft([...list, idea])}>
            {idea.word}
          </Button>
        ))}
      </div>
      <div className="mt-8 border-t border-line">
        <Setting
          title={t`Nachrichten mit !post`}
          hint={t`Mit „!post Emi Bis morgen“ hinterlässt jemand eine Nachricht. Sie steht im Chat, sobald Emi wieder spielt.`}
        >
          {(id) => (
            <Switch
              id={id}
              label={t`Nachrichten mit !post`}
              checked={settingsOf(server).post}
              onChange={(post) => save.mutate({ post }, { onError: complain })}
            />
          )}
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
          save.mutate(
            { replies: list },
            {
              onSuccess: () => {
                setDraft(null)
                notify(t`Gespeichert`, t`Die Chatbefehle gelten sofort.`)
              },
              onError: complainOutsideFields,
            },
          )
        }
      />
    </>
  )
}

export function ChatPage() {
  const [search, setFilters] = useFilters()
  const view = search.view ?? 'chat'
  return (
    <ServerPage title={t`Chat`}>
      {(server) => (
        <>
          <Tabs
            value={view}
            onChange={(next) => setFilters({ view: next === 'chat' ? '' : next })}
            tabs={[
              { value: 'chat', label: t`Chat` },
              ...(may(server, 'players') ? [{ value: 'ansage', label: t`Ansage` }] : []),
              { value: 'umfrage', label: t`Umfragen` },
              ...(may(server, 'settings') ? [{ value: 'befehle', label: t`Chatbefehle` }] : []),
            ]}
          />
          <div className="pt-6">
            {view === 'ansage' ? (
              <Announce server={server} />
            ) : view === 'umfrage' ? (
              <Polls server={server} />
            ) : view === 'befehle' ? (
              <Replies server={server} />
            ) : (
              <Talk key={server.id} server={server} />
            )}
          </div>
        </>
      )}
    </ServerPage>
  )
}
