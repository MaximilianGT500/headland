import { LogOut, Plus } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import type { Quota } from '@shared/rights.ts'
import type { DoorKey, Key, Level, Login, Server, Session } from '@shared/types.ts'
import { LanguageSelect } from '../app/language.tsx'
import { useMe } from '../app/session.tsx'
import { BondPart, PasskeyPart } from '../app/keys.tsx'
import { LoginTable } from '../app/logins.tsx'
import { PushPart } from '../app/push.tsx'
import { SecondSteps } from '../app/second.tsx'
import { SecretDialog } from '../app/secret.tsx'
import { LookSettings } from '../app/theme.tsx'
import { fieldsOf, queries, send, useApi, useSend } from '../lib/api.ts'
import { ago, date, gigabytes } from '../lib/format.ts'
import { rich, say, t } from '../lib/i18n.ts'
import { LEVEL, STAGES } from '../lib/words.ts'
import { Button, CopyButton, Field, Input, Select, Textarea } from '../ui/controls.tsx'
import { Empty, Figure, Figures, Loaded, Page, Section, Setting } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'

function PasswordForm({ name, fresh }: { name: string; fresh: boolean }) {
  const [before, setBefore] = useState('')
  const [next, setNext] = useState('')
  const change = useSend(() => send('PUT', 'account/password', { before, next }), ['session'])
  const problems = fieldsOf(change.error)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    change.mutate(undefined, {
      onSuccess: () => {
        setBefore('')
        setNext('')
        notify(fresh ? t`Passwort angelegt` : t`Passwort geändert`, t`Auf allen anderen Geräten bist du jetzt abgemeldet.`)
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <form onSubmit={submit} noValidate className="grid max-w-sm grid-cols-1 gap-5">
      <input type="text" autoComplete="username" value={name} readOnly hidden />
      {!fresh && (
        <Field label={t`Bisheriges Passwort`} error={problems.before}>
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="current-password"
              value={before}
              aria-invalid={Boolean(problems.before)}
              onChange={(event) => setBefore(event.target.value)}
            />
          )}
        </Field>
      )}
      <Field label={t`Neues Passwort`} error={problems.next} hint={t`Mindestens 10 Zeichen.`}>
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            value={next}
            aria-invalid={Boolean(problems.next)}
            onChange={(event) => setNext(event.target.value)}
          />
        )}
      </Field>
      <div>
        <Button type="submit" busy={change.isPending}>
          {fresh ? t`Passwort anlegen` : t`Passwort ändern`}
        </Button>
      </div>
    </form>
  )
}

function OffForm({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('')
  const turnOff = useSend(() => send('POST', 'account/second/off', { password }), ['session'])
  const problems = fieldsOf(turnOff.error)
  return (
    <form
      noValidate
      className="grid grid-cols-1 gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        turnOff.mutate(undefined, {
          onSuccess: () => {
            onDone()
            notify(t`Zweiter Faktor ausgeschaltet`)
          },
          onError: complainOutsideFields,
        })
      }}
    >
      <Field label={t`Dein Passwort`} error={problems.password}>
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="current-password"
            value={password}
            aria-invalid={Boolean(problems.password)}
            onChange={(event) => setPassword(event.target.value)}
          />
        )}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" look="danger" busy={turnOff.isPending}>
          {t`Ausschalten`}
        </Button>
      </div>
    </form>
  )
}

function SecondFactor({ on }: { on: boolean }) {
  const [open, setOpen] = useState(false)
  const close = () => {
    setOpen(false)
    void queries.invalidateQueries({ queryKey: ['session'] })
  }
  return (
    <Section
      title={t`Zweiter Faktor`}
      note={on ? <StatusMark tone="ok" title={t`An`} /> : <StatusMark tone="off" title={t`Aus`} />}
      actions={<Button onClick={() => setOpen(true)}>{on ? t`Ausschalten` : t`Einschalten`}</Button>}
    >
      <p className="max-w-prose text-sm text-soft">
        {t`Wer dein Passwort kennt, kommt damit trotzdem nicht hinein. Er bräuchte zusätzlich dein Handy.`}
      </p>
      <Dialog open={open} onClose={close} title={on ? t`Zweiten Faktor ausschalten` : t`Zweiten Faktor einschalten`}>
        {open && (on ? <OffForm onDone={close} /> : <SecondSteps onDone={close} />)}
      </Dialog>
    </Section>
  )
}

function Devices() {
  const logins = useApi<Login[]>('account/sessions')
  const end = useSend((id: string) => send('DELETE', `account/sessions/${id}`), ['account/sessions'])
  const endAll = useSend(() => send('DELETE', 'account/sessions'), ['account/sessions'])
  return (
    <Section
      title={t`Angemeldete Geräte`}
      actions={
        (logins.data?.length ?? 0) > 1 && (
          <Button
            busy={endAll.isPending}
            onClick={() => endAll.mutate(undefined, { onSuccess: () => notify(t`Überall sonst abgemeldet`), onError: complain })}
          >
            {t`Alle anderen abmelden`}
          </Button>
        )
      }
    >
      <Loaded query={logins}>{(rows) => <LoginTable rows={rows} onEnd={({ id }) => end.mutate(id, { onError: complain })} />}</Loaded>
    </Section>
  )
}

function Allowance() {
  const quota = useApi<{ quota: Quota | null; used: Quota }>('quota')
  if (!quota.data?.quota) return null
  const { quota: most, used } = quota.data
  return (
    <Section title={t`Deine Server`}>
      <Figures className="max-w-xl">
        <Figure label={t`Server¦mehrere`} value={t`${used.servers} von ${most.servers}`} />
        <Figure label={t`Arbeitsspeicher`} value={t`${gigabytes(used.memory)} von ${gigabytes(most.memory)}`} />
      </Figures>
    </Section>
  )
}

const LIFETIMES = [
  { value: '30', label: t`30 Tage` },
  { value: '90', label: t`90 Tage` },
  { value: '365', label: t`Ein Jahr` },
  { value: '0', label: t`Unbegrenzt` },
]

function KeyForm({ servers, onDone }: { servers: Server[]; onDone: (secret: string) => void }) {
  const [draft, setDraft] = useState({ name: '', level: 'view' as Level, server: '', days: '90' })
  const change = (patch: Partial<typeof draft>) => setDraft((before) => ({ ...before, ...patch }))
  const add = useSend(() => send<{ secret: string }>('POST', 'account/keys', { ...draft, server: draft.server || null }), ['account/keys'])
  const problems = fieldsOf(add.error)
  return (
    <form
      noValidate
      className="grid grid-cols-1 gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        add.mutate(undefined, { onSuccess: ({ secret }) => onDone(secret), onError: complainOutsideFields })
      }}
    >
      <Field label={t`Name`} error={problems.name} hint={t`Zum Beispiel, welches Programm ihn benutzt.`}>
        {(id) => (
          <Input
            id={id}
            value={draft.name}
            aria-invalid={Boolean(problems.name)}
            onChange={(event) => change({ name: event.target.value })}
          />
        )}
      </Field>
      <div className="flex flex-wrap gap-4">
        <Field label={t`Darf`}>
          {(id) => (
            <Select
              id={id}
              label={t`Darf`}
              value={draft.level}
              options={STAGES}
              onChange={(level) => change({ level })}
              className="h-9 w-40"
            />
          )}
        </Field>
        <Field label={t`Server`}>
          {(id) => (
            <Select
              id={id}
              label={t`Server`}
              value={draft.server}
              options={[{ value: '', label: t`Alle` }, ...servers.map(({ id, name }) => ({ value: id, label: name }))]}
              onChange={(server) => change({ server })}
              className="h-9 w-40"
            />
          )}
        </Field>
        <Field label={t`Gilt`}>
          {(id) => (
            <Select
              id={id}
              label={t`Gilt`}
              value={draft.days}
              options={LIFETIMES}
              onChange={(days) => change({ days })}
              className="h-9 w-32"
            />
          )}
        </Field>
      </div>
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={add.isPending}>
          {t`Schlüssel anlegen`}
        </Button>
      </div>
    </form>
  )
}

function Keys() {
  const keys = useApi<Key[]>('account/keys')
  const servers = useApi<Server[]>('servers')
  const [adding, setAdding] = useState(false)
  const [secret, setSecret] = useState<string | null>(null)
  const remove = useSend((id: string) => send('DELETE', `account/keys/${id}`), ['account/keys'])
  const nameOf = (id: string | null) =>
    id ? (servers.data?.find((server) => server.id === id)?.name ?? t`Gelöschter Server`) : t`Alle Server`
  const columns: Column<Key>[] = [
    {
      key: 'name',
      title: t`Name`,
      render: (row) => (
        <span className="grid">
          <span className="font-medium">{row.name}</span>
          <span className="font-mono text-xs text-faint">{row.hint}</span>
        </span>
      ),
    },
    {
      key: 'level',
      title: t`Darf`,
      render: (row) => `${LEVEL[row.level].title}, ${nameOf(row.server)}`,
      cell: 'text-soft',
      className: '@max-[36rem]:hidden',
    },
    {
      key: 'used',
      title: t`Zuletzt benutzt`,
      render: (row) => (row.usedAt ? ago(row.usedAt) : t`Noch nie`),
      cell: 'text-soft',
      className: '@max-[52rem]:hidden',
    },
    {
      key: 'until',
      title: t`Gilt bis`,
      render: (row) =>
        row.expiresAt ? row.expiresAt < Date.now() ? <StatusMark tone="fail" title={t`Abgelaufen`} /> : date(row.expiresAt) : t`Unbegrenzt`,
      cell: 'text-soft',
      className: '@max-[44rem]:hidden',
    },
    {
      key: 'remove',
      title: '',
      align: 'right',
      render: (row) => (
        <Confirm
          trigger={<Button look="quiet">{t`Löschen`}</Button>}
          title={t`${row.name} löschen?`}
          text={t`Programme mit diesem Schlüssel kommen dann nicht mehr hinein.`}
          action={t`Löschen`}
          onConfirm={() => remove.mutateAsync(row.id).then(() => undefined, complain)}
        />
      ),
    },
  ]
  return (
    <Section
      title={t`API-Schlüssel¦mehrere`}
      actions={
        <Button icon={<Plus size={14} />} onClick={() => setAdding(true)}>
          {t`Schlüssel anlegen`}
        </Button>
      }
    >
      <Loaded query={keys}>
        {(rows) =>
          rows.length > 0 ? (
            <Table label={t`API-Schlüssel¦mehrere`} rows={rows} columns={columns} id={(row) => row.id} />
          ) : (
            <Empty title={t`Noch keine Schlüssel`}>
              {t`Damit steuern eigene Programme deine Server. Alles, was diese Oberfläche kann, geht auch über die API.`}
            </Empty>
          )
        }
      </Loaded>
      <Dialog open={adding} onClose={() => setAdding(false)} title={t`API-Schlüssel anlegen`}>
        {adding && (
          <KeyForm
            servers={servers.data ?? []}
            onDone={(next) => {
              setAdding(false)
              setSecret(next)
            }}
          />
        )}
      </Dialog>
      <SecretDialog title={t`Dein API-Schlüssel`} secret={secret} onClose={() => setSecret(null)}>
        {rich(t`Schick ihn im Kopf <0>Authorization: Bearer …</0> mit.`, [<span className="font-mono text-xs" />])}
      </SecretDialog>
    </Section>
  )
}

function DoorForm({ onDone }: { onDone: () => void }) {
  const [draft, setDraft] = useState({ name: '', key: '' })
  const change = (patch: Partial<typeof draft>) => setDraft((before) => ({ ...before, ...patch }))
  const add = useSend(() => send('POST', 'account/doors', draft), ['account/doors'])
  const problems = fieldsOf(add.error)
  return (
    <form
      noValidate
      className="grid grid-cols-1 gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        add.mutate(undefined, { onSuccess: onDone, onError: complainOutsideFields })
      }}
    >
      <Field
        label={t`Öffentlicher Schlüssel`}
        error={problems.key}
        hint={t`Der Inhalt der Datei mit .pub am Ende, meist unter ~/.ssh/id_ed25519.pub.`}
      >
        {(id) => (
          <Textarea
            id={id}
            rows={4}
            value={draft.key}
            placeholder="ssh-ed25519 AAAA… emi@laptop"
            aria-invalid={Boolean(problems.key)}
            onChange={(event) => change({ key: event.target.value })}
            className="font-mono text-xs"
          />
        )}
      </Field>
      <Field label={t`Name`} error={problems.name} hint={t`Leer lassen für den Namen aus dem Schlüssel.`}>
        {(id) => (
          <Input
            id={id}
            value={draft.name}
            aria-invalid={Boolean(problems.name)}
            onChange={(event) => change({ name: event.target.value })}
          />
        )}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={add.isPending}>
          {t`Schlüssel hinzufügen`}
        </Button>
      </div>
    </form>
  )
}

function Doors() {
  const keys = useApi<DoorKey[]>('account/doors')
  const [adding, setAdding] = useState(false)
  const remove = useSend((id: string) => send('DELETE', `account/doors/${id}`), ['account/doors'])
  const columns: Column<DoorKey>[] = [
    {
      key: 'name',
      title: t`Name`,
      render: (row) => (
        <span className="grid min-w-0">
          <span className="truncate font-medium">{row.name}</span>
          <span className="truncate font-mono text-xs text-faint">{row.print}</span>
        </span>
      ),
      cell: 'max-w-0 w-full',
    },
    { key: 'kind', title: t`Art`, render: (row) => row.kind, cell: 'text-soft whitespace-nowrap', className: '@max-[36rem]:hidden' },
    {
      key: 'used',
      title: t`Zuletzt benutzt`,
      render: (row) => (row.usedAt ? ago(row.usedAt) : t`Noch nie`),
      cell: 'text-soft whitespace-nowrap',
      className: '@max-[44rem]:hidden',
    },
    {
      key: 'remove',
      title: '',
      align: 'right',
      render: (row) => (
        <Confirm
          trigger={<Button look="quiet">{t`Löschen`}</Button>}
          title={t`${row.name} löschen?`}
          text={t`Mit diesem Schlüssel kommst du dann nicht mehr über SFTP hinein.`}
          action={t`Löschen`}
          onConfirm={() => remove.mutateAsync(row.id).then(() => undefined, complain)}
        />
      ),
    },
  ]
  return (
    <Section
      title={t`SSH-Schlüssel¦mehrere`}
      actions={
        <Button icon={<Plus size={14} />} onClick={() => setAdding(true)}>
          {t`Schlüssel hinzufügen`}
        </Button>
      }
    >
      <Loaded query={keys}>
        {(rows) =>
          rows.length > 0 ? (
            <Table label={t`SSH-Schlüssel¦mehrere`} rows={rows} columns={columns} id={(row) => row.id} />
          ) : (
            <Empty title={t`Noch keine SSH-Schlüssel`}>
              {t`Damit öffnest du die Dateien deiner Server über SFTP, ohne dein Passwort einzutippen.`}
            </Empty>
          )
        }
      </Loaded>
      <Dialog open={adding} onClose={() => setAdding(false)} title={t`SSH-Schlüssel hinzufügen`}>
        {adding && <DoorForm onDone={() => setAdding(false)} />}
      </Dialog>
    </Section>
  )
}

export function AccountPage() {
  const me = useMe()
  const said = useApi<Session>('session').data?.said
  useEffect(() => {
    if (said) notify(t`Das hat nicht geklappt`, say(said), { tone: 'fail' })
  }, [said])
  const leave = useSend(() => send('DELETE', 'session'), [])
  return (
    <Page
      title={t`Konto`}
      intro={
        me.admin
          ? t`Angemeldet als ${me.name}, Administrator.`
          : me.role
            ? t`Angemeldet als ${me.name}, ${me.role}.`
            : t`Angemeldet als ${me.name}.`
      }
      actions={
        <Button
          icon={<LogOut size={14} />}
          busy={leave.isPending}
          onClick={() => leave.mutate(undefined, { onSuccess: () => location.assign('/'), onError: complain })}
        >
          {t`Abmelden`}
        </Button>
      }
    >
      <Allowance />
      <Section title={t`Darstellung`}>
        <Setting title={t`Sprache`} hint={t`Gilt für dein Konto, auf jedem Gerät.`}>
          {() => <LanguageSelect own className="h-9" />}
        </Setting>
        <LookSettings />
      </Section>
      <Section title={t`Passwort`}>
        <PasswordForm name={me.name} fresh={!me.password} />
      </Section>
      <PushPart />
      <PasskeyPart />
      <SecondFactor on={me.twoFactor} />
      <BondPart />
      <Devices />
      <Doors />
      <Keys />
    </Page>
  )
}
