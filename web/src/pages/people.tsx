import { Link2, MoreHorizontal, UserPlus } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import type { Role } from '@shared/rights.ts'
import type { Invite, Login, User } from '@shared/types.ts'
import { LoginTable } from '../app/logins.tsx'
import { NO_RIGHTS, RightsPicker, type Rights } from '../app/rights.tsx'
import { Only, useMe } from '../app/session.tsx'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { ago, date, dateTime, gigabytes, plural } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { useFilters } from '../lib/search.ts'
import { Button, CopyButton, Field, Input, SearchField, Select } from '../ui/controls.tsx'
import { Empty, Facts, Loaded, Page, Section, Setting } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Drawer, Menu, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'

const DAYS = [1, 7, 30].map((days) => ({ value: String(days), label: plural(days, t`Tag¦einer`, t`Tage`) }))

function LinkBox({ link }: { link: string }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-edge py-1.5 pr-1.5 pl-3">
      <span className="min-w-0 flex-1 font-mono text-xs break-all">{link}</span>
      <CopyButton text={link} />
    </div>
  )
}

const wordsFor = ({ admin, role, servers }: Pick<User, 'admin' | 'role' | 'servers'>, roles: Role[]) =>
  admin
    ? t`Administrator`
    : [roles.find(({ id }) => id === role)?.name, servers.length > 0 ? plural(servers.length, t`Server`, t`Server¦mehrere`) : null]
        .filter(Boolean)
        .join(', ') || t`Noch keine`

function InviteForm({ onDone }: { onDone: () => void }) {
  const [rights, setRights] = useState<Rights>(NO_RIGHTS)
  const [days, setDays] = useState('7')
  const invite = useSend(() => send<{ code: string }>('POST', 'users/invites', { ...rights, days: Number(days) }), ['users/invites'])
  if (invite.data)
    return (
      <div className="grid grid-cols-1 gap-5 text-sm">
        <p className="text-soft">{t`Schick diesen Link an eine Person. Sie sucht sich Namen und Passwort selbst aus. Er gilt einmal.`}</p>
        <LinkBox link={`${location.origin}/einladung?code=${invite.data.code}`} />
        <div className="flex justify-end">
          <Button look="solid" onClick={onDone}>
            {t`Fertig`}
          </Button>
        </div>
      </div>
    )
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        invite.mutate(undefined, { onError: complain })
      }}
      className="grid grid-cols-1 gap-5"
    >
      <RightsPicker rights={rights} onChange={setRights} />
      <Setting title={t`Gilt für`}>
        {(id) => <Select id={id} label={t`Gilt für`} value={days} options={DAYS} onChange={setDays} className="h-9" />}
      </Setting>
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={invite.isPending}>
          {t`Link erzeugen`}
        </Button>
      </div>
    </form>
  )
}

function Invites({ roles }: { roles: Role[] }) {
  const invites = useApi<Invite[]>('users/invites')
  const revoke = useSend((id: string) => send('DELETE', `users/invites/${id}`), ['users/invites'])
  if (!invites.data || invites.data.length === 0) return null
  return (
    <Section title={t`Offene Einladungen`}>
      <Table
        label={t`Offene Einladungen`}
        rows={invites.data}
        id={(row) => row.id}
        columns={[
          { key: 'rights', title: t`Rechte`, render: (row) => wordsFor({ ...row, servers: row.servers as never }, roles) },
          { key: 'until', title: t`Gilt bis`, render: (row) => dateTime(row.expiresAt), cell: 'text-soft' },
          {
            key: 'end',
            title: '',
            align: 'right',
            render: (row) => <Button onClick={() => revoke.mutate(row.id, { onError: complain })}>{t`Zurückziehen`}</Button>,
          },
        ]}
      />
    </Section>
  )
}

function AddForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [rights, setRights] = useState<Rights>(NO_RIGHTS)
  const save = useSend(() => send('POST', 'users', { ...rights, name, password }), ['users', 'admin'])
  const problems = fieldsOf(save.error)
  return (
    <form
      noValidate
      className="grid grid-cols-1 gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate(undefined, {
          onSuccess: () => {
            onDone()
            notify(t`Person angelegt`, name)
          },
          onError: complainOutsideFields,
        })
      }}
    >
      <Field label={t`Name`} error={problems.name}>
        {(id) => <Input id={id} value={name} aria-invalid={Boolean(problems.name)} onChange={(event) => setName(event.target.value)} />}
      </Field>
      <Field label={t`Passwort`} error={problems.password} hint={t`Mindestens 10 Zeichen. Die Person ändert es später unter Konto.`}>
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            value={password}
            aria-invalid={Boolean(problems.password)}
            onChange={(event) => setPassword(event.target.value)}
          />
        )}
      </Field>
      <RightsPicker rights={rights} onChange={setRights} />
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>
          {t`Person anlegen`}
        </Button>
      </div>
    </form>
  )
}

function PersonForm({ user }: { user: User }) {
  const me = useMe()
  const [name, setName] = useState(user.name)
  const [remark, setRemark] = useState(user.note)
  const [rights, setRights] = useState<Rights>({
    admin: user.admin,
    role: user.role,
    quota: user.quota,
    servers: user.servers.flatMap(({ id, level, areas, owner }) => (owner ? [] : [{ id, level, areas }])),
  })
  const save = useSend(() => send('PUT', `users/${user.id}`, { ...rights, name, note: remark }), ['users', 'admin', 'session'])
  const problems = fieldsOf(save.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, { onSuccess: () => notify(t`Gespeichert`, name), onError: complainOutsideFields })
  }
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      <div className="grid gap-5 sm:grid-cols-2 sm:gap-4">
        <Field label={t`Name`} error={problems.name}>
          {(id) => <Input id={id} value={name} aria-invalid={Boolean(problems.name)} onChange={(event) => setName(event.target.value)} />}
        </Field>
        <Field label={t`Notiz`} hint={t`Sieht nur die Verwaltung.`} error={problems.note}>
          {(id) => <Input id={id} value={remark} onChange={(event) => setRemark(event.target.value)} />}
        </Field>
      </div>
      <RightsPicker rights={rights} owned={user.servers} locked={user.id === me.id} onChange={setRights} />
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>
          {t`Speichern`}
        </Button>
      </div>
    </form>
  )
}

function usePersonActs(user: User) {
  const block = useSend((on: boolean) => send('PUT', `users/${user.id}/block`, { on }), ['users', 'admin'])
  return {
    block: (on: boolean) =>
      block.mutate(on, {
        onSuccess: () => notify(on ? t`Konto gesperrt` : t`Konto entsperrt`, user.name),
        onError: complain,
      }),
  }
}

function Person({ user, onGone }: { user: User; onGone: () => void }) {
  const me = useMe()
  const own = user.id === me.id
  const { block } = usePersonActs(user)
  const logins = useApi<Login[]>(`users/${user.id}/sessions`)
  const reset = useSend(() => send<{ code: string }>('POST', `users/${user.id}/reset`), [])
  const second = useSend(() => send('DELETE', `users/${user.id}/second`), ['users', 'admin'])
  const leave = useSend(() => send('DELETE', `users/${user.id}/sessions`), [`users/${user.id}/sessions`, 'users'])
  const remove = useSend(() => send('DELETE', `users/${user.id}`), ['users', 'admin'])
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 pt-6 pb-5">
        <h2 className="text-xl font-medium tracking-[-0.015em]">{user.name}</h2>
        {user.blocked && <StatusMark tone="fail" title={t`Gesperrt`} className="text-sm" />}
      </div>
      <Section>
        <Facts
          items={[
            [t`Dabei seit`, date(user.createdAt)],
            [t`Zuletzt da`, user.seenAt ? ago(user.seenAt) : t`Noch nie`],
            [t`Zweiter Faktor`, user.twoFactor ? t`An` : t`Aus`],
            [t`API-Schlüssel¦mehrere`, String(user.keys)],
          ]}
        />
      </Section>
      <Section title={t`Rechte`}>
        <PersonForm key={user.id} user={user} />
      </Section>
      <Section title={t`Zugang`}>
        <Setting title={t`Neues Passwort`} hint={t`Der Link gilt einen Tag und einmal. Die Person wählt ihr Passwort selbst.`}>
          {() => (
            <Button busy={reset.isPending} onClick={() => reset.mutate(undefined, { onError: complain })}>
              {t`Link erzeugen`}
            </Button>
          )}
        </Setting>
        {reset.data && (
          <div className="pt-3 pb-4">
            <LinkBox link={`${location.origin}/passwort?code=${reset.data.code}`} />
          </div>
        )}
        {user.twoFactor && (
          <Setting title={t`Zweiter Faktor`} hint={t`Falls das Handy weg ist und auch die Notfallcodes fehlen.`}>
            {() => (
              <Confirm
                trigger={<Button>{t`Zurücksetzen`}</Button>}
                title={t`Zweiten Faktor von ${user.name} zurücksetzen?`}
                text={t`Bis die Person ihn neu einrichtet, genügt ihr Passwort.`}
                action={t`Zurücksetzen`}
                onConfirm={() => second.mutateAsync().then(() => notify(t`Zweiter Faktor zurückgesetzt`, user.name), complain)}
              />
            )}
          </Setting>
        )}
        {!own && (
          <>
            <Setting
              title={user.blocked ? t`Konto entsperren` : t`Konto sperren`}
              hint={t`Gesperrt gehen auch API-Schlüssel und SFTP nicht mehr. Server und Rechte bleiben erhalten.`}
            >
              {() => <Button onClick={() => block(!user.blocked)}>{user.blocked ? t`Entsperren` : t`Sperren`}</Button>}
            </Setting>
            <Setting title={t`Person löschen`} hint={t`Ihre Server bleiben und gehören dann niemandem mehr.`}>
              {() => (
                <Confirm
                  trigger={<Button look="danger">{t`Löschen`}</Button>}
                  title={t`${user.name} löschen?`}
                  text={t`Die Person kann sich nicht mehr anmelden, und ihre API-Schlüssel gelten nicht mehr. Im Protokoll bleibt ihr Name stehen.`}
                  action={t`Löschen`}
                  onConfirm={() =>
                    remove.mutateAsync().then(() => {
                      onGone()
                      notify(t`Person gelöscht`, user.name)
                    }, complain)
                  }
                />
              )}
            </Setting>
          </>
        )}
      </Section>
      <Section
        title={t`Angemeldete Geräte`}
        actions={
          (logins.data?.length ?? 0) > 0 && (
            <Button busy={leave.isPending} onClick={() => leave.mutate(undefined, { onError: complain })}>
              {own ? t`Alle anderen abmelden` : t`Überall abmelden`}
            </Button>
          )
        }
      >
        <Loaded query={logins}>
          {(rows) => (rows.length > 0 ? <LoginTable rows={rows} /> : <Empty title={t`Gerade nirgends angemeldet`} />)}
        </Loaded>
      </Section>
    </>
  )
}

function RowMenu({ user, onOpen }: { user: User; onOpen: () => void }) {
  const me = useMe()
  const { block } = usePersonActs(user)
  return (
    <Menu
      label={t`Aktionen für ${user.name}`}
      trigger={<Button look="quiet" aria-label={t`Aktionen für ${user.name}`} icon={<MoreHorizontal size={16} />} />}
      items={[
        { label: t`Bearbeiten`, onPick: onOpen },
        null,
        {
          label: user.blocked ? t`Entsperren` : t`Sperren`,
          danger: !user.blocked,
          off: user.id === me.id,
          onPick: () => block(!user.blocked),
        },
      ]}
    />
  )
}

type Filter = 'alle' | 'verwaltung' | 'gesperrt'
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'alle', label: t`Alle` },
  { value: 'verwaltung', label: t`Verwaltung` },
  { value: 'gesperrt', label: t`Gesperrt` },
]

function People() {
  const me = useMe()
  const [search, setFilters] = useFilters()
  const users = useApi<User[]>('users')
  const roles = useApi<Role[]>('roles').data ?? []
  const [adding, setAdding] = useState(false)
  const [inviting, setInviting] = useState(false)
  const filter = (search.status ?? 'alle') as Filter
  const staff = new Set(roles.flatMap(({ id, rights }) => (rights.length > 0 ? [id] : [])))
  const matches = (user: User) =>
    `${user.name} ${user.note}`.toLowerCase().includes((search.q ?? '').toLowerCase()) &&
    (filter === 'alle' || (filter === 'gesperrt' ? user.blocked : user.admin || (user.role !== null && staff.has(user.role))))
  const open = users.data?.find(({ id }) => id === search.open)
  const close = () => setFilters({ open: '' })
  const columns: Column<User>[] = [
    {
      key: 'name',
      title: t`Name`,
      sort: (row) => row.name,
      render: (row) => (
        <span className="grid">
          <span className="font-medium">
            {row.name}
            {row.id === me.id && <span className="font-normal text-faint"> {t`du`}</span>}
          </span>
          {row.note && <span className="truncate text-xs text-faint">{row.note}</span>}
        </span>
      ),
      cell: 'max-w-64',
    },
    {
      key: 'rights',
      title: t`Rechte`,
      render: (row) => (row.blocked ? <StatusMark tone="fail" title={t`Gesperrt`} /> : wordsFor(row, roles)),
      cell: 'text-soft',
    },
    {
      key: 'quota',
      title: t`Kontingent`,
      render: (row) => (row.quota ? t`${plural(row.quota.servers, t`Server`, t`Server¦mehrere`)}, ${gigabytes(row.quota.memory)}` : '–'),
      cell: 'text-soft whitespace-nowrap',
      className: '@max-[56rem]:hidden',
    },
    {
      key: 'second',
      title: t`Zweiter Faktor`,
      render: (row) => (row.twoFactor ? <StatusMark tone="ok" title={t`An`} /> : <StatusMark tone="off" title={t`Aus`} />),
      className: '@max-[40rem]:hidden',
    },
    {
      key: 'seen',
      title: t`Zuletzt da`,
      align: 'right',
      sort: (row) => row.seenAt,
      render: (row) => (row.seenAt ? ago(row.seenAt) : t`Noch nie`),
      cell: 'text-soft whitespace-nowrap',
      className: '@max-[48rem]:hidden',
    },
    {
      key: 'menu',
      title: '',
      align: 'right',
      cell: 'w-10',
      render: (row) => <RowMenu user={row} onOpen={() => setFilters({ open: row.id })} />,
    },
  ]
  return (
    <Page
      title={t`Personen`}
      actions={
        <>
          <Button icon={<UserPlus size={14} />} onClick={() => setAdding(true)}>
            {t`Person anlegen`}
          </Button>
          <Button look="solid" icon={<Link2 size={14} />} onClick={() => setInviting(true)}>
            {t`Einladen`}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2 pb-5">
        <SearchField
          value={search.q ?? ''}
          onChange={(q) => setFilters({ q })}
          placeholder={t`Name oder Notiz`}
          className="w-full sm:w-64"
        />
        <Select
          label={t`Wen zeigen`}
          value={filter}
          options={FILTERS}
          onChange={(status) => setFilters({ status: status === 'alle' ? '' : status })}
        />
      </div>
      <Loaded query={users}>
        {(rows) => {
          const shown = rows.filter(matches)
          return (
            <Section>
              {shown.length > 0 ? (
                <Table
                  label={t`Personen`}
                  rows={shown}
                  columns={columns}
                  id={(row) => row.id}
                  active={open?.id ?? null}
                  onOpen={({ id }) => setFilters({ open: id })}
                />
              ) : (
                <Empty
                  title={t`Niemand passt dazu`}
                  action={<Button onClick={() => setFilters({ q: '', status: '' })}>{t`Alle zeigen`}</Button>}
                />
              )}
            </Section>
          )
        }}
      </Loaded>
      <Invites roles={roles} />
      <Drawer open={open !== undefined} onClose={close} title={t`Person`}>
        {open && <Person key={open.id} user={open} onGone={close} />}
      </Drawer>
      <Dialog open={inviting} onClose={() => setInviting(false)} title={t`Einladen`} width="max-w-xl">
        {inviting && <InviteForm onDone={() => setInviting(false)} />}
      </Dialog>
      <Dialog open={adding} onClose={() => setAdding(false)} title={t`Person anlegen`} width="max-w-xl">
        {adding && <AddForm onDone={() => setAdding(false)} />}
      </Dialog>
    </Page>
  )
}

export const PeoplePage = () => (
  <Only right="people" title={t`Personen`}>
    <People />
  </Only>
)
