import { Link, useNavigate } from '@tanstack/react-router'
import { Check, ChevronRight, Plus } from 'lucide-react'
import { useState, type SubmitEvent, type ReactNode } from 'react'
import type { Host, MainState, NodeInfo, PanelSettings } from '@shared/types.ts'
import { Contact, NodeForm, SetUpSteps, type SetUp } from '../app/machines.tsx'
import { useMain, useNodes } from '../app/nodes.ts'
import { Only } from '../app/session.tsx'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { bytes, plural } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { Button, Field, Input, Options } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Loaded, Page } from '../ui/layout.tsx'
import { complain, complainOutsideFields } from '../ui/overlay.tsx'

type Place = 'here' | 'away' | 'both'
type Stage = 'place' | 'node' | 'address' | 'more'
const NEARBY = /^(?:localhost|127\.|\[?::1)/

const PLACE_TITLE: Record<Place, string> = {
  here: t`Auf diesem Rechner`,
  away: t`Auf anderen Rechnern`,
  both: t`Auf diesem und auf anderen`,
}

function Next({ busy = false, children }: { busy?: boolean; children?: ReactNode }) {
  return (
    <div className="mt-5 flex flex-wrap gap-2">
      <Button type="submit" look="solid" busy={busy}>
        {t`Weiter`}
      </Button>
      {children}
    </div>
  )
}

function PlaceStep({ main, host, value, onDone }: { main: MainState; host: Host; value: Place; onDone: (place: Place) => void }) {
  const [place, setPlace] = useState(value)
  const { version: _version, fixed, ...known } = main
  const save = useSend(() => send('PUT', 'main', { ...known, alone: place === 'away' }), ['main', 'servers', 'admin', 'overview'])
  const here = host.problem
    ? say(host.problem)
    : t`${plural(host.cpus, t`Kern`, t`Kerne`)}, ${bytes(host.memory)} RAM, ${bytes(host.disk - host.diskUsed)} Platz frei`
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (fixed || main.alone === (place === 'away')) return onDone(place)
        save.mutate(undefined, { onSuccess: () => onDone(place), onError: complain })
      }}
    >
      <Options
        label={t`Wo laufen deine Minecraft-Server?`}
        value={place}
        onChange={setPlace}
        options={[
          { value: 'here', label: PLACE_TITLE.here, hint: fixed ? t`In der .env mit PANEL_ONLY=1 ausgeschaltet.` : here, disabled: fixed },
          { value: 'away', label: PLACE_TITLE.away, hint: t`Hier läuft nur das Panel. Die anderen Rechner verbindest du als Nodes.` },
          { value: 'both', label: PLACE_TITLE.both, hint: t`Alles in einem Panel. Server können später umziehen.`, disabled: fixed },
        ]}
      />
      <Next busy={save.isPending} />
    </form>
  )
}

function NodeStep({ nodes, onDone }: { nodes: NodeInfo[]; onDone: () => void }) {
  const [setUp, setSetUp] = useState<SetUp | null>(null)
  const [adding, setAdding] = useState(nodes.length === 0)
  if (setUp)
    return (
      <div className="grid max-w-xl grid-cols-1 gap-5 text-sm">
        <SetUpSteps setUp={setUp} />
        <Contact node={nodes.find(({ id }) => id === setUp.id)} />
        <div className="flex flex-wrap gap-2">
          <Button look="solid" onClick={onDone}>
            {t`Weiter`}
          </Button>
          <Button
            look="quiet"
            icon={<Plus size={14} />}
            onClick={() => {
              setSetUp(null)
              setAdding(true)
            }}
          >
            {t`Noch einen Node`}
          </Button>
        </div>
      </div>
    )
  if (adding)
    return (
      <div className="max-w-xl">
        <NodeForm
          node={null}
          short
          onDone={(made) => {
            setAdding(false)
            setSetUp(made)
          }}
        >
          <Button look="quiet" onClick={onDone}>
            {t`Später`}
          </Button>
        </NodeForm>
      </div>
    )
  return (
    <div>
      <ul className="border-t border-line text-sm">
        {nodes.map((node) => (
          <li key={node.id} className="flex items-center justify-between gap-6 border-b border-line py-3">
            <span className="font-medium">{node.name}</span>
            <Contact node={node} />
          </li>
        ))}
      </ul>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button look="solid" onClick={onDone}>
          {t`Weiter`}
        </Button>
        <Button look="quiet" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
          {t`Noch einen Node`}
        </Button>
      </div>
    </div>
  )
}

function AddressStep({ settings, onDone }: { settings: PanelSettings; onDone: (address: string) => void }) {
  const [address, setAddress] = useState(settings.address || (NEARBY.test(location.hostname) ? '' : location.hostname))
  const save = useSend(() => send('PUT', 'settings', { address }), ['settings', 'host', 'servers'])
  const problems = fieldsOf(save.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, { onSuccess: () => onDone(address), onError: complainOutsideFields })
  }
  return (
    <form onSubmit={submit} noValidate className="max-w-xl">
      <Field
        label={t`Adresse für Spieler`}
        error={problems.address}
        hint={t`Eine Domain oder IP-Adresse. Headland zeigt sie zum Kopieren an, weiterleiten musst du sie selbst.`}
      >
        {(id) => (
          <Input
            id={id}
            value={address}
            placeholder="mc.example.com"
            aria-invalid={Boolean(problems.address)}
            onChange={(event) => setAddress(event.target.value.trim())}
          />
        )}
      </Field>
      <Next busy={save.isPending}>
        <Button look="quiet" onClick={() => onDone(settings.address)}>
          {t`Später`}
        </Button>
      </Next>
    </form>
  )
}

const MORE = [
  { to: '/konto', title: t`Zweiter Faktor`, text: t`Dann genügt ein gestohlenes Passwort nicht.` },
  { to: '/verwaltung/fernsicherung', title: t`Fernsicherung`, text: t`Legt Backups auch an einem anderen Ort ab.` },
  { to: '/verwaltung/ki', title: t`KI für die Konsole`, text: t`Erklärt Fehler und schlägt vor, wie du sie behebst.` },
  { to: '/verwaltung/personen', title: t`Personen`, text: t`Lad Freunde ein und gib ihnen einzelne Server.` },
]

function MoreStep() {
  const navigate = useNavigate()
  return (
    <div>
      <ul className="border-t border-line text-sm">
        {MORE.map(({ to, title, text }) => (
          <li key={to} className="border-b border-line">
            <Link to={to} className="flex items-center gap-6 py-3 hover:bg-sheet">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{title}</span>
                <span className="block text-xs text-faint">{text}</span>
              </span>
              <ChevronRight size={16} className="shrink-0 text-faint" />
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button look="solid" onClick={() => void navigate({ to: '/server/neu' })}>
          {t`Ersten Server anlegen`}
        </Button>
        <Button look="quiet" onClick={() => void navigate({ to: '/' })}>
          {t`Zur Übersicht`}
        </Button>
      </div>
    </div>
  )
}

interface Step {
  id: Stage
  title: string
  answer: string
  content: ReactNode
}

function Steps({ main, host, nodes, settings }: { main: MainState; host: Host; nodes: NodeInfo[]; settings: PanelSettings }) {
  const [place, setPlace] = useState<Place>(main.alone ? 'away' : nodes.length > 0 ? 'both' : 'here')
  const [stage, setStage] = useState<Stage>('place')
  const steps: Step[] = [
    {
      id: 'place',
      title: t`Wo laufen deine Minecraft-Server?`,
      answer: PLACE_TITLE[place],
      content: (
        <PlaceStep
          main={main}
          host={host}
          value={place}
          onDone={(next) => {
            setPlace(next)
            setStage(next === 'here' ? 'address' : 'node')
          }}
        />
      ),
    },
    ...(place === 'here'
      ? []
      : [
          {
            id: 'node' as const,
            title: t`Rechner verbinden`,
            answer: nodes.length > 0 ? nodes.map(({ name }) => name).join(', ') : t`Später`,
            content: <NodeStep nodes={nodes} onDone={() => setStage('address')} />,
          },
        ]),
    {
      id: 'address',
      title: t`Womit verbinden sich die Spieler?`,
      answer: settings.address || t`Später`,
      content: <AddressStep settings={settings} onDone={() => setStage('more')} />,
    },
    { id: 'more', title: t`Was noch hilft`, answer: '', content: <MoreStep /> },
  ]
  const now = steps.findIndex(({ id }) => id === stage)
  return (
    <ol>
      {steps.map(({ id, title, answer, content }, index) => (
        <li
          key={id}
          aria-current={index === now ? 'step' : undefined}
          className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-4 border-t border-line py-5"
        >
          <span
            className={cx(
              'num flex size-7 items-center justify-center rounded-full border text-xs',
              index === now ? 'border-bright' : 'border-edge text-faint',
            )}
          >
            {index < now ? <Check size={14} aria-label={t`Erledigt`} /> : index + 1}
          </span>
          <div className="min-w-0">
            <div className="flex min-h-7 flex-wrap items-center gap-x-4 gap-y-1">
              <h2 className={cx('text-base font-medium', index > now && 'text-faint')}>{title}</h2>
              {index < now && (
                <>
                  <span className="text-sm text-soft">{answer}</span>
                  <Button look="quiet" className="ml-auto h-7" onClick={() => setStage(id)}>
                    {t`Ändern`}
                  </Button>
                </>
              )}
            </div>
            {index === now && <div className="mt-4">{content}</div>}
          </div>
        </li>
      ))}
    </ol>
  )
}

function Start() {
  const main = useMain()
  const host = useApi<Host>('host')
  const nodes = useNodes()
  const settings = useApi<PanelSettings>('settings')
  return (
    <Page title={t`Headland einrichten`} intro={t`Ein paar Fragen, dann kann es losgehen. Alles lässt sich später ändern.`}>
      <Loaded query={main}>
        {(mainData) => (
          <Loaded query={host}>
            {(hostData) => (
              <Loaded query={settings}>
                {(settingsData) => <Steps main={mainData} host={hostData} nodes={nodes.data ?? []} settings={settingsData} />}
              </Loaded>
            )}
          </Loaded>
        )}
      </Loaded>
    </Page>
  )
}

export const StartPage = () => (
  <Only right="settings" title={t`Headland einrichten`}>
    <Start />
  </Only>
)
