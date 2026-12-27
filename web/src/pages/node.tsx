import { useNavigate, useParams } from '@tanstack/react-router'
import { MoreHorizontal, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { HostPast, Server } from '@shared/types.ts'
import {
  MachineState,
  MainForm,
  NodeForm,
  SetUpDialog,
  UptimeStrip,
  uptimeOf,
  useMachines,
  type Machine,
  type SetUp,
} from '../app/machines.tsx'
import { MAIN } from '../app/nodes.ts'
import { Only } from '../app/session.tsx'
import { LineChart } from '../charts/lines.tsx'
import { SERIES, TONES } from '../charts/tones.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { bytes, count, duration, percent, plural } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { useFilters } from '../lib/search.ts'
import { SOFTWARE_NAME, STATE } from '../lib/words.ts'
import { Button, Choice } from '../ui/controls.tsx'
import { Columns, Empty, Facts, Figure, Figures, Loaded, Notice, Page, Section } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, Confirm, Dialog, Menu, notify } from '../ui/overlay.tsx'
import { Table } from '../ui/table.tsx'

const RANGES = [
  { value: '1', label: t`1 Std.` },
  { value: '24', label: t`24 Std.` },
  { value: '168', label: t`7 Tage` },
  { value: '720', label: t`30 Tage` },
]

function Past({ machine }: { machine: Machine }) {
  const [search, setFilters] = useFilters()
  const range = RANGES.some(({ value }) => value === search.range) ? search.range! : '24'
  const past = useApi<HostPast>(`nodes/${machine.id}/past`, { hours: range }, true, 60_000)
  return (
    <>
      <Section
        title={t`Auslastung`}
        actions={
          <Choice
            label={t`Zeitraum`}
            value={range}
            options={RANGES}
            onChange={(next) => setFilters({ range: next === '24' ? '' : next })}
          />
        }
      >
        <Loaded query={past}>
          {({ samples }) =>
            samples.length > 1 ? (
              <Columns className="gap-y-8">
                <LineChart
                  label="CPU"
                  rows={samples}
                  top={1}
                  lines={[{ key: 'cpu', label: 'CPU', color: TONES.bright, format: percent }]}
                />
                <LineChart
                  label={t`Arbeitsspeicher`}
                  rows={samples}
                  lines={[
                    { key: 'used', label: t`Belegt`, color: TONES.bright, format: bytes },
                    { key: 'reserved', label: t`An laufende Server vergeben`, color: SERIES[1], format: bytes },
                  ]}
                />
              </Columns>
            ) : (
              <Empty title={t`Noch keine Messwerte`}>{t`Headland misst jede Minute. Gleich siehst du hier den Verlauf.`}</Empty>
            )
          }
        </Loaded>
      </Section>
      {past.data && (
        <Section title={t`Erreichbar`} note={uptimeOf(past.data.days) !== null && percent(uptimeOf(past.data.days)!)}>
          <UptimeStrip days={past.data.days} tall />
          <div className="mt-2 flex justify-between text-xs text-faint">
            <span>{t`Vor 30 Tagen`}</span>
            <span>{t`Heute`}</span>
          </div>
        </Section>
      )}
    </>
  )
}

function NodeView({ machine }: { machine: Machine }) {
  const navigate = useNavigate()
  const { host, node } = machine
  const servers = (useApi<Server[]>('servers').data ?? []).filter((server) => (server.node?.id ?? MAIN) === machine.id)
  const [editing, setEditing] = useState(false)
  const [setUp, setSetUp] = useState<SetUp | null>(null)
  const [leaving, setLeaving] = useState(false)
  const remove = useSend(() => send('DELETE', `nodes/${machine.id}`), ['nodes', 'servers', 'overview', 'admin'])
  const renew = useSend(() => send<{ id: string; secret: string }>('POST', `nodes/${machine.id}/key`), ['nodes'])
  return (
    <Page
      title={machine.name}
      back={{ to: '/verwaltung/nodes', label: t`Nodes` }}
      mark={<MachineState row={machine} />}
      actions={
        <>
          <Button icon={<Pencil size={14} />} onClick={() => setEditing(true)}>
            {t`Bearbeiten`}
          </Button>
          {node && (
            <Menu
              label={t`Mehr`}
              trigger={<Button look="quiet" aria-label={t`Mehr`} icon={<MoreHorizontal size={16} />} />}
              items={[
                {
                  label: t`Neuer Schlüssel`,
                  icon: <RefreshCw size={14} />,
                  onPick: () =>
                    renew.mutate(undefined, {
                      onSuccess: ({ id, secret }) => setSetUp({ id, secret, port: node.port }),
                      onError: complain,
                    }),
                },
                null,
                { label: t`Entfernen`, icon: <Trash2 size={14} />, onPick: () => setLeaving(true), danger: true },
              ]}
            />
          )}
        </>
      }
    >
      {host?.problem && (
        <Notice tone="fail" title={t`Docker ist nicht erreichbar`}>
          {say(host.problem)}
        </Notice>
      )}
      {host && (
        <Section>
          <Figures>
            <Figure label="CPU" value={host.cpu === null ? '–' : percent(host.cpu)} note={plural(host.cpus, t`Kern`, t`Kerne`)} />
            <Figure
              label={t`Arbeitsspeicher`}
              value={bytes(host.used)}
              note={t`von ${bytes(host.memory)}`}
              tone={host.used > host.memory * 0.95 ? 'wait' : undefined}
            />
            {!machine.alone && (
              <Figure
                label={t`An Server vergeben`}
                value={bytes(machine.promised * 1024 ** 2)}
                note={t`von ${bytes(machine.cap ? machine.cap * 1024 ** 2 : host.memory)}, ${bytes(host.reserved)} laufen gerade`}
              />
            )}
            <Figure
              label={t`Freier Speicherplatz`}
              value={bytes(host.disk - host.diskUsed)}
              note={t`von ${bytes(host.disk)}`}
              tone={host.diskUsed > host.disk * 0.9 ? 'fail' : undefined}
            />
          </Figures>
        </Section>
      )}
      <Past machine={machine} />
      {!machine.alone && (
        <Section title={t`Server¦mehrere`} note={count(servers.length)}>
          {servers.length > 0 ? (
            <Table
              label={t`Server¦mehrere`}
              rows={servers}
              id={({ id }) => id}
              onOpen={({ id }) => void navigate({ to: `/server/${id}` })}
              columns={[
                { key: 'name', title: t`Name`, sort: (row) => row.name, render: (row) => <span className="font-medium">{row.name}</span> },
                { key: 'state', title: t`Zustand`, render: (row) => <StatusMark {...STATE[row.state]} /> },
                {
                  key: 'software',
                  title: t`Software`,
                  render: (row) => `${SOFTWARE_NAME[row.software]} ${row.version}`,
                  cell: 'text-soft',
                  className: '@max-[36rem]:hidden',
                },
                {
                  key: 'memory',
                  title: 'RAM',
                  align: 'right',
                  sort: (row) => row.memory,
                  render: (row) =>
                    row.used === null ? bytes(row.memory * 1024 ** 2) : t`${bytes(row.used)} von ${bytes(row.memory * 1024 ** 2)}`,
                  cell: 'text-soft whitespace-nowrap',
                },
              ]}
            />
          ) : (
            <Empty
              title={t`Hier läuft noch kein Server`}
            >{t`Beim Anlegen wählst du diesen Rechner aus, oder du ziehst einen Server um.`}</Empty>
          )}
        </Section>
      )}
      <Section title={t`Angaben`}>
        <Facts
          items={[
            [t`Standort`, machine.place || '–'],
            ...(node ? ([[t`Adresse`, `${node.address}:${node.port}`]] as [string, string][]) : []),
            ...(machine.alone ? [] : ([[t`Neue Server`, machine.open ? t`Ja` : t`Nein`]] as [string, string][])),
            ...(node ? ([[t`Version`, node.version ?? '–']] as [string, string][]) : []),
            ...(host
              ? ([
                  ...(machine.alone ? [] : [['Docker', host.docker ?? '–']]),
                  [t`System`, host.system],
                  [t`Läuft seit`, duration(host.uptime)],
                ] as [string, string][])
              : []),
          ]}
        />
      </Section>
      <Dialog open={editing} onClose={() => setEditing(false)} title={t`${machine.name} bearbeiten`}>
        {editing &&
          (node ? (
            <NodeForm node={node} onDone={() => setEditing(false)} />
          ) : (
            <MainForm
              fixed={machine.fixed}
              busy={servers.length > 0}
              main={{
                name: machine.name,
                place: machine.place,
                open: machine.open,
                paused: machine.paused,
                cap: machine.cap,
                alone: machine.alone,
              }}
              onDone={() => setEditing(false)}
            />
          ))}
      </Dialog>
      <SetUpDialog setUp={setUp} nodes={node ? [node] : []} onClose={() => setSetUp(null)} />
      <Confirm
        asked={leaving}
        onClose={() => setLeaving(false)}
        title={t`${machine.name} entfernen?`}
        text={t`Die Server bleiben auf dem Rechner und laufen weiter, Headland zeigt sie nur nicht mehr. Rechte daran gehen verloren.`}
        action={t`Entfernen`}
        onConfirm={() =>
          remove.mutateAsync().then(() => {
            notify(t`Node entfernt`, machine.name)
            void navigate({ to: '/verwaltung/nodes' })
          }, complain)
        }
      />
    </Page>
  )
}

function NodeById() {
  const { node } = useParams({ strict: false }) as { node: string }
  const machines = useMachines()
  const machine = machines.data?.find(({ id }) => id === node)
  if (machine) return <NodeView machine={machine} />
  return (
    <Page title={t`Node`} back={{ to: '/verwaltung/nodes', label: t`Nodes` }}>
      <Loaded query={machines}>{() => <Empty title={t`Diesen Node gibt es nicht mehr`} />}</Loaded>
    </Page>
  )
}

export const NodePage = () => (
  <Only right="nodes" title={t`Node`}>
    <NodeById />
  </Only>
)
