import { Link } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import type { AdminOverview, AuditEntry, Check, Server } from '@shared/types.ts'
import { MachineTable, NodeForm, SetUpDialog, useMachines, type SetUp } from '../app/machines.tsx'
import { has } from '../app/nav.ts'
import { useNodes } from '../app/nodes.ts'
import { Only, useMe } from '../app/session.tsx'
import { useApi, usePages } from '../lib/api.ts'
import { ago, bytes, count, percent, plural } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { Button } from '../ui/controls.tsx'
import { Empty, Figure, Figures, Loaded, Notice, Page, Section } from '../ui/layout.tsx'
import { Dialog } from '../ui/overlay.tsx'
import { Table } from '../ui/table.tsx'

export function headline(checks: Check[]): string {
  const broken = checks.filter(({ tone }) => tone === 'fail').length
  const open = checks.filter(({ tone }) => tone === 'wait').length
  if (broken > 0) return plural(broken, t`Sache klemmt.`, t`Sachen klemmen.`)
  if (open > 0) return plural(open, t`Sache solltest du dir ansehen.`, t`Sachen solltest du dir ansehen.`)
  return t`Alles in Ordnung.`
}

function Checks({ checks, news }: { checks: Check[]; news: AdminOverview['news'] }) {
  if (checks.length === 0) return null
  return (
    <div className="pb-6">
      {checks.map(({ key, id, tone, title, text, to }) => (
        <Notice
          key={key}
          tone={tone}
          title={say(title)}
          action={
            to ? (
              <Link to={to} className="text-sm text-soft underline underline-offset-4 hover:text-ink">
                {t`Ansehen`}
              </Link>
            ) : (
              id === 'update' &&
              news && (
                <a
                  href={news.page}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm text-soft underline underline-offset-4 hover:text-ink"
                >
                  {t`Was ist neu?`}
                </a>
              )
            )
          }
        >
          {text && say(text)}
        </Notice>
      ))}
    </div>
  )
}

function Machines({ days }: { days: AdminOverview['days'] }) {
  const machines = useMachines()
  const nodes = useNodes()
  const [adding, setAdding] = useState(false)
  const [setUp, setSetUp] = useState<SetUp | null>(null)
  return (
    <Section
      title={t`Nodes`}
      actions={
        <Button look="solid" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
          {t`Node hinzufügen`}
        </Button>
      }
    >
      <Loaded query={machines}>{(rows) => <MachineTable rows={rows} days={days} />}</Loaded>
      <Dialog open={adding} onClose={() => setAdding(false)} title={t`Node hinzufügen`}>
        {adding && (
          <NodeForm
            node={null}
            onDone={(made) => {
              setAdding(false)
              setSetUp(made)
            }}
          />
        )}
      </Dialog>
      <SetUpDialog setUp={setUp} nodes={nodes.data ?? []} onClose={() => setSetUp(null)} />
    </Section>
  )
}

function Changes() {
  const entries = usePages<AuditEntry>('audit')
  return (
    <Section
      title={t`Zuletzt geändert`}
      actions={
        <Link to="/verwaltung/protokoll" className="text-sm text-soft underline underline-offset-4 hover:text-ink">
          {t`Ganzes Protokoll`}
        </Link>
      }
    >
      <Loaded query={entries}>
        {(rows) =>
          rows.length > 0 ? (
            <Table
              label={t`Zuletzt geändert`}
              rows={rows.slice(0, 8)}
              id={({ id }) => String(id)}
              dense
              columns={[
                { key: 'user', title: t`Wer`, render: (row) => row.user, cell: 'w-32', className: '@max-[34rem]:hidden' },
                {
                  key: 'what',
                  title: t`Was`,
                  render: (row) => (
                    <>
                      <span className="font-medium">{say(row.action)}</span>
                      {row.detail && <span className="text-soft"> {say(row.detail)}</span>}
                    </>
                  ),
                },
                {
                  key: 'server',
                  title: t`Server`,
                  render: (row) => row.serverName ?? '–',
                  cell: 'text-soft',
                  className: '@max-[40rem]:hidden',
                },
                { key: 'at', title: t`Wann`, align: 'right', render: (row) => ago(row.at), cell: 'text-soft whitespace-nowrap' },
              ]}
            />
          ) : (
            <Empty title={t`Noch steht nichts im Protokoll`} />
          )
        }
      </Loaded>
    </Section>
  )
}

function Situation() {
  const me = useMe()
  const overview = useApi<AdminOverview>('admin', {}, true, 30_000)
  const servers = useApi<Server[]>('servers')
  const machines = useMachines()
  const list = servers.data ?? []
  const hosts = (machines.data ?? []).flatMap(({ host }) => (host ? [host] : []))
  const sum = (of: (host: (typeof hosts)[number]) => number) => hosts.reduce((total, host) => total + of(host), 0)
  const cores = sum(({ cpus }) => cpus)
  return (
    <Page title={t`Verwaltung`}>
      <Loaded query={overview}>
        {({ checks, days, people, news }) => (
          <>
            <p className="pb-8 text-lead font-medium tracking-[-0.03em] text-balance">{headline(checks)}</p>
            <Checks checks={checks} news={news} />
            <Section>
              <Figures>
                <Figure
                  label={t`Server¦mehrere`}
                  value={count(list.filter(({ state }) => state === 'running').length)}
                  note={t`von ${list.length} laufen gerade`}
                />
                <Figure
                  label={t`Spieler online`}
                  value={count(new Set(list.flatMap(({ online }) => online)).size)}
                  note={t`auf allen Servern`}
                />
                <Figure
                  label={t`Personen`}
                  value={count(people.all)}
                  note={
                    people.blocked > 0 ? t`${people.week} diese Woche da, ${people.blocked} gesperrt` : t`${people.week} diese Woche da`
                  }
                />
                {hosts.length > 0 && (
                  <>
                    <Figure
                      label="CPU"
                      value={percent(sum(({ cpu, cpus }) => (cpu ?? 0) * cpus) / cores)}
                      note={plural(cores, t`Kern`, t`Kerne`)}
                    />
                    <Figure
                      label={t`Arbeitsspeicher`}
                      value={bytes(sum(({ used }) => used))}
                      note={t`von ${bytes(sum(({ memory }) => memory))}`}
                    />
                  </>
                )}
              </Figures>
            </Section>
            {has(me, 'nodes') && <Machines days={days} />}
            {has(me, 'audit') && <Changes />}
          </>
        )}
      </Loaded>
    </Page>
  )
}

export const AdminPage = () => (
  <Only right="staff" title={t`Verwaltung`}>
    <Situation />
  </Only>
)
