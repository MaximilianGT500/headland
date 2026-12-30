import { Plus } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import type { Role } from '@shared/rights.ts'
import { ENTRY_KINDS, type EntryKind, type EntrySettings } from '@shared/types.ts'
import { ENTRY_TITLE } from '../app/entries.tsx'
import { has } from '../app/nav.ts'
import { QuotaFields } from '../app/rights.tsx'
import { Only, useMe } from '../app/session.tsx'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { Button, CopyButton, Field, Input, SecretInput, Select, Switch } from '../ui/controls.tsx'
import { Empty, Loaded, Page, Section } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, notify } from '../ui/overlay.tsx'

const WHERE: Record<EntryKind, { text: string; url: string | null }> = {
  discord: {
    text: t`Leg im Entwicklerportal von Discord eine Anwendung an und trag unter OAuth2 diese Adresse ein.`,
    url: 'https://discord.com/developers/applications',
  },
  github: {
    text: t`Leg bei GitHub eine OAuth-App an und trag diese Adresse als Callback ein.`,
    url: 'https://github.com/settings/developers',
  },
  google: {
    text: t`Leg in der Google Cloud einen OAuth-Client für eine Webanwendung an und trag diese Adresse als Weiterleitung ein.`,
    url: 'https://console.cloud.google.com/apis/credentials',
  },
  oidc: { text: t`Leg bei deinem Dienst, zum Beispiel Authentik, Keycloak oder Pocket ID, einen Client mit dieser Adresse an.`, url: null },
}

const empty = (kind: EntryKind): EntrySettings => ({
  kind,
  title: kind === 'oidc' ? '' : ENTRY_TITLE[kind],
  issuer: '',
  client: '',
  join: false,
  role: null,
  quota: null,
})

function EntryForm({ entry, kinds, back, onDone }: { entry: EntrySettings | null; kinds: EntryKind[]; back: string; onDone: () => void }) {
  const [draft, setDraft] = useState(entry ?? empty(kinds[0]!))
  const [secret, setSecret] = useState('')
  const me = useMe()
  const roles = useApi<Role[]>('roles', {}, has(me, 'people'))
  const change = (patch: Partial<EntrySettings>) => setDraft((before) => ({ ...before, ...patch }))
  const save = useSend(() => send('PUT', 'settings/entries', { ...draft, secret }), ['settings', 'session'])
  const problems = fieldsOf(save.error)
  const { text, url } = WHERE[draft.kind]
  const address = `${back}${draft.kind}`
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        onDone()
        notify(t`Anmeldung gespeichert`, draft.title)
      },
      onError: complainOutsideFields,
    })
  }
  const input = (id: string, key: 'title' | 'client' | 'issuer', extra: { placeholder?: string } = {}) => (
    <Input
      id={id}
      value={draft[key]}
      aria-invalid={Boolean(problems[key])}
      onChange={(event) => change({ [key]: event.target.value })}
      {...extra}
    />
  )
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      {!entry && (
        <Field label={t`Dienst`}>
          {(id) => (
            <Select
              id={id}
              label={t`Dienst`}
              value={draft.kind}
              options={kinds.map((kind) => ({ value: kind, label: ENTRY_TITLE[kind] }))}
              onChange={(kind) => setDraft({ ...empty(kind), client: draft.client })}
              className="h-9 w-full"
            />
          )}
        </Field>
      )}
      <div className="text-sm">
        <p className="text-soft">
          {text}{' '}
          {url && (
            <a href={url} target="_blank" rel="noreferrer" className="text-ink underline underline-offset-4">
              {t`Dorthin`}
            </a>
          )}
        </p>
        <p className="mt-2 flex items-center gap-1">
          <span className="min-w-0 font-mono text-xs break-all">{address}</span>
          <CopyButton text={address} />
        </p>
      </div>
      {draft.kind === 'oidc' && (
        <>
          <Field label={t`Name`} error={problems.title} hint={t`Er steht auf dem Knopf bei der Anmeldung.`}>
            {(id) => input(id, 'title', { placeholder: 'Authentik' })}
          </Field>
          <Field label={t`Aussteller`} error={problems.issuer} hint={t`Die Adresse, unter der /.well-known/openid-configuration liegt.`}>
            {(id) => input(id, 'issuer', { placeholder: 'https://auth.example.com' })}
          </Field>
        </>
      )}
      <Field label={t`Client-ID`} error={problems.client}>
        {(id) => input(id, 'client')}
      </Field>
      <Field label={t`Client-Secret`} error={problems.secret}>
        {(id) => <SecretInput id={id} stored={entry !== null} value={secret} onChange={(event) => setSecret(event.target.value)} />}
      </Field>
      <div className="flex items-start justify-between gap-6 border-t border-line pt-5 text-sm">
        <span>
          <span className="font-medium">{t`Neue Konten zulassen`}</span>
          <span className="block text-xs text-faint">
            {draft.join
              ? t`Jede Person mit einem Konto dort kommt herein und bekommt, was du hier festlegst.`
              : t`Nur wer hier schon ein Konto hat und es verbindet, kommt so herein.`}
          </span>
        </span>
        <Switch label={t`Neue Konten zulassen`} checked={draft.join} onChange={(join) => change({ join })} />
      </div>
      {draft.join && (
        <>
          {has(me, 'people') && (roles.data ?? []).length > 0 && (
            <Field label={t`Rolle`}>
              {(id) => (
                <Select
                  id={id}
                  label={t`Rolle`}
                  value={draft.role ?? ''}
                  options={[{ value: '', label: t`Keine Rolle` }, ...roles.data!.map(({ id, name }) => ({ value: id, label: name }))]}
                  onChange={(role) => change({ role: role || null })}
                  className="h-9 w-full"
                />
              )}
            </Field>
          )}
          <QuotaFields quota={draft.quota} onChange={(quota) => change({ quota })} />
        </>
      )}
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>
          {t`Speichern`}
        </Button>
      </div>
    </form>
  )
}

function Entries() {
  const found = useApi<{ entries: EntrySettings[]; back: string }>('settings/entries')
  const [form, setForm] = useState<{ entry: EntrySettings | null } | null>(null)
  const remove = useSend((kind: string) => send('DELETE', `settings/entries/${kind}`), ['settings', 'session'])
  const kinds = ENTRY_KINDS.filter((kind) => !found.data?.entries.some((entry) => entry.kind === kind))
  return (
    <Page
      title={t`Anmeldung`}
      intro={t`Lass Personen mit einem Konto herein, das sie schon haben. Mit Passwort oder Passkey geht es weiterhin.`}
      actions={
        kinds.length > 0 && (
          <Button look="solid" icon={<Plus size={14} />} onClick={() => setForm({ entry: null })}>
            {t`Dienst hinzufügen`}
          </Button>
        )
      }
    >
      <Loaded query={found}>
        {({ entries, back }) => (
          <Section>
            {entries.length > 0 ? (
              <ul>
                {entries.map((entry) => (
                  <li key={entry.kind} className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line py-4 text-sm">
                    <span className="min-w-0 flex-1 basis-56">
                      <span className="block font-medium">{entry.title}</span>
                      <span className="block truncate text-xs text-faint">{entry.issuer || entry.client}</span>
                    </span>
                    <StatusMark tone={entry.join ? 'ok' : 'off'} title={entry.join ? t`Neue Konten erlaubt` : t`Nur verbundene Konten`} />
                    <span className="flex gap-1">
                      <Button look="quiet" onClick={() => setForm({ entry })}>{t`Bearbeiten`}</Button>
                      <Confirm
                        trigger={<Button look="quiet">{t`Entfernen`}</Button>}
                        title={t`${entry.title} entfernen?`}
                        text={t`Alle Verbindungen zu diesem Dienst gehen verloren. Wer weder Passwort noch Passkey hat, kommt nicht mehr hinein.`}
                        action={t`Entfernen`}
                        onConfirm={() => remove.mutateAsync(entry.kind).then(() => undefined, complain)}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty title={t`Noch kein Dienst`}>
                {t`Discord, GitHub, Google oder ein eigener Dienst mit OpenID Connect. Mit Kontingent legen neue Personen gleich eigene Server an.`}
              </Empty>
            )}
            <Dialog open={form !== null} onClose={() => setForm(null)} title={form?.entry?.title ?? t`Dienst hinzufügen`}>
              {form && <EntryForm entry={form.entry} kinds={[...kinds]} back={back} onDone={() => setForm(null)} />}
            </Dialog>
          </Section>
        )}
      </Loaded>
    </Page>
  )
}

export const EntriesPage = () => (
  <Only right="settings" title={t`Anmeldung`}>
    <Entries />
  </Only>
)
