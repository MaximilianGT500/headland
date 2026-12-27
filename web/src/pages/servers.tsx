import { useNavigate } from '@tanstack/react-router'
import { Megaphone, Play, Plus, Square } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { may } from '@shared/rights.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { PowerAction, Server } from '@shared/types.ts'
import { isUp, PowerIcon } from '../app/power.tsx'
import { Homeless } from '../app/machines.tsx'
import { canCreate } from '../app/nav.ts'
import { useHomeless, useMainName } from '../app/nodes.ts'
import { useMe } from '../app/session.tsx'
import { fieldsOf, pictureOf, send, useApi, useSend } from '../lib/api.ts'
import { bytes, decimal, gigabytes, percent, plural } from '../lib/format.ts'
import { useFilters } from '../lib/search.ts'
import { say, t } from '../lib/i18n.ts'
import { sayState, SOFTWARE_NAME, STATE } from '../lib/words.ts'
import { Button, Field, Input, SearchField, Select } from '../ui/controls.tsx'
import { Empty, Loaded, Page, Section } from '../ui/layout.tsx'
import { Meter, Picture, StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Dialog, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'
import { rateOf, tickTone } from './console.tsx'

const MainName = () => useMainName()

const COLUMNS: Column<Server>[] = [
  {
    key: 'name',
    title: t`Name`,
    sort: (row) => row.name,
    render: (row) => (
      <span className="flex items-center gap-3">
        <Picture src={pictureOf(`servers/${row.id}/icon`)} name={row.name} size={28} />
        <span className="min-w-0">
          <span className="block truncate font-medium">{row.name}</span>
          <span className="block truncate text-xs text-faint">
            {row.task ? say(row.task) : `${row.pack ? `${row.pack}, ` : ''}${SOFTWARE_NAME[row.software]} ${row.version}`}
          </span>
        </span>
      </span>
    ),
    cell: '@max-[44rem]:w-full @max-[44rem]:max-w-0',
  },
  {
    key: 'state',
    title: t`Zustand`,
    sort: (row) => sayState(row.state),
    render: (row) => <StatusMark {...STATE[row.state]} />,
  },
  {
    key: 'node',
    title: t`Node`,
    sort: (row) => row.node?.name ?? '',
    render: (row) => row.node?.name ?? <MainName />,
    cell: 'text-soft',
    className: '@max-[60rem]:hidden',
  },
  {
    key: 'players',
    title: t`Spieler`,
    align: 'right',
    sort: (row) => row.online.length,
    render: (row) => (isUp(row) ? t`${row.online.length} von ${row.slots}` : '–'),
    className: '@max-[36rem]:hidden',
  },
  {
    key: 'tick',
    title: 'TPS',
    align: 'right',
    sort: (row) => row.tick,
    render: (row) =>
      row.tick === null ? (
        '–'
      ) : (
        <span className={tickTone(row.tick) === 'fail' ? 'text-fail' : tickTone(row.tick) === 'wait' ? 'text-wait' : ''}>
          {decimal(rateOf(row.tick))}
        </span>
      ),
    className: '@max-[52rem]:hidden',
  },
  {
    key: 'cpu',
    title: 'CPU',
    align: 'right',
    sort: (row) => row.cpu,
    render: (row) => (row.cpu === null ? '–' : percent(row.cpu / 100)),
    className: '@max-[60rem]:hidden',
  },
  {
    key: 'used',
    title: 'RAM',
    align: 'right',
    sort: (row) => row.used ?? 0,
    render: (row) => (
      <span className="inline-grid w-28 gap-1.5">
        <span>
          {row.used === null ? (
            <span className="text-faint">{gigabytes(row.memory)}</span>
          ) : (
            t`${bytes(row.used)} von ${gigabytes(row.memory)}`
          )}
        </span>
        <Meter label={t`Arbeitsspeicher`} share={(row.used ?? 0) / (row.memory * 1024 * 1024)} />
      </span>
    ),
    className: '@max-[46rem]:hidden',
  },
  {
    key: 'port',
    title: t`Port`,
    align: 'right',
    sort: (row) => row.port,
    render: (row) => (row.proxy ? t`Proxy` : row.port),
    cell: 'text-soft',
    className: '@max-[68rem]:hidden',
  },
  { key: 'power', title: '', align: 'right', render: (row) => <PowerIcon server={row} />, cell: 'w-10' },
]

function SayAll({ open, onClose, ids }: { open: boolean; onClose: () => void; ids: string[] }) {
  const [text, setText] = useState('')
  const say = useSend(() => send<{ count: number }>('POST', 'say', { text, servers: ids }), [])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    say.mutate(undefined, {
      onSuccess: ({ count }) => {
        setText('')
        onClose()
        notify(t`Nachricht geschickt`, t`Sie ging an ${plural(count, t`Server`, t`Server¦mehrere`)}.`)
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <Dialog open={open} onClose={onClose} title={t`Spielern schreiben`}>
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
        <Field
          label={t`Nachricht`}
          error={fieldsOf(say.error).text ?? null}
          hint={
            ids.length > 0
              ? t`Sie geht an ${plural(ids.length, t`ausgewählten Server`, t`ausgewählte Server`)}.`
              : t`Sie geht an alle laufenden Server.`
          }
        >
          {(id) => <Input id={id} value={text} onChange={(event) => setText(event.target.value)} />}
        </Field>
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={say.isPending}>
            {t`Schicken`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function ServersPage() {
  const me = useMe()
  const navigate = useNavigate()
  const [search, setFilters] = useFilters()
  const [chosen, setChosen] = useState(new Set<string>())
  const [saying, setSaying] = useState(false)
  const servers = useApi<Server[]>('servers')
  const homeless = useHomeless()
  const bulk = useSend(
    async ({ action, ids }: { action: PowerAction; ids: string[] }) => {
      const results = await Promise.allSettled(ids.map((id) => send('POST', `servers/${id}/power`, { action })))
      const failed = results.find((result) => result.status === 'rejected')
      if (failed) throw failed.reason as Error
      return { ok: true }
    },
    ['servers'],
  )
  const create = () => void navigate({ to: '/server/neu' })
  const groups = [...new Set((servers.data ?? []).flatMap(({ group }) => group ?? []))].sort((a, b) => a.localeCompare(b, 'de'))
  const wanted = (search.q ?? '').toLowerCase()
  const run = (action: PowerAction, list: Server[]) =>
    bulk.mutate(
      {
        action,
        ids: list
          .filter((server) => may(server, 'power') && server.held !== 'locked' && (action === 'start' ? !isUp(server) : isUp(server)))
          .map(({ id }) => id),
      },
      { onSuccess: () => setChosen(new Set()), onError: complain },
    )

  return (
    <Page
      title={t`Server¦mehrere`}
      actions={
        canCreate(me) && (
          <Button look="solid" icon={<Plus size={14} />} onClick={create}>
            {t`Server anlegen`}
          </Button>
        )
      }
    >
      <Loaded query={servers}>
        {(all) => {
          if (all.length === 0 && homeless) return <Homeless />
          if (all.length === 0)
            return (
              <Empty title={t`Noch kein Server`} action={canCreate(me) && <Button onClick={create}>{t`Server anlegen`}</Button>}>
                {t`Nimm Paper für Plugins, Fabric für Mods oder gleich ein fertiges Modpack.`}
              </Empty>
            )
          const rows = all.filter(
            (server) =>
              (!search.group || server.group === search.group) &&
              `${server.name} ${SOFTWARE_NAME[server.software]} ${server.version} ${server.pack ?? ''} ${server.online.join(' ')}`
                .toLowerCase()
                .includes(wanted),
          )
          const targets = chosen.size > 0 ? rows.filter(({ id }) => chosen.has(id)) : rows
          const sections = groups.length > 0 && !search.group ? [...groups, null] : [undefined]
          return (
            <>
              <div className="flex flex-wrap gap-2 pb-5">
                <SearchField
                  value={search.q ?? ''}
                  onChange={(q) => setFilters({ q })}
                  placeholder={t`Server, Version oder Spieler`}
                  className="w-full sm:w-72"
                />
                {groups.length > 0 && (
                  <Select
                    label={t`Gruppe`}
                    value={search.group ?? ''}
                    options={[{ value: '', label: t`Jede Gruppe` }, ...groups.map((group) => ({ value: group, label: group }))]}
                    onChange={(group) => setFilters({ group })}
                    className="min-w-36"
                  />
                )}
                <div className="flex flex-wrap gap-2 sm:ml-auto">
                  <Button
                    icon={<Megaphone size={14} />}
                    onClick={() => setSaying(true)}
                    disabled={!targets.some(({ state }) => state === 'running')}
                  >
                    {t`Schreiben`}
                  </Button>
                  <Button
                    icon={<Play size={14} />}
                    busy={bulk.isPending}
                    disabled={targets.every(isUp)}
                    onClick={() => run('start', targets)}
                  >
                    {chosen.size > 0 ? t`Starten` : t`Alle starten`}
                  </Button>
                  <Button
                    icon={<Square size={14} />}
                    busy={bulk.isPending}
                    disabled={!targets.some(isUp)}
                    onClick={() => run('stop', targets)}
                  >
                    {chosen.size > 0 ? t`Stoppen` : t`Alle stoppen`}
                  </Button>
                </div>
              </div>
              {rows.length === 0 && (
                <Empty
                  title={t`Dazu gibt es keinen Server`}
                  action={<Button onClick={() => setFilters({ q: '', group: '' })}>{t`Filter leeren`}</Button>}
                >
                  {t`Probier einen anderen Namen.`}
                </Empty>
              )}
              {sections.map((group) => {
                const list = group === undefined ? rows : rows.filter((server) => server.group === group)
                if (list.length === 0) return null
                const table = (
                  <Table
                    label={group ?? t`Server¦mehrere`}
                    rows={list}
                    columns={COLUMNS.filter(({ key }) => key !== 'node' || all.some(({ node }) => node))}
                    id={(row) => row.id}
                    onOpen={(row) => void navigate({ to: `/server/${row.id}` })}
                    selection={{
                      ids: chosen,
                      onChange: (ids) =>
                        setChosen(
                          group === undefined
                            ? ids
                            : new Set([
                                ...[...chosen].filter((id) => !list.some((row) => row.id === id)),
                                ...[...ids].filter((id) => list.some((row) => row.id === id)),
                              ]),
                        ),
                    }}
                  />
                )
                return group === undefined ? (
                  <div key="alle">{table}</div>
                ) : (
                  <Section
                    key={group ?? 'ohne'}
                    title={group ?? t`Ohne Gruppe`}
                    note={t`${list.filter(isUp).length} von ${list.length} an`}
                  >
                    {table}
                  </Section>
                )
              })}
            </>
          )
        }}
      </Loaded>
      <SayAll open={saying} onClose={() => setSaying(false)} ids={[...chosen]} />
    </Page>
  )
}
