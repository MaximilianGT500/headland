import { useNavigate } from '@tanstack/react-router'
import { Lock, LockOpen, MoreHorizontal, Play, Square, UserRound } from 'lucide-react'
import { useState } from 'react'
import type { PowerAction, Server, User } from '@shared/types.ts'
import { has } from '../app/nav.ts'
import { MAIN } from '../app/nodes.ts'
import { useMachines } from '../app/machines.tsx'
import { isUp } from '../app/power.tsx'
import { Only, useMe } from '../app/session.tsx'
import { send, useApi, useSend } from '../lib/api.ts'
import { bytes, gigabytes, plural } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { useFilters } from '../lib/search.ts'
import { SOFTWARE_NAME, sayState, STATE } from '../lib/words.ts'
import { Button, SearchField, Select } from '../ui/controls.tsx'
import { Empty, Loaded, Page, Section } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, Dialog, Menu, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'

type Act = PowerAction | 'lock' | 'unlock'
const ALL = 'alle'
const NOBODY = 'niemand'

const run = (id: string, act: Act) =>
  act === 'lock' || act === 'unlock'
    ? send('PUT', `servers/${id}/lock`, { on: act === 'lock' })
    : send('POST', `servers/${id}/power`, { action: act })

function useActs() {
  const act = useSend(
    async ({ ids, act }: { ids: string[]; act: Act }) => {
      const results = await Promise.allSettled(ids.map((id) => run(id, act)))
      const failed = results.filter(({ status }) => status === 'rejected')
      if (failed.length === ids.length) throw (failed[0] as PromiseRejectedResult).reason
      return { done: ids.length - failed.length, failed: failed.length }
    },
    ['servers', 'admin'],
  )
  return {
    busy: act.isPending,
    act: (ids: string[], wish: Act) =>
      act.mutate(
        { ids, act: wish },
        {
          onSuccess: ({ done, failed }) =>
            notify(
              plural(done, t`Server geändert`, t`Server geändert¦mehrere`),
              failed > 0 ? t`Bei ${failed} ging es nicht.` : undefined,
              failed > 0 ? { tone: 'fail' } : {},
            ),
          onError: complain,
        },
      ),
  }
}

function OwnerForm({ server, users, onDone }: { server: Server; users: User[]; onDone: () => void }) {
  const before = users.find(({ servers }) => servers.some(({ id, owner }) => owner && id === server.id))?.id ?? NOBODY
  const [user, setUser] = useState(before)
  const save = useSend(
    () => send('PUT', `servers/${server.id}/owner`, { user: user === NOBODY ? null : user }),
    ['users', 'servers', 'admin'],
  )
  return (
    <form
      className="grid grid-cols-1 gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate(undefined, {
          onSuccess: () => {
            onDone()
            notify(t`Besitzer geändert`, server.name)
          },
          onError: complain,
        })
      }}
    >
      <p className="text-sm text-soft">
        {t`Wem ein Server gehört, der darf dort alles und kann ihn löschen. Er zählt zum Kontingent dieser Person.`}
      </p>
      <Select
        label={t`Gehört`}
        value={user}
        options={[{ value: NOBODY, label: t`Niemandem` }, ...users.map(({ id, name }) => ({ value: id, label: name }))]}
        onChange={setUser}
        className="h-9 w-full"
      />
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>
          {t`Speichern`}
        </Button>
      </div>
    </form>
  )
}

function Fleet() {
  const me = useMe()
  const navigate = useNavigate()
  const [search, setFilters] = useFilters()
  const servers = useApi<Server[]>('servers')
  const machines = useMachines().data ?? []
  const people = has(me, 'people')
  const users = useApi<User[]>('users', {}, people).data ?? []
  const [ids, setIds] = useState(new Set<string>())
  const [giving, setGiving] = useState<Server | null>(null)
  const { act, busy } = useActs()
  const ownerOf = (id: string) => users.find((user) => user.servers.some((entry) => entry.owner && entry.id === id))?.name
  const place = search.group ?? ALL
  const matches = (server: Server) =>
    `${server.name} ${ownerOf(server.id) ?? ''}`.toLowerCase().includes((search.q ?? '').toLowerCase()) &&
    (place === ALL || (server.node?.id ?? MAIN) === place)
  const columns: Column<Server>[] = [
    {
      key: 'name',
      title: t`Name`,
      sort: (row) => row.name,
      render: (row) => (
        <span className="grid">
          <span className="font-medium">{row.name}</span>
          <span className="truncate text-xs text-faint">{`${SOFTWARE_NAME[row.software]} ${row.version}`}</span>
        </span>
      ),
      cell: 'max-w-64',
    },
    {
      key: 'state',
      title: t`Zustand`,
      sort: (row) => sayState(row.state),
      render: (row) => (row.held === 'locked' ? <StatusMark tone="fail" title={t`Gesperrt`} /> : <StatusMark {...STATE[row.state]} />),
    },
    ...(people
      ? [
          {
            key: 'owner',
            title: t`Gehört`,
            sort: (row: Server) => ownerOf(row.id) ?? null,
            render: (row: Server) => ownerOf(row.id) ?? '–',
            cell: 'text-soft',
            className: '@max-[42rem]:hidden',
          },
        ]
      : []),
    {
      key: 'node',
      title: t`Node`,
      sort: (row) => row.node?.name ?? '',
      render: (row) => row.node?.name ?? machines[0]?.name ?? '–',
      cell: 'text-soft',
      className: '@max-[52rem]:hidden',
    },
    {
      key: 'memory',
      title: 'RAM',
      align: 'right',
      sort: (row) => row.memory,
      render: (row) => (row.used === null ? gigabytes(row.memory) : t`${bytes(row.used)} von ${gigabytes(row.memory)}`),
      cell: 'text-soft whitespace-nowrap',
      className: '@max-[34rem]:hidden',
    },
    {
      key: 'menu',
      title: '',
      align: 'right',
      cell: 'w-10',
      render: (row) => (
        <Menu
          label={t`Aktionen für ${row.name}`}
          trigger={<Button look="quiet" aria-label={t`Aktionen für ${row.name}`} icon={<MoreHorizontal size={16} />} />}
          items={[
            isUp(row)
              ? { label: t`Stoppen`, icon: <Square size={14} />, onPick: () => act([row.id], 'stop') }
              : { label: t`Starten`, icon: <Play size={14} />, off: row.held === 'locked', onPick: () => act([row.id], 'start') },
            ...(people ? [{ label: t`Besitzer ändern`, icon: <UserRound size={14} />, onPick: () => setGiving(row) }] : []),
            null,
            row.held === 'locked'
              ? { label: t`Entsperren`, icon: <LockOpen size={14} />, onPick: () => act([row.id], 'unlock') }
              : { label: t`Sperren`, icon: <Lock size={14} />, danger: true, onPick: () => act([row.id], 'lock') },
          ]}
        />
      ),
    },
  ]
  const chosen = [...ids]
  return (
    <Page
      title={t`Server¦mehrere`}
      intro={t`Alle Server auf allen Rechnern. Gesperrte stoppen und starten erst wieder, wenn du sie freigibst.`}
    >
      <div className="flex min-h-8 flex-wrap items-center gap-2 pb-5">
        {chosen.length > 0 ? (
          <>
            <span className="mr-2 text-sm">{plural(chosen.length, t`Server ausgewählt`, t`Server ausgewählt¦mehrere`)}</span>
            <Button busy={busy} onClick={() => act(chosen, 'start')}>{t`Starten`}</Button>
            <Button busy={busy} onClick={() => act(chosen, 'stop')}>{t`Stoppen`}</Button>
            <Button busy={busy} onClick={() => act(chosen, 'lock')}>{t`Sperren`}</Button>
            <Button busy={busy} onClick={() => act(chosen, 'unlock')}>{t`Entsperren`}</Button>
            <Button look="quiet" onClick={() => setIds(new Set())}>{t`Auswahl aufheben`}</Button>
          </>
        ) : (
          <>
            <SearchField
              value={search.q ?? ''}
              onChange={(q) => setFilters({ q })}
              placeholder={people ? t`Name oder Besitzer` : t`Name`}
              className="w-full sm:w-64"
            />
            {machines.length > 1 && (
              <Select
                label={t`Node`}
                value={place}
                options={[{ value: ALL, label: t`Alle Rechner` }, ...machines.map(({ id, name }) => ({ value: id, label: name }))]}
                onChange={(group) => setFilters({ group: group === ALL ? '' : group })}
              />
            )}
          </>
        )}
      </div>
      <Loaded query={servers}>
        {(rows) => {
          const shown = rows.filter(matches)
          return (
            <Section>
              {shown.length > 0 ? (
                <Table
                  label={t`Server¦mehrere`}
                  rows={shown}
                  columns={columns}
                  id={({ id }) => id}
                  selection={{ ids, onChange: setIds }}
                  onOpen={({ id }) => void navigate({ to: `/server/${id}` })}
                />
              ) : (
                <Empty
                  title={rows.length > 0 ? t`Kein Server passt dazu` : t`Noch kein Server`}
                  action={rows.length > 0 && <Button onClick={() => setFilters({ q: '', group: '' })}>{t`Alle zeigen`}</Button>}
                />
              )}
            </Section>
          )
        }}
      </Loaded>
      <Dialog open={giving !== null} onClose={() => setGiving(null)} title={giving?.name ?? ''}>
        {giving && <OwnerForm server={giving} users={users} onDone={() => setGiving(null)} />}
      </Dialog>
    </Page>
  )
}

export const FleetPage = () => (
  <Only right="nodes" title={t`Server¦mehrere`}>
    <Fleet />
  </Only>
)
