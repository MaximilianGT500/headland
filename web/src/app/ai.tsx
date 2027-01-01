import { ArrowUp, Check, Square, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type SubmitEvent, type KeyboardEvent } from 'react'
import { AI_INFO, type AiMark, type AiMessage, type AiPart, type AiPlan, type AiReady, type AiStep, type AiTalk } from '@shared/ai.ts'
import { may } from '@shared/rights.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { ServerDetail } from '@shared/types.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { gigabytes, plural } from '../lib/format.ts'
import { say, speech, t } from '../lib/i18n.ts'
import { useLive } from '../lib/live.ts'
import { useGo } from '../lib/search.ts'
import { visible, visibleLine } from '../lib/visible.ts'
import { Button, Spinner } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Diff } from '../ui/diff.tsx'
import { Empty, Raw } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain } from '../ui/overlay.tsx'
import { Prose } from '../ui/prose.tsx'
import { has } from './nav.ts'
import { isUp } from './power.tsx'
import { useMe } from './session.tsx'

const working = ({ messages }: AiTalk) =>
  messages
    .at(-1)
    ?.parts.some((part) => (part.kind === 'look' && part.mark === 'busy') || (part.kind === 'plan' && part.plan.state === 'busy')) === true

const merge = (before: AiTalk | null, next: AiTalk): AiTalk =>
  before?.id === next.id
    ? {
        ...next,
        messages: [...before.messages.filter(({ id }) => !next.messages.some((message) => message.id === id)), ...next.messages].sort(
          (one, other) => one.id - other.id,
        ),
      }
    : next

export function nameOf(title: string, model: string): { title: string; rest: string } {
  const same = model.toLowerCase().startsWith(title.toLowerCase()) && /^[ -]/.test(model.slice(title.length))
  return { title, rest: same ? model.slice(title.length + 1) : model }
}

export function useAi(server: ServerDetail) {
  const area = `servers/${server.id}/ai`
  const me = useMe()
  const state = useApi<{ ready: AiReady | null }>(area, {}, may(server, 'console'))
  const ready = state.data?.ready ?? null
  const [chosen, setChosen] = useState<string | null | undefined>(undefined)
  const [talk, setTalk] = useState<AiTalk | null>(null)
  const id = chosen === undefined ? (ready?.talk ?? null) : chosen
  useLive<AiTalk>(id ? `ai:${id}` : null, (items, first) => setTalk((before) => items.reduce(merge, first ? null : before)))
  const shown = talk?.id === id ? talk : null
  const start = useSend(
    ({ text, about }: { text: string; about: string }) =>
      send<{ id: string }>('POST', area, { talk: shown?.id ?? null, text, about, language: speech.language }),
    [area],
  )
  const decide = useSend(
    ({ plan, on }: { plan: string; on: boolean }) => send('POST', `${area}/${shown!.id}/plans/${plan}`, { on }),
    [`servers/${server.id}`],
  )
  const ask = (text: string, about = '', onFail?: () => void) =>
    start.mutate(
      { text, about },
      {
        onSuccess: ({ id: made }) => setChosen(made),
        onError: (error) => {
          complain(error)
          onFail?.()
        },
      },
    )
  const stop = useSend(() => send('POST', `${area}/${shown!.id}/stop`), [])
  const drop = useSend(() => send('DELETE', `${area}/${shown!.id}`), [area])
  return {
    ready,
    talk: shown,
    offered: may(server, 'console') && (ready !== null || (state.data !== undefined && has(me, 'settings'))),
    busy: start.isPending || shown?.busy === true,
    ask,
    decide: (plan: string, on: boolean) => decide.mutate({ plan, on }, { onError: complain }),
    deciding: decide.isPending,
    stop: () => stop.mutate(undefined, { onError: complain }),
    reset: () => (shown ? drop.mutate(undefined, { onSuccess: () => setChosen(null), onError: complain }) : setChosen(null)),
  }
}
export type Ai = ReturnType<typeof useAi>

function titleOf(step: AiStep): string {
  switch (step.kind) {
    case 'memory':
      return t`Arbeitsspeicher von ${gigabytes(step.before)} auf ${gigabytes(step.memory)} stellen`
    case 'java':
      return step.java === null ? t`Java wieder automatisch wählen` : t`Java ${step.java} nehmen`
    case 'flags':
      return t`Java-Schalter ändern`
    case 'property':
      return t`${step.key} auf „${step.value}“ stellen`
    case 'rule':
      return t`Spielregel ${step.key} auf ${step.value} stellen`
    case 'edit':
      return step.fresh ? t`${step.path} anlegen` : t`${step.path} ändern`
    case 'rename':
      return t`${step.path} umbenennen in ${step.name}`
    case 'toggle':
      return step.on ? t`${step.name} einschalten` : t`${step.name} ausschalten`
    case 'remove':
      return t`${step.name} löschen`
    case 'update':
      return t`${step.name} auf ${step.to} aktualisieren`
    case 'install':
      return t`${step.name} ${step.number} installieren`
    case 'software':
      return step.loader ? t`Auf Version ${step.version} mit Loader ${step.loader} wechseln` : t`Auf Version ${step.version} wechseln`
    case 'command':
      return t`Befehl ausführen`
  }
}

const MARKS: Record<AiMark, () => React.ReactNode> = {
  open: () => <span className="size-1.5 rounded-full bg-faint" />,
  busy: Spinner,
  done: () => <Check size={14} className="text-good" />,
  failed: () => <X size={14} className="text-fail" />,
}
const MARK_TITLE: Record<AiMark, string> = { open: t`Offen`, busy: t`Läuft gerade`, done: t`Erledigt`, failed: t`Gescheitert` }

function Mark({ mark }: { mark: AiMark }) {
  const Shape = MARKS[mark]
  return (
    <span className="flex h-5 w-3.5 shrink-0 items-center justify-center" role="img" aria-label={MARK_TITLE[mark]}>
      <Shape />
    </span>
  )
}

const placeOf = (step: AiStep): string | null =>
  step.kind === 'toggle' || step.kind === 'remove' || step.kind === 'update'
    ? step.path
    : step.kind === 'install'
      ? `Modrinth: ${step.project}`
      : null

function StepDetail({ step }: { step: AiStep }) {
  if (step.kind === 'edit') return <Diff before={step.before} after={step.after} className="mt-1.5 max-h-60" />
  const before = step.kind === 'property' || step.kind === 'rule' ? step.before : step.kind === 'update' ? step.from : null
  const text = step.kind === 'command' ? `/${step.text}` : step.kind === 'flags' ? step.flags : null
  const place = placeOf(step)
  return (
    <>
      {place !== null && <span className="block text-xs text-faint">{visibleLine(place)}</span>}
      {before !== null && <span className="block text-xs text-faint">{t`Bisher ${visibleLine(before)}`}</span>}
      {text && <Raw className={cx('mt-1', step.kind !== 'command' && 'max-h-32 overflow-y-auto')}>{visible(text)}</Raw>}
    </>
  )
}

function PlanCard({ plan, server, ai, open }: { plan: AiPlan; server: ServerDetail; ai: Ai; open: boolean }) {
  const go = useGo()
  const { id, title, reason, steps, state, restart, stage, backup, error } = plan
  const lost = restart && isUp(server) ? server.online.length : 0
  return (
    <section aria-label={t`Vorschlag`} className="rounded-lg border border-edge p-4 text-sm">
      <p className="font-medium">{visibleLine(title)}</p>
      {reason && <p className="mt-1 text-soft">{visible(reason)}</p>}
      <ol className="mt-3 grid gap-2.5">
        {steps.map((step, index) => (
          <li key={index} className="flex gap-2.5">
            <Mark mark={step.mark} />
            <span className="min-w-0 flex-1 wrap-anywhere">
              {visibleLine(titleOf(step))}
              <StepDetail step={step} />
              {step.error && <span className="block text-xs text-fail">{say(step.error)}</span>}
            </span>
          </li>
        ))}
        {restart && (
          <li className="flex gap-2.5">
            <Mark mark={state === 'done' ? 'done' : state === 'busy' && steps.every(({ mark }) => mark === 'done') ? 'busy' : 'open'} />
            {t`Server starten und nachsehen, ob er läuft`}
          </li>
        )}
      </ol>
      <div className="mt-4 text-sm">
        {state === 'open' && open && (
          <>
            {lost > 0 && (
              <p className="mb-3 text-xs text-wait">
                {plural(lost, t`Spieler verliert dabei kurz die Verbindung.`, t`Spieler verlieren dabei kurz die Verbindung.`)}
              </p>
            )}
            <span className="flex flex-wrap gap-2">
              <Button look="solid" busy={ai.deciding} onClick={() => ai.decide(id, true)}>
                {t`Übernehmen`}
              </Button>
              <Button look="quiet" disabled={ai.deciding} onClick={() => ai.decide(id, false)}>
                {t`Ablehnen`}
              </Button>
            </span>
          </>
        )}
        {state === 'open' && !open && <StatusMark tone="off" title={t`Nicht mehr aktuell`} />}
        {state === 'busy' && <StatusMark tone="wait" title={say(stage) || t`Wird übernommen`} />}
        {state === 'done' && <StatusMark tone="ok" title={t`Übernommen`} />}
        {state === 'declined' && <StatusMark tone="off" title={t`Abgelehnt`} />}
        {state === 'failed' && <StatusMark tone="fail" title={say(error) || t`Das hat nicht geklappt`} className="whitespace-normal" />}
        {backup && state !== 'busy' && may(server, 'backups') && (
          <p className="mt-2 text-xs text-faint">
            {t`Davor hat Headland ein Backup angelegt.`}{' '}
            <button
              type="button"
              className="underline underline-offset-4 hover:text-ink"
              onClick={() => go(`/server/${server.id}/backups`)}
            >
              {t`Zu den Backups`}
            </button>
          </p>
        )}
      </div>
    </section>
  )
}

function Message({ message, server, ai, last }: { message: AiMessage; server: ServerDetail; ai: Ai; last: boolean }) {
  if (message.from === 'person')
    return (
      <p className="rounded-md bg-raise px-3 py-2 text-sm wrap-anywhere whitespace-pre-line">
        <span className="sr-only">{t`Du:`} </span>
        {message.parts.map((part) => (part.kind === 'text' ? part.text : '')).join('')}
        {message.parts.map(
          (part, index) =>
            part.kind === 'quote' && (
              <span key={index} className="mt-1.5 line-clamp-3 font-mono text-xs leading-5 text-soft">
                {part.text}
              </span>
            ),
        )}
      </p>
    )
  const plans = message.parts.filter((part) => part.kind === 'plan')
  const draw = (part: AiPart, index: number) => {
    if (part.kind === 'text') return <Prose key={index} text={part.text} />
    if (part.kind === 'quote') return null
    if (part.kind === 'plan')
      return <PlanCard key={part.plan.id} plan={part.plan} server={server} ai={ai} open={last && !ai.busy && part === plans.at(-1)} />
    return (
      <p key={index} className={cx('flex gap-2.5 text-xs leading-5 text-faint', message.parts[index - 1]?.kind === 'look' && '-mt-2.5')}>
        <Mark mark={part.mark} />
        <span className="min-w-0 wrap-anywhere">{say(part.what)}</span>
      </p>
    )
  }
  return <div className="grid gap-3">{message.parts.map(draw)}</div>
}

const MOST_ROWS = 6
const FEW = 5

function Question({ ai }: { ai: Ai }) {
  const [text, setText] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const spent = ai.ready?.left === 0
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, MOST_ROWS * 20 + 16)}px`
  }, [text])
  const submit = (event?: SubmitEvent) => {
    event?.preventDefault()
    if (!text.trim() || ai.busy) return
    ai.ask(text.trim(), '', () => setText((before) => before || text))
    setText('')
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    submit()
  }
  return (
    <form
      onSubmit={submit}
      className="flex items-end gap-1 rounded-md border border-edge p-1 pl-3 focus-within:border-faint hover:border-faint"
    >
      <textarea
        ref={field}
        rows={1}
        value={text}
        disabled={spent}
        maxLength={4000}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKey}
        placeholder={spent ? t`Für heute sind alle Fragen gestellt` : t`Frag etwas zu diesem Server`}
        aria-label={t`Frage an die KI`}
        className="min-w-0 flex-1 resize-none bg-transparent py-1.5 text-sm leading-5 outline-hidden placeholder:text-faint"
      />
      {ai.busy ? (
        <Button look="quiet" aria-label={t`Anhalten`} icon={<Square size={14} />} onClick={ai.stop} />
      ) : (
        <Button type="submit" look="quiet" aria-label={t`Senden`} disabled={!text.trim()} icon={<ArrowUp size={16} />} />
      )}
    </form>
  )
}

function Suggestions({ server, ai }: { server: ServerDetail; ai: Ai }) {
  const { content, proxy } = SOFTWARE_INFO[server.software]
  const ideas = [
    server.state === 'crashed' || server.state === 'broken'
      ? t`Warum ist der Server abgestürzt, und wie behebe ich das?`
      : t`Gibt es Fehler in der Konsole, und wie behebe ich sie?`,
    ...(proxy ? [] : [t`Was macht den Server langsam?`]),
    ...(content === 'mod' ? [t`Passen meine Mods zusammen?`] : content === 'plugin' ? [t`Passen meine Plugins zusammen?`] : []),
  ]
  return (
    <div className="grid grid-cols-1 gap-4 text-sm">
      <p className="max-w-prose text-soft">
        {t`Die KI liest Konsole, Einstellungen und Dateien dieses Servers und schlägt vor, wie du ein Problem behebst. Ohne dein Ja ändert sie nichts.`}
      </p>
      <ul className="grid grid-cols-1 gap-2">
        {ideas.map((idea) => (
          <li key={idea}>
            <Button className="h-auto w-full justify-start py-2 text-left whitespace-normal" onClick={() => ai.ask(idea)}>
              {idea}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function AiPanel({ server, ai, onClose, className }: { server: ServerDetail; ai: Ai; onClose?: () => void; className?: string }) {
  const { ready, talk } = ai
  const go = useGo()
  const box = useRef<HTMLDivElement>(null)
  const stuck = useRef(true)
  useLayoutEffect(() => {
    if (stuck.current && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [talk])
  if (!ready)
    return (
      <section aria-label={t`KI`} className={className}>
        <Empty title={t`Noch keine KI verbunden`} action={<Button onClick={() => go('/verwaltung/ki')}>{t`KI verbinden`}</Button>}>
          {t`Mit einem Schlüssel von Claude, OpenAI, Gemini oder einem anderen Anbieter erklärt sie Fehler und schlägt vor, wie du sie behebst.`}
        </Empty>
      </section>
    )
  const { title, kind, model } = ready.service
  const name = nameOf(talk?.service ?? title, talk?.model ?? model.title)
  return (
    <section aria-label={t`KI`} className={cx('flex min-h-0 flex-col', className)}>
      <header className="flex h-8 shrink-0 items-center gap-1 text-sm">
        <p className="mr-auto min-w-0 truncate">
          <span className="font-medium">{name.title}</span> <span className="text-faint">{name.rest}</span>
        </p>
        {talk && (
          <Button look="quiet" disabled={ai.busy} onClick={ai.reset}>
            {t`Neues Gespräch`}
          </Button>
        )}
        {onClose && <Button look="quiet" aria-label={t`Schließen`} icon={<X size={16} />} onClick={onClose} />}
      </header>
      <div
        ref={box}
        role="log"
        aria-label={t`Gespräch mit der KI`}
        aria-busy={ai.busy}
        tabIndex={0}
        onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => {
          stuck.current = scrollHeight - scrollTop - clientHeight < 40
        }}
        className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain border-y border-line py-4 focus-visible:-outline-offset-2"
      >
        {talk ? (
          <div className="grid grid-cols-1 gap-5">
            {talk.messages.map((message, index) => (
              <Message key={message.id} message={message} server={server} ai={ai} last={index === talk.messages.length - 1} />
            ))}
            {talk.busy && !working(talk) && (
              <p className="flex items-center gap-2.5 text-xs text-faint">
                <Spinner />
                {t`Denkt nach`}
              </p>
            )}
            {talk.error && (
              <div className="grid justify-items-start gap-2">
                <StatusMark tone="fail" title={say(talk.error)} className="text-sm whitespace-normal" />
                <Button onClick={() => ai.ask(t`Versuch es noch einmal.`)}>{t`Noch einmal versuchen`}</Button>
              </div>
            )}
          </div>
        ) : (
          <Suggestions server={server} ai={ai} />
        )}
      </div>
      <div className="shrink-0 pt-3">
        <Question ai={ai} />
        <p className="mt-1.5 text-xs text-faint">
          {AI_INFO[kind].own
            ? t`Antworten können falsch sein. Prüf Vorschläge, bevor du sie übernimmst.`
            : t`Geht an ${title}, ohne Chat, Spielernamen und Passwörter. Antworten können falsch sein.`}
          {ready.left !== null &&
            ready.left <= FEW &&
            ready.left > 0 &&
            ` ${plural(ready.left, t`Frage ist heute noch frei.`, t`Fragen sind heute noch frei.`)}`}
        </p>
      </div>
    </section>
  )
}
