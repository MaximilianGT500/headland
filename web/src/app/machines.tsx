import { useNavigate } from '@tanstack/react-router'
import { useState, type SubmitEvent, type ReactNode } from 'react'
import type { AdminOverview, Host, HostDay, MainNode, MainState, NodeInfo, Server } from '@shared/types.ts'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { bytes, count, date, percent } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { Button, Choice, CopyButton, Field, Input, Select, Switch } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Raw } from '../ui/layout.tsx'
import { Meter, StatusMark } from '../ui/marks.tsx'
import { complainOutsideFields, Dialog, notify } from '../ui/overlay.tsx'
import { Table } from '../ui/table.tsx'
import { has } from './nav.ts'
import { MAIN, useNodes } from './nodes.ts'
import { useMe } from './session.tsx'

const PORT = 8081

export function Homeless() {
  const me = useMe()
  const navigate = useNavigate()
  return (
    <Empty
      title={t`Noch kein Rechner für deine Server`}
      action={has(me, 'nodes') && <Button onClick={() => void navigate({ to: '/verwaltung/nodes' })}>{t`Node hinzufügen`}</Button>}
    >
      {t`Hier läuft nur das Panel. Verbinde einen Rechner als Node, dann legst du darauf Server an.`}
    </Empty>
  )
}

export interface Machine {
  id: string
  name: string
  address: string
  place: string
  open: boolean
  paused: boolean
  cap: number
  servers: number
  promised: number
  host: Host | null
  node: NodeInfo | null
  alone: boolean
  fixed: boolean
  current: string
}

export function useMachines() {
  const nodes = useNodes()
  const main = useApi<MainState>('main')
  const host = useApi<Host>('host', {}, true, 30_000)
  const servers = useApi<Server[]>('servers')
  const promised = (node: string | null) =>
    (servers.data ?? []).reduce((sum, server) => sum + ((server.node?.id ?? null) === node ? server.memory : 0), 0)
  const list: Machine[] | undefined = nodes.data &&
    main.data && [
      {
        ...main.data,
        id: MAIN,
        address: '',
        servers: (servers.data ?? []).filter(({ node }) => node === null).length,
        promised: promised(null),
        host: host.data ?? null,
        node: null,
        current: main.data.version,
      },
      ...nodes.data.map((node) => ({
        ...node,
        promised: promised(node.id),
        node,
        alone: false,
        fixed: false,
        current: main.data.version,
      })),
    ]
  return {
    data: list,
    error: nodes.error ?? main.error,
    isPending: nodes.isPending || main.isPending,
    refetch: () => Promise.all([nodes.refetch(), main.refetch()]),
  }
}

interface Space {
  place: string
  open: boolean
  paused: boolean
  cap: number
}

const GB = 1024
const CAPS = [0, 2, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256]

function SpaceFields({
  draft,
  problems,
  onChange,
}: {
  draft: Space
  problems: Record<string, string>
  onChange: (patch: Partial<Space>) => void
}) {
  const caps = [...new Set([...CAPS.map((size) => size * GB), draft.cap])].sort((one, other) => one - other)
  return (
    <>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 sm:gap-4">
        <Field label={t`Standort`} hint={t`Steht neben dem Namen.`} error={problems.place}>
          {(id) => (
            <Input id={id} value={draft.place} placeholder={t`Zu Hause`} onChange={(event) => onChange({ place: event.target.value })} />
          )}
        </Field>
        <Field label={t`RAM für Server`} hint={t`Mehr verteilt Headland dort nicht von selbst.`} error={problems.cap}>
          {(id) => (
            <Select
              id={id}
              label={t`RAM für Server`}
              value={String(draft.cap)}
              options={caps.map((size) => ({ value: String(size), label: size === 0 ? t`Alles` : bytes(size * 1024 ** 2) }))}
              onChange={(cap) => onChange({ cap: Number(cap) })}
              className="h-9 w-full"
            />
          )}
        </Field>
      </div>
      <div className="grid gap-4 border-t border-line pt-4 text-sm">
        {(
          [
            ['open', t`Nimmt neue Server an`, t`Gilt für Personen mit Kontingent und für die automatische Auswahl.`],
            ['paused', t`Wartung`, t`Alle ohne Rechte für Nodes sehen ihre Server dort nur noch an. Sie laufen weiter.`],
          ] as const
        ).map(([key, title, hint]) => (
          <div key={key} className="flex items-center justify-between gap-6">
            <span>
              <span className="font-medium">{title}</span>
              <span className="block text-xs text-faint">{hint}</span>
            </span>
            <Switch label={title} checked={draft[key]} onChange={(on) => onChange({ [key]: on })} />
          </div>
        ))}
      </div>
    </>
  )
}

export function MainForm({ main, fixed, busy, onDone }: { main: MainNode; fixed: boolean; busy: boolean; onDone: () => void }) {
  const [draft, setDraft] = useState(main)
  const change = (patch: Partial<MainNode>) => setDraft((before) => ({ ...before, ...patch }))
  const save = useSend(() => send('PUT', 'main', draft), ['main', 'servers', 'admin'])
  const problems = fieldsOf(save.error)
  return (
    <form
      noValidate
      className="grid grid-cols-1 gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate(undefined, {
          onSuccess: () => {
            notify(t`Node gespeichert`, draft.name)
            onDone()
          },
          onError: complainOutsideFields,
        })
      }}
    >
      <Field label={t`Name`} error={problems.name}>
        {(id) => <Input id={id} value={draft.name} onChange={(event) => change({ name: event.target.value })} />}
      </Field>
      <div className="flex items-center justify-between gap-6 text-sm">
        <span>
          <span className="font-medium">{t`Minecraft-Server auf diesem Rechner`}</span>
          <span className="block text-xs text-faint">
            {fixed
              ? t`In der .env mit PANEL_ONLY=1 ausgeschaltet.`
              : busy
                ? t`Hier liegen noch Server. Erst wenn sie umgezogen sind, kannst du das ausschalten.`
                : t`Ausgeschaltet läuft hier nur das Panel, und Docker wird nicht gebraucht.`}
          </span>
        </span>
        <Switch
          label={t`Minecraft-Server auf diesem Rechner`}
          checked={!draft.alone}
          disabled={fixed || (busy && !draft.alone)}
          onChange={(on) => change({ alone: !on })}
        />
      </div>
      {draft.alone ? (
        <Field label={t`Standort`} hint={t`Steht neben dem Namen.`} error={problems.place}>
          {(id) => (
            <Input id={id} value={draft.place} placeholder={t`Zu Hause`} onChange={(event) => change({ place: event.target.value })} />
          )}
        </Field>
      ) : (
        <SpaceFields draft={draft} problems={problems} onChange={change} />
      )}
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>
          {t`Speichern`}
        </Button>
      </div>
    </form>
  )
}

export interface SetUp {
  id: string
  secret: string
  port: number
}

export function NodeForm({
  node,
  onDone,
  short = false,
  children,
}: {
  node: NodeInfo | null
  onDone: (made: SetUp | null) => void
  short?: boolean
  children?: ReactNode
}) {
  const [draft, setDraft] = useState({
    name: node?.name ?? '',
    address: node?.address ?? '',
    port: String(node?.port ?? PORT),
    players: node?.players ?? '',
    place: node?.place ?? '',
    open: node?.open ?? true,
    paused: node?.paused ?? false,
    cap: node?.cap ?? 0,
  })
  const change = (patch: Partial<typeof draft>) => setDraft((before) => ({ ...before, ...patch }))
  const save = useSend(
    () => send<{ id: string; secret: string }>(node ? 'PUT' : 'POST', node ? `nodes/${node.id}` : 'nodes', draft),
    ['nodes', 'servers', 'admin'],
  )
  const problems = fieldsOf(save.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: ({ id, secret }) => {
        if (node) notify(t`Node gespeichert`, draft.name)
        onDone(node ? null : { id, secret, port: Number(draft.port) })
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      <Field label={t`Name`} error={problems.name}>
        {(id) => (
          <Input
            id={id}
            value={draft.name}
            aria-invalid={Boolean(problems.name)}
            onChange={(event) => change({ name: event.target.value })}
          />
        )}
      </Field>
      <div className="grid grid-cols-[1fr_7rem] gap-4">
        <Field label={t`Adresse`} error={problems.address}>
          {(id) => (
            <Input
              id={id}
              value={draft.address}
              placeholder="node.example.com"
              aria-invalid={Boolean(problems.address)}
              onChange={(event) => change({ address: event.target.value })}
              className="font-mono text-xs"
            />
          )}
        </Field>
        <Field label={t`Port`} error={problems.port}>
          {(id) => (
            <Input
              id={id}
              inputMode="numeric"
              value={draft.port}
              aria-invalid={Boolean(problems.port)}
              onChange={(event) => change({ port: event.target.value.replace(/\D/g, '') })}
              className="num"
            />
          )}
        </Field>
      </div>
      <Field label={t`Adresse für Spieler`} hint={t`Leer lassen, wenn es dieselbe ist.`} error={problems.players}>
        {(id) => (
          <Input
            id={id}
            value={draft.players}
            placeholder="mc.example.com"
            aria-invalid={Boolean(problems.players)}
            onChange={(event) => change({ players: event.target.value })}
            className="font-mono text-xs"
          />
        )}
      </Field>
      {!short && <SpaceFields draft={draft} problems={problems} onChange={change} />}
      <div className={cx('flex gap-2', !short && 'justify-end')}>
        <Button type="submit" look="solid" busy={save.isPending}>
          {node ? t`Speichern` : t`Weiter`}
        </Button>
        {children}
      </div>
    </form>
  )
}

function Snippet({ title, text }: { title: string; text: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-4">
        <span>{title}</span>
        <CopyButton text={text} />
      </div>
      <Raw className="mt-2 max-h-40 overflow-auto rounded-md border border-line p-3">{text}</Raw>
    </div>
  )
}

type Way = 'linux' | 'windows' | 'hand'
const WAYS: { value: Way; label: string }[] = [
  { value: 'linux', label: 'Linux' },
  { value: 'windows', label: 'Windows' },
  { value: 'hand', label: t`Von Hand` },
]
const NEARBY = /^https?:\/\/(?:localhost|127\.|\[?::1)/

export function SetUpSteps({ setUp: { secret, port } }: { setUp: SetUp }) {
  const [way, setWay] = useState<Way>('linux')
  const [from, setFrom] = useState<string>(location.origin)
  const place = from.replace(/\/+$/, '')
  const lost = NEARBY.test(place)
  return (
    <>
      <div>
        <Choice label={t`Der andere Rechner`} value={way} options={WAYS} onChange={setWay} />
      </div>
      {way !== 'hand' && (
        <Field
          label={t`Adresse dieses Panels`}
          error={
            lost ? t`Unter dieser Adresse findet der andere Rechner das Panel nicht. Trag die ein, unter der es im Netz steht.` : undefined
          }
          hint={t`Von hier holt sich der Node das Programm, in derselben Version.`}
        >
          {(id) => (
            <Input
              id={id}
              value={from}
              aria-invalid={lost}
              placeholder="https://panel.example.com"
              onChange={(event) => setFrom(event.target.value.trim())}
              className="font-mono text-xs"
            />
          )}
        </Field>
      )}
      {way === 'linux' && (
        <Snippet
          title={t`Führ das auf dem anderen Rechner aus`}
          text={`curl -fsSL ${place}/install.sh | sudo bash -s -- --node ${secret} --port ${port} --from ${place}`}
        />
      )}
      {way === 'windows' && (
        <Snippet
          title={t`Führ das dort in PowerShell aus, Docker Desktop muss laufen`}
          text={`& ([scriptblock]::Create((irm ${place}/install.ps1))) -Node ${secret} -Port ${port} -From ${place}`}
        />
      )}
      {way === 'hand' && (
        <>
          <Snippet
            title={t`Kopier den Ordner von Headland auf den Rechner und führ darin aus`}
            text={`sudo bash install.sh --node ${secret} --port ${port}`}
          />
          <Snippet
            title={t`Oder leg darin eine .env an und starte mit: docker compose up -d --build`}
            text={`NODE_KEY=${secret}\nAPP_BIND=0.0.0.0\nAPP_PORT=${port}\nSFTP_BIND=127.0.0.1`}
          />
        </>
      )}
    </>
  )
}

export const Contact = ({ node }: { node: NodeInfo | undefined }) =>
  node?.up ? (
    <StatusMark tone="ok" title={t`Verbunden`} />
  ) : (
    <StatusMark tone="wait" title={t`Wartet auf den ersten Kontakt`} className="whitespace-normal" />
  )

export function SetUpDialog({ setUp, nodes, onClose }: { setUp: SetUp | null; nodes: NodeInfo[]; onClose: () => void }) {
  const node = nodes.find(({ id }) => id === setUp?.id)
  return (
    <Dialog open={setUp !== null} onClose={onClose} title={t`Node einrichten`} width="max-w-xl">
      {setUp && (
        <div className="grid grid-cols-1 gap-5 text-sm">
          <p className="text-soft">{t`Den Schlüssel siehst du nur jetzt. Er steckt im Befehl und gehört auf den anderen Rechner.`}</p>
          <SetUpSteps setUp={setUp} />
          <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
            <Contact node={node} />
            <Button look={node?.up ? 'solid' : 'line'} onClick={onClose}>
              {t`Fertig`}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  )
}

export function MachineState({ row }: { row: Machine }) {
  const { node, current: version } = row
  if (row.alone) return <StatusMark tone="ok" title={t`Nur das Panel`} />
  if (row.paused) return <StatusMark tone="wait" title={t`In Wartung`} />
  if (!node && row.host?.problem) return <StatusMark tone="fail" title={say(row.host.problem)} className="whitespace-normal" />
  if (!node) return <StatusMark tone="ok" title={t`Läuft`} />
  if (!node.up)
    return <StatusMark tone={node.problem ? 'fail' : 'wait'} title={say(node.problem) || t`Verbindet sich`} className="whitespace-normal" />
  if (row.host?.problem) return <StatusMark tone="fail" title={say(row.host.problem)} className="whitespace-normal" />
  if (node.version !== version)
    return <StatusMark tone="wait" title={t`Hat Version ${node.version ?? '?'}, hier läuft ${version}`} className="whitespace-normal" />
  return <StatusMark tone="ok" title={t`Verbunden`} />
}

const known = (days: HostDay[]) => days.flatMap(({ share }) => (share === null ? [] : [share]))
export const uptimeOf = (days: HostDay[]) => {
  const shares = known(days)
  return shares.length > 0 ? shares.reduce((sum, share) => sum + share, 0) / shares.length : null
}

const barOf = (share: number | null) => (share === null ? 'bg-line' : share > 0.995 ? 'bg-good' : share > 0.9 ? 'bg-wait' : 'bg-fail')

export function UptimeStrip({ days, tall = false }: { days: HostDay[]; tall?: boolean }) {
  const all = uptimeOf(days)
  return (
    <span
      role="img"
      aria-label={all === null ? t`Noch keine Messwerte` : t`In 30 Tagen zu ${percent(all)} erreichbar`}
      className={cx('flex items-stretch gap-0.5', tall ? 'h-8' : 'h-4 w-36')}
    >
      {days.map(({ day, share }) => (
        <span
          key={day}
          title={share === null ? t`${date(day)}: keine Messwerte` : t`${date(day)}: ${percent(share)}`}
          className={cx('flex-1 rounded-[1px]', barOf(share))}
        />
      ))}
    </span>
  )
}

export function MachineTable({ rows, days }: { rows: Machine[]; days: AdminOverview['days'] | undefined }) {
  const navigate = useNavigate()
  const share = (used: number, all: number, label: string) => (
    <span className="grid justify-items-end gap-1.5">
      <span>{percent(used / all)}</span>
      <Meter label={label} share={used / all} tone={used > all * 0.9 ? 'wait' : 'ok'} className="w-16" />
    </span>
  )
  return (
    <Table
      label={t`Nodes`}
      rows={rows}
      id={({ id }) => id}
      onOpen={({ id }) => void navigate({ to: `/verwaltung/nodes/${id}` })}
      columns={[
        {
          key: 'name',
          title: t`Name`,
          render: (row) => (
            <span className="grid">
              <span className="font-medium">{row.name}</span>
              <span className="truncate text-xs text-faint">{row.place || row.address || t`Hier läuft Headland`}</span>
            </span>
          ),
          cell: 'max-w-64',
        },
        { key: 'state', title: t`Zustand`, render: (row) => <MachineState row={row} /> },
        { key: 'servers', title: t`Server¦mehrere`, align: 'right', render: (row) => count(row.servers), className: '@max-[34rem]:hidden' },
        {
          key: 'cpu',
          title: 'CPU',
          align: 'right',
          render: ({ host }) => (host && host.cpu !== null ? share(host.cpu, 1, 'CPU') : '–'),
          className: '@max-[40rem]:hidden',
        },
        {
          key: 'memory',
          title: 'RAM',
          align: 'right',
          render: ({ host }) => (host ? share(host.used, host.memory, 'RAM') : '–'),
          className: '@max-[46rem]:hidden',
        },
        {
          key: 'disk',
          title: t`Platz`,
          align: 'right',
          render: ({ host }) => (host ? share(host.diskUsed, host.disk, t`Speicherplatz`) : '–'),
          className: '@max-[52rem]:hidden',
        },
        {
          key: 'days',
          title: t`30 Tage`,
          align: 'right',
          render: ({ id }) => {
            const list = days?.[id === MAIN ? '' : id]
            return list ? (
              <span className="inline-flex align-middle">
                <UptimeStrip days={list} />
              </span>
            ) : (
              '–'
            )
          },
          className: '@max-[64rem]:hidden',
        },
      ]}
    />
  )
}
