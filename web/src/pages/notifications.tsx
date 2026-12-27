import { MoreHorizontal, Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { Hook, NotifyEvent, PanelSettings, Server } from '@shared/types.ts'
import { SecretDialog } from '../app/secret.tsx'
import { Only } from '../app/session.tsx'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { rich, say, t } from '../lib/i18n.ts'
import { NOTICE, NOTICES } from '../lib/words.ts'
import { Button, Checkbox, Field, Input, SecretInput, Select, Switch } from '../ui/controls.tsx'
import { Empty, Loaded, Page, Section, Setting } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Menu, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'

interface KindInfo {
  title: string
  label: string
  example: string
  hint: string
  token: { label: string; hint: string } | null
}

const KIND: Record<Hook['kind'], KindInfo> = {
  discord: {
    title: 'Discord',
    label: t`Webhook-Adresse`,
    example: 'https://discord.com/api/webhooks/…',
    hint: t`In Discord unter Servereinstellungen › Integrationen › Webhooks.`,
    token: null,
  },
  telegram: {
    title: 'Telegram',
    label: t`Chat-ID`,
    example: '-1001234567890',
    hint: t`Die Nummer der Gruppe oder der Name eines Kanals mit @ davor. Der Bot muss Mitglied sein.`,
    token: { label: t`Bot-Token`, hint: t`Den bekommst du in Telegram vom BotFather.` },
  },
  slack: {
    title: 'Slack',
    label: t`Webhook-Adresse`,
    example: 'https://hooks.slack.com/services/…',
    hint: t`In Slack unter Apps › Incoming Webhooks.`,
    token: null,
  },
  ntfy: {
    title: 'ntfy',
    label: t`Adresse des Themas`,
    example: 'https://ntfy.sh/dein-thema',
    hint: t`Bei ntfy.sh kann jeder mitlesen, der das Thema kennt. Nimm ein langes, zufälliges.`,
    token: { label: t`Zugangstoken`, hint: t`Nur nötig, wenn das Thema geschützt ist.` },
  },
  json: {
    title: t`Eigene Adresse`,
    label: t`Adresse`,
    example: 'https://example.com/headland',
    hint: t`Headland schickt jedes Ereignis als JSON per POST und unterschreibt es mit HMAC-SHA256.`,
    token: null,
  },
}
const KINDS = (Object.keys(KIND) as Hook['kind'][]).map((value) => ({ value, label: KIND[value].title }))

function ServerPicks({ chosen, onChange, all }: { chosen: string[]; onChange: (servers: string[]) => void; all: string }) {
  const servers = useApi<Server[]>('servers')
  return (
    <div className="grid gap-2 text-sm">
      <span className="font-medium">{t`Server¦mehrere`}</span>
      <div className="flex flex-wrap gap-x-6 gap-y-2.5">
        {(servers.data ?? []).map(({ id, name }) => (
          <span key={id} className="flex items-center gap-2.5">
            <Checkbox
              label={name}
              checked={chosen.includes(id)}
              onChange={(on) => onChange(on ? [...chosen, id] : chosen.filter((entry) => entry !== id))}
            />
            {name}
          </span>
        ))}
      </div>
      {chosen.length === 0 && <span className="text-xs text-faint">{all}</span>}
    </div>
  )
}

function HookForm({ hook, onDone, onSecret }: { hook: Hook | null; onDone: () => void; onSecret: (secret: string) => void }) {
  const [draft, setDraft] = useState({
    name: hook?.name ?? '',
    kind: hook?.kind ?? ('discord' as Hook['kind']),
    target: hook?.target ?? '',
    token: '',
    board: hook?.board ?? false,
    events: hook?.events ?? (['start', 'stop', 'crash', 'backup'] as NotifyEvent[]),
    servers: hook?.servers ?? [],
  })
  const change = (patch: Partial<typeof draft>) => setDraft((before) => ({ ...before, ...patch }))
  const save = useSend(
    () =>
      hook
        ? send<{ secret?: string | null }>('PUT', `settings/hooks/${hook.id}`, draft)
        : send<{ secret?: string | null }>('POST', 'settings/hooks', draft),
    ['settings'],
  )
  const problems = fieldsOf(save.error)
  const kind = KIND[draft.kind]
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: ({ secret }) => {
        onDone()
        if (secret) onSecret(secret)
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
      {!hook && (
        <Field label={t`Wohin`}>
          {(id) => (
            <Select
              id={id}
              label={t`Wohin`}
              value={draft.kind}
              options={KINDS}
              onChange={(kind) => change({ kind })}
              className="h-9 w-full"
            />
          )}
        </Field>
      )}
      <Field label={kind.label} error={problems.target} hint={kind.hint}>
        {(id) => (
          <Input
            id={id}
            value={draft.target}
            placeholder={kind.example}
            aria-invalid={Boolean(problems.target)}
            onChange={(event) => change({ target: event.target.value })}
            className="font-mono text-xs"
          />
        )}
      </Field>
      {kind.token && (
        <Field label={kind.token.label} error={problems.token} hint={kind.token.hint}>
          {(id) => (
            <SecretInput
              id={id}
              stored={hook?.keyed ?? false}
              value={draft.token}
              aria-invalid={Boolean(problems.token)}
              onChange={(event) => change({ token: event.target.value })}
            />
          )}
        </Field>
      )}
      {draft.kind === 'discord' && (
        <Setting title={t`Statusnachricht`} hint={t`Eine Nachricht im Kanal zeigt laufend, welche Server an sind und wer spielt.`}>
          {(id) => <Switch id={id} label={t`Statusnachricht`} checked={draft.board} onChange={(board) => change({ board })} />}
        </Setting>
      )}
      <div className="grid gap-2 text-sm">
        <span className="font-medium">{t`Ereignisse`}</span>
        <div className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
          {NOTICES.map(({ value: event, label }) => (
            <span key={event} className="flex items-center gap-2.5">
              <Checkbox
                label={label}
                checked={draft.events.includes(event)}
                onChange={(on) => change({ events: on ? [...draft.events, event] : draft.events.filter((entry) => entry !== event) })}
              />
              {label}
            </span>
          ))}
        </div>
        {problems.events && <p className="text-xs text-fail">{problems.events}</p>}
      </div>
      <ServerPicks chosen={draft.servers} onChange={(servers) => change({ servers })} all={t`Ohne Auswahl gilt es für alle.`} />
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>
          {hook ? t`Speichern` : t`Benachrichtigung anlegen`}
        </Button>
      </div>
    </form>
  )
}

function Notifications() {
  const settings = useApi<PanelSettings>('settings')
  const [form, setForm] = useState<{ hook: Hook | null } | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [doomed, setDoomed] = useState<Hook | null>(null)
  const test = useSend((id: string) => send('POST', `settings/hooks/${id}/test`), ['settings'])
  const remove = useSend((id: string) => send('DELETE', `settings/hooks/${id}`), ['settings'])
  const columns: Column<Hook>[] = [
    {
      key: 'name',
      title: t`Name`,
      render: (row) => (
        <span className="grid">
          <span className="font-medium">{row.name}</span>
          <span className="truncate text-xs text-faint">{t`${KIND[row.kind].title}, ${row.target}`}</span>
        </span>
      ),
      cell: 'max-w-64',
    },
    {
      key: 'state',
      title: t`Zustand`,
      render: (row) =>
        row.lastError ? (
          <StatusMark tone="fail" title={say(row.lastError)} className="whitespace-normal" />
        ) : (
          <StatusMark tone="ok" title={t`In Ordnung`} />
        ),
      className: '@max-[34rem]:hidden',
    },
    {
      key: 'events',
      title: t`Meldet`,
      render: (row) => row.events.map((event) => NOTICE[event]).join(', '),
      cell: 'text-soft',
      className: '@max-[56rem]:hidden',
    },
    {
      key: 'menu',
      title: '',
      align: 'right',
      cell: 'w-10',
      render: (row) => (
        <Menu
          label={t`Aktionen für ${row.name}`}
          trigger={<Button look="quiet" icon={<MoreHorizontal size={16} />} />}
          items={[
            {
              label: t`Test schicken`,
              onPick: () => test.mutate(row.id, { onSuccess: () => notify(t`Test ist angekommen`, row.name), onError: complain }),
            },
            { label: t`Bearbeiten`, onPick: () => setForm({ hook: row }) },
            null,
            { label: t`Löschen`, danger: true, onPick: () => setDoomed(row) },
          ]}
        />
      ),
    },
  ]
  return (
    <Page
      title={t`Benachrichtigungen`}
      actions={
        <Button look="solid" icon={<Plus size={14} />} onClick={() => setForm({ hook: null })}>
          {t`Benachrichtigung anlegen`}
        </Button>
      }
    >
      <Loaded query={settings}>
        {({ hooks }) => (
          <Section first>
            {hooks.length > 0 ? (
              <Table
                label={t`Benachrichtigungen`}
                rows={hooks}
                columns={columns}
                id={(row) => row.id}
                onOpen={(hook) => setForm({ hook })}
              />
            ) : (
              <Empty title={t`Noch keine Benachrichtigungen`}>
                {t`Headland meldet Starts, Abstürze, Beitritte und Backups in einen Kanal bei Discord oder an eine eigene Adresse.`}
              </Empty>
            )}
          </Section>
        )}
      </Loaded>
      <Dialog
        open={form !== null}
        onClose={() => setForm(null)}
        title={form?.hook ? t`Benachrichtigung bearbeiten` : t`Benachrichtigung anlegen`}
      >
        {form && <HookForm hook={form.hook} onDone={() => setForm(null)} onSecret={setSecret} />}
      </Dialog>
      <SecretDialog title={t`Schlüssel für die Unterschrift`} secret={secret} onClose={() => setSecret(null)}>
        {rich(t`Damit prüft dein Programm, ob eine Nachricht wirklich von Headland kommt. Der Kopf heißt <0>x-headland-signature</0>.`, [
          <span className="font-mono text-xs" />,
        ])}
      </SecretDialog>
      <Confirm
        asked={doomed !== null}
        onClose={() => setDoomed(null)}
        title={t`${doomed?.name ?? ''} löschen?`}
        text={t`Headland schickt dann nichts mehr dorthin.`}
        action={t`Löschen`}
        onConfirm={() => remove.mutateAsync(doomed!.id).then(() => undefined, complain)}
      />
    </Page>
  )
}

export const NotificationsPage = () => (
  <Only right="settings" title={t`Benachrichtigungen`}>
    <Notifications />
  </Only>
)
