import { useNavigate, useParams } from '@tanstack/react-router'
import { useState, type SubmitEvent } from 'react'
import { type Entrance, type KeyDoor, type KeyResult, type KeyView, tidyCode } from '@shared/gate.ts'
import { Door, DoorButton, DoorField } from '../app/door.tsx'
import { spanOf } from '../app/spans.tsx'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { dateTime, few } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { STATE } from '../lib/words.ts'
import { Checkbox, CopyButton } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Loading } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complainOutsideFields } from '../ui/overlay.tsx'

const ENTERED: Record<Entrance, string> = {
  in: t`Du stehst jetzt auf der Whitelist.`,
  longer: t`Dein Zugang gilt jetzt länger.`,
  known: t`Du standest schon auf der Whitelist.`,
  waiting: t`Gerade ist kein Platz frei. Du stehst auf der Warteliste und rückst von selbst nach.`,
}
const linkedName = 'underline underline-offset-4 hover:text-soft'

function CodeForm({ wrong }: { wrong: string | null }) {
  const [code, setCode] = useState('')
  const navigate = useNavigate()
  return (
    <Door
      title={wrong ?? t`Schlüssel einlösen`}
      text={wrong ? t`Schau noch einmal nach, oder frag die Person, die ihn dir gegeben hat.` : t`Damit kommst du auf die Whitelist.`}
    >
      <form
        noValidate
        className="grid grid-cols-1 gap-5"
        onSubmit={(event) => {
          event.preventDefault()
          if (tidyCode(code)) void navigate({ to: '/k/$code', params: { code: tidyCode(code) } })
        }}
      >
        <DoorField
          label={wrong ? t`Anderer Schlüssel` : t`Dein Schlüssel`}
          value={code}
          maxLength={40}
          spellCheck={false}
          autoCapitalize="characters"
          autoComplete="off"
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          autoFocus
          className="font-mono"
        />
        <DoorButton busy={false}>{t`Weiter`}</DoorButton>
      </form>
    </Door>
  )
}

function Places({ doors }: { doors: KeyDoor[] }) {
  return (
    <ul className="mb-7 border-t border-line text-sm">
      {doors.map(({ id, name, software, state, online, slots, listed }) => (
        <li key={id} className="flex items-baseline justify-between gap-4 border-b border-line py-2.5">
          <span className="min-w-0">
            <span className="block truncate font-medium">{name}</span>
            <span className="block truncate text-xs text-faint">{software}</span>
          </span>
          {listed !== 'no' && (
            <span className="shrink-0 text-right">
              <StatusMark {...STATE[state]} />
              {state === 'running' && <span className="num block text-xs text-faint">{t`${online} von ${slots}`}</span>}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

function Welcome({ result, view }: { result: KeyResult; view: KeyView }) {
  const { doors, name } = result
  const portOf = (id: string) => view.doors.find((door) => door.id === id)?.bedrock ?? null
  const inside = doors.some(({ entrance }) => entrance !== null && entrance !== 'waiting')
  return (
    <Door
      title={inside ? t`Willkommen, ${name}` : t`Fast geschafft, ${name}`}
      text={inside ? t`In Minecraft unter Mehrspieler auf „Server hinzufügen“ und die Adresse einfügen.` : ''}
    >
      <ul className="border-t border-line text-sm">
        {doors.map((door) => (
          <li key={door.id} className="border-b border-line py-4">
            <span className="flex items-baseline justify-between gap-4">
              {door.page ? (
                <a href={`/s/${door.page}`} className={cx('min-w-0 truncate font-medium', linkedName)}>
                  {door.name}
                </a>
              ) : (
                <span className="min-w-0 truncate font-medium">{door.name}</span>
              )}
            </span>
            {door.entrance && door.entrance !== 'waiting' && door.address && (
              <span className="mt-1 flex items-center gap-2 font-mono text-base break-all">
                {door.address}
                <CopyButton text={door.address} label={t`Adresse kopieren`} />
              </span>
            )}
            {door.entrance && door.entrance !== 'waiting' && portOf(door.id) !== null && (
              <span className="mt-1 block text-soft">
                {t`Bedrock: ${door.address.replace(/:\d+$/, '')}, Port ${String(portOf(door.id))}.`}
              </span>
            )}
            <span className={cx('mt-1 block', door.entrance ? 'text-soft' : 'text-fail')}>
              {door.entrance ? ENTERED[door.entrance] : say(door.problem)}{' '}
              {(door.entrance === 'in' || door.entrance === 'longer') && door.until !== null && t`Bis ${dateTime(door.until)}.`}
            </span>
          </li>
        ))}
      </ul>
    </Door>
  )
}

function Redeem({ code, view }: { code: string; view: KeyView }) {
  const [name, setName] = useState(view.name)
  const [agreed, setAgreed] = useState(false)
  const [result, setResult] = useState<KeyResult | null>(null)
  const redeem = useSend(() => send<KeyResult>('POST', `doors/${encodeURIComponent(code)}`, { name, agreed }), [])
  const problems = fieldsOf(redeem.error)
  if (result) return <Welcome result={result} view={view} />
  const bedrock = view.doors.some((door) => door.bedrock !== null)
  const names = few(
    view.doors.map(({ name: server }) => server),
    4,
  )
  const facts = [
    view.stay > 0 && t`Dein Zugang gilt ${spanOf(view.stay)}.`,
    view.until !== null && t`Einlösbar bis ${dateTime(view.until)}.`,
    view.left !== null && view.left > 1 && t`Noch ${view.left}-mal einlösbar.`,
  ].filter(Boolean)
  return (
    <Door title={view.title} text={t`${view.by} lädt dich auf ${names} ein.`}>
      <Places doors={view.doors} />
      <form
        noValidate
        className="grid grid-cols-1 gap-5"
        onSubmit={(event: SubmitEvent) => {
          event.preventDefault()
          redeem.mutate(undefined, { onSuccess: setResult, onError: complainOutsideFields })
        }}
      >
        <DoorField
          label={t`Dein Name in Minecraft`}
          {...(view.name
            ? { hint: t`Der Schlüssel ist nur für ${view.name}.` }
            : bedrock
              ? { hint: t`Auf Handy, Tablet oder Konsole mit einem Punkt davor, zum Beispiel .${'Emi'}` }
              : {})}
          error={problems.name}
          value={name}
          maxLength={17}
          spellCheck={false}
          autoComplete="off"
          readOnly={view.name !== ''}
          onChange={(event) => setName(event.target.value.trim())}
          autoFocus={view.name === ''}
        />
        {view.text && (
          <div className="grid gap-3 text-sm">
            <div className="max-h-56 overflow-y-auto border-y border-line py-3 whitespace-pre-line text-soft">{view.text}</div>
            <label className="flex items-start gap-2.5">
              <span className="pt-0.5">
                <Checkbox label={t`Ich halte mich an die Regeln`} checked={agreed} onChange={setAgreed} />
              </span>
              <span>
                {t`Ich halte mich an die Regeln`}
                {problems.agreed && <span className="block text-xs text-fail">{problems.agreed}</span>}
              </span>
            </label>
          </div>
        )}
        <DoorButton busy={redeem.isPending}>{t`Mitspielen`}</DoorButton>
        {facts.length > 0 && <p className="text-xs text-faint">{facts.join(' ')}</p>}
      </form>
    </Door>
  )
}

export function KeyPage() {
  const { code = '' } = useParams({ strict: false }) as { code?: string }
  const view = useApi<KeyView>(`doors/${encodeURIComponent(code)}`, {}, code !== '')
  if (code === '') return <CodeForm wrong={null} />
  if (view.data) return <Redeem key={code} code={code} view={view.data} />
  if (view.error) return <CodeForm key={code} wrong={view.error.message} />
  return (
    <Door title={t`Schlüssel einlösen`} text="">
      <Loading />
    </Door>
  )
}
