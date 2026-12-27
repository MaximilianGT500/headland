import { useNavigate } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import type { GameEvent, Host, Overview, Server } from '@shared/types.ts'
import { PowerIcon } from '../app/power.tsx'
import { Homeless } from '../app/machines.tsx'
import { canCreate } from '../app/nav.ts'
import { useHomeless } from '../app/nodes.ts'
import { useMe } from '../app/session.tsx'
import { ColumnChart } from '../charts/columns.tsx'
import { TONES } from '../charts/tones.ts'
import { useApi } from '../lib/api.ts'
import { ago, bytes, count, dateShort, few, percent, plural } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { EVENT, STATE } from '../lib/words.ts'
import { Button } from '../ui/controls.tsx'
import { Columns, Empty, Figure, Figures, Loaded, Notice, Page, Section } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { Table } from '../ui/table.tsx'

export function headline(servers: Server[]): string {
  const crashed = servers.filter(({ state }) => state === 'crashed')
  if (servers.length === 0) return t`Noch kein Server. Leg deinen ersten an.`
  if (crashed.length === 1) return t`${crashed[0]!.name} ist abgestürzt.`
  if (crashed.length > 1) return t`${crashed.length} Server sind abgestürzt.`
  const running = servers.filter(({ state }) => state === 'running')
  const players = new Set(running.flatMap(({ online }) => online)).size
  if (running.length === 0) return servers.some(({ state }) => state === 'starting') ? t`Gleich geht es los.` : t`Alle Server sind aus.`
  const busy = plural(running.length, t`Server läuft`, t`Server laufen`)
  return players === 0 ? t`${busy}, niemand ist online.` : t`${busy}, ${plural(players, t`Spieler ist online`, t`Spieler sind online`)}.`
}

const EVENT_COLUMNS = [
  {
    key: 'what',
    title: t`Was`,
    render: (row: GameEvent & { serverName: string }) => (
      <span>
        <span className="font-medium">{row.player ?? row.serverName}</span>{' '}
        <span className="text-soft">{row.player && row.text ? say(row.text) : EVENT[row.kind]}</span>
      </span>
    ),
  },
  {
    key: 'server',
    title: t`Server`,
    render: (row: GameEvent & { serverName: string }) => row.serverName,
    cell: 'text-soft',
    className: '@max-[26rem]:hidden',
  },
  { key: 'at', title: t`Wann`, align: 'right' as const, render: (row: GameEvent) => ago(row.at), cell: 'text-soft whitespace-nowrap' },
]

const together = (hosts: Host[]): Host => {
  const sum = (of: (host: Host) => number) => hosts.reduce((total, host) => total + of(host), 0)
  return {
    ...hosts[0]!,
    cpus: sum(({ cpus }) => cpus),
    memory: sum(({ memory }) => memory),
    used: sum(({ used }) => used),
    reserved: sum(({ reserved }) => reserved),
    disk: sum(({ disk }) => disk),
    diskUsed: sum(({ diskUsed }) => diskUsed),
  }
}

export function OverviewPage() {
  const me = useMe()
  const navigate = useNavigate()
  const overview = useApi<Overview>('overview', {}, true, 30_000)
  const homeless = useHomeless()
  const live = useApi<Server[]>('servers')
  const create = () => void navigate({ to: '/server/neu' })
  return (
    <Page
      title={t`Übersicht`}
      actions={
        canCreate(me) && (
          <Button look="solid" icon={<Plus size={14} />} onClick={create}>
            {t`Server anlegen`}
          </Button>
        )
      }
    >
      <Loaded query={overview}>
        {(data) => {
          const servers = live.data ?? data.servers
          const host = data.hosts.length > 0 ? together(data.hosts) : null
          const free = host ? host.disk - host.diskUsed : 0
          return (
            <>
              <p className="pb-10 text-lead font-medium tracking-[-0.03em] text-balance">{headline(servers)}</p>
              {host?.problem && (
                <Notice tone="fail" title={t`Docker ist nicht erreichbar`}>
                  {say(host.problem)}
                </Notice>
              )}
              <Section>
                <Figures>
                  <Figure
                    label={t`Spieler online`}
                    value={count(new Set(servers.flatMap(({ online }) => online)).size)}
                    note={t`auf ${plural(servers.length, t`Server`, t`Servern`)}`}
                  />
                  {host && (
                    <>
                      <Figure
                        label={t`Vergebener RAM`}
                        value={bytes(host.reserved)}
                        note={t`von ${bytes(host.memory)}, belegt sind ${percent(host.used / host.memory)}`}
                        tone={host.reserved > host.memory * 0.9 ? 'wait' : undefined}
                      />
                      <Figure
                        label={t`Freier Speicherplatz`}
                        value={bytes(free)}
                        note={t`von ${bytes(host.disk)}`}
                        tone={free < 5 * 1024 ** 3 ? 'fail' : undefined}
                      />
                      <Figure
                        label={t`Prozessorkerne`}
                        value={count(host.cpus)}
                        note={
                          data.hosts.length > 1
                            ? t`auf ${plural(data.hosts.length, t`Rechner`, t`Rechnern`)}`
                            : host.docker
                              ? t`Docker ${host.docker}`
                              : t`Docker antwortet nicht`
                        }
                      />
                    </>
                  )}
                </Figures>
              </Section>
              <Section title={t`Server¦mehrere`}>
                {servers.length > 0 ? (
                  <Table
                    label={t`Server¦mehrere`}
                    rows={servers.slice(0, 8)}
                    id={(row) => row.id}
                    onOpen={(row) => void navigate({ to: `/server/${row.id}` })}
                    columns={[
                      { key: 'name', title: t`Name`, render: (row) => <span className="font-medium">{row.name}</span> },
                      { key: 'state', title: t`Zustand`, render: (row) => <StatusMark {...STATE[row.state]} /> },
                      {
                        key: 'players',
                        title: t`Online`,
                        render: (row) => (row.online.length > 0 ? few(row.online, 4) : '–'),
                        cell: 'text-soft',
                        className: '@max-[40rem]:hidden',
                      },
                      {
                        key: 'used',
                        title: 'RAM',
                        align: 'right',
                        render: (row) => (row.used === null ? '–' : bytes(row.used)),
                        className: 'whitespace-nowrap @max-[34rem]:hidden',
                      },
                      { key: 'power', title: '', align: 'right', render: (row) => <PowerIcon server={row} />, cell: 'w-10 py-1' },
                    ]}
                  />
                ) : homeless ? (
                  <Homeless />
                ) : (
                  <Empty title={t`Noch kein Server`} action={canCreate(me) && <Button onClick={create}>{t`Server anlegen`}</Button>}>
                    {canCreate(me)
                      ? t`Paper, Fabric oder gleich ein Modpack: In zwei Minuten steht er.`
                      : t`Bitte eine Person mit Administratorrechten, dich freizuschalten.`}
                  </Empty>
                )}
              </Section>
              <Columns>
                <Section title={t`Spieler je Tag`} note={t`Letzte 14 Tage`}>
                  <ColumnChart
                    label={t`Spieler je Tag`}
                    rows={data.days}
                    title={(row) => dateShort(row.day)}
                    series={[{ key: 'players', label: t`Verschiedene Spieler`, color: TONES.bright }]}
                    sum={false}
                  />
                </Section>
                <Section title={t`Zuletzt passiert`}>
                  {data.events.length > 0 ? (
                    <Table label={t`Zuletzt passiert`} rows={data.events} id={(row) => String(row.id)} columns={EVENT_COLUMNS} dense />
                  ) : (
                    <Empty title={t`Noch ist nichts passiert`}>{t`Hier stehen Beitritte, Tode, Fortschritte und Abstürze.`}</Empty>
                  )}
                </Section>
              </Columns>
            </>
          )
        }}
      </Loaded>
    </Page>
  )
}
