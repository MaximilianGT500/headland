import { MoreHorizontal } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { DepotInfo, DepotServer, Job, PanelSettings } from '@shared/types.ts'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { ago, count, plural } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { SOFTWARE_NAME } from '../lib/words.ts'
import { Button, Choice, Field, Input, SecretInput, Textarea } from '../ui/controls.tsx'
import { Empty, Facts, Loaded, Section } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Menu, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'

const KINDS = [
  { value: 's3' as const, label: t`S3-Speicher` },
  { value: 'sftp' as const, label: 'SFTP' },
]

function DepotForm({ depot, onDone }: { depot: DepotInfo | null; onDone: () => void }) {
  const [draft, setDraft] = useState({
    kind: depot?.kind ?? ('s3' as DepotInfo['kind']),
    endpoint: depot?.kind === 's3' ? depot.address : '',
    host: depot?.kind === 'sftp' ? depot.address : '',
    port: String(depot?.kind === 'sftp' ? depot.port : 22),
    region: depot?.region ?? '',
    bucket: depot?.bucket ?? '',
    folder: depot?.folder ?? 'headland',
    user: depot?.user ?? '',
    print: depot?.print ?? '',
    secret: '',
    phrase: '',
  })
  const change = (patch: Partial<typeof draft>) => setDraft((before) => ({ ...before, ...patch }))
  const save = useSend(() => send('PUT', 'settings/depot', draft), ['settings'])
  const problems = fieldsOf(save.error)
  const kept = depot?.kind === draft.kind
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        onDone()
        notify(t`Fernsicherung eingerichtet`, t`Vorhandene Backups werden jetzt übertragen.`)
      },
      onError: complainOutsideFields,
    })
  }
  const text =
    (key: 'endpoint' | 'host' | 'port' | 'region' | 'bucket' | 'folder' | 'user' | 'print', example?: string) => (id: string) => (
      <Input
        id={id}
        value={draft[key]}
        placeholder={example}
        aria-invalid={Boolean(problems[key])}
        onChange={(event) => change({ [key]: event.target.value })}
        className="font-mono text-xs"
      />
    )
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      <div className="flex">
        <Choice label={t`Wohin`} value={draft.kind} options={KINDS} onChange={(kind) => change({ kind })} />
      </div>
      {draft.kind === 's3' ? (
        <>
          <Field
            label={t`Adresse`}
            error={problems.endpoint}
            hint={t`Den Endpunkt nennt dein Anbieter, zum Beispiel Hetzner, Backblaze, Cloudflare, AWS oder dein eigenes MinIO.`}
          >
            {text('endpoint', 'https://s3.eu-central-1.amazonaws.com')}
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Bucket" error={problems.bucket}>
              {text('bucket', 'emis-backups')}
            </Field>
            <Field label={t`Region`} error={problems.region}>
              {text('region', 'eu-central-1')}
            </Field>
          </div>
          <Field label={t`Zugangsschlüssel`} error={problems.user}>
            {text('user')}
          </Field>
          <Field label={t`Geheimer Schlüssel`} error={problems.secret}>
            {(id) => (
              <SecretInput
                id={id}
                stored={kept}
                value={draft.secret}
                aria-invalid={Boolean(problems.secret)}
                onChange={(event) => change({ secret: event.target.value })}
              />
            )}
          </Field>
        </>
      ) : (
        <>
          <div className="grid gap-5 sm:grid-cols-[1fr_7rem]">
            <Field label={t`Rechner`} error={problems.host}>
              {text('host', 'nas.example.com')}
            </Field>
            <Field label={t`Port`} error={problems.port}>
              {text('port')}
            </Field>
          </div>
          <Field label={t`Name`} error={problems.user}>
            {text('user', 'emi')}
          </Field>
          <Field
            label={t`Passwort oder privater SSH-Schlüssel`}
            error={problems.secret}
            hint={kept ? t`Leer lassen, dann bleibt es beim gespeicherten.` : t`Einen Schlüssel fügst du mit allen Zeilen ein.`}
          >
            {(id) => (
              <Textarea
                id={id}
                rows={2}
                value={draft.secret}
                autoComplete="off"
                aria-invalid={Boolean(problems.secret)}
                onChange={(event) => change({ secret: event.target.value })}
                className="font-mono text-xs"
              />
            )}
          </Field>
          {kept && (
            <Field
              label={t`Fingerabdruck`}
              error={problems.print}
              hint={t`Hat der Rechner einen neuen, leer das Feld. Headland merkt sich dann den jetzigen.`}
            >
              {text('print')}
            </Field>
          )}
        </>
      )}
      <Field label={t`Ordner`} error={problems.folder} hint={t`Darin legt Headland für jeden Server einen eigenen an.`}>
        {text('folder', 'headland')}
      </Field>
      <Field
        label={t`Passphrase`}
        error={problems.phrase}
        hint={t`Damit ist alles verschlüsselt, bevor es diesen Rechner verlässt. Heb sie gut auf, ohne sie öffnet niemand die Backups. Leer heißt unverschlüsselt.`}
      >
        {(id) => (
          <SecretInput
            id={id}
            stored={kept && depot.sealed}
            value={draft.phrase}
            aria-invalid={Boolean(problems.phrase)}
            onChange={(event) => change({ phrase: event.target.value })}
          />
        )}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>
          {t`Prüfen und speichern`}
        </Button>
      </div>
    </form>
  )
}

function DepotServers() {
  const list = useApi<DepotServer[]>('settings/depot/servers')
  const [doomed, setDoomed] = useState<DepotServer | null>(null)
  const bring = useSend((id: string) => send<{ job: Job }>('POST', `settings/depot/servers/${id}`), [])
  const remove = useSend(
    ({ id, name }: DepotServer) => send<{ job: Job }>('DELETE', `settings/depot/servers/${id}?name=${encodeURIComponent(name)}`),
    [],
  )
  const columns: Column<DepotServer>[] = [
    {
      key: 'name',
      title: t`Server`,
      sort: (row) => row.name,
      render: (row) => (
        <span className="grid min-w-0">
          <span className="truncate font-medium">{row.name}</span>
          <span className="truncate text-xs text-faint">{`${SOFTWARE_NAME[row.software]} ${row.version}`}</span>
        </span>
      ),
    },
    {
      key: 'count',
      title: t`Backups`,
      align: 'right',
      sort: (row) => row.backups,
      render: (row) => count(row.backups),
      cell: 'text-soft',
      className: '@max-[34rem]:hidden',
    },
    {
      key: 'last',
      title: t`Das letzte`,
      align: 'right',
      sort: (row) => row.last,
      render: (row) => (row.last ? ago(row.last) : '–'),
      cell: 'text-soft whitespace-nowrap',
      className: '@max-[26rem]:hidden',
    },
    {
      key: 'act',
      title: '',
      align: 'right',
      render: (row) =>
        row.here ? (
          <StatusMark tone="ok" title={t`Ist hier`} />
        ) : (
          <span className="flex justify-end gap-1">
            <Button
              busy={bring.isPending && bring.variables === row.id}
              onClick={() => bring.mutate(row.id, { onSuccess: () => notify(t`${row.name} kommt zurück`), onError: complain })}
            >
              {t`Zurückholen`}
            </Button>
            <Menu
              label={t`Aktionen für ${row.name}`}
              trigger={<Button look="quiet" icon={<MoreHorizontal size={16} />} />}
              items={[{ label: t`Dort löschen`, danger: true, onPick: () => setDoomed(row) }]}
            />
          </span>
        ),
    },
  ]
  return (
    <Section title={t`Server in der Fernsicherung`}>
      <Loaded query={list}>
        {(rows) =>
          rows.length > 0 ? (
            <Table label={t`Server in der Fernsicherung`} rows={rows} columns={columns} id={(row) => row.id} />
          ) : (
            <Empty title={t`Dort liegt noch nichts`}>{t`Nach dem nächsten Backup steht der erste Server hier.`}</Empty>
          )
        }
      </Loaded>
      <p className="max-w-prose pt-5 text-xs text-faint">
        {t`Löschst du einen Server, bleiben seine Backups dort liegen. Auf einem neuen Rechner richtest du dieselbe Fernsicherung ein und holst alles zurück.`}
      </p>
      <Confirm
        asked={doomed !== null}
        onClose={() => setDoomed(null)}
        title={t`Backups von ${doomed?.name ?? ''} löschen?`}
        text={t`Dann gibt es diesen Server nirgends mehr. Das lässt sich nicht rückgängig machen.`}
        action={t`Löschen`}
        onConfirm={() => remove.mutateAsync(doomed!).then(() => undefined, complain)}
      />
    </Section>
  )
}

export function DepotView() {
  const settings = useApi<PanelSettings>('settings')
  const [editing, setEditing] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const leave = useSend(() => send('DELETE', 'settings/depot'), ['settings'])
  return (
    <Loaded query={settings}>
      {({ depot }) => (
        <>
          <Section
            title={t`Fernsicherung`}
            first
            actions={
              depot && (
                <span className="flex gap-2">
                  <Button onClick={() => setLeaving(true)}>{t`Ausschalten`}</Button>
                  <Button onClick={() => setEditing(true)}>{t`Ändern`}</Button>
                </span>
              )
            }
          >
            {depot ? (
              <Facts
                items={[
                  [
                    t`Ziel`,
                    depot.kind === 's3' ? t`Bucket ${depot.bucket} bei ${new URL(depot.address).host}` : `${depot.user}@${depot.address}`,
                  ],
                  [t`Ordner`, depot.folder || '/'],
                  [
                    t`Verschlüsselt`,
                    depot.sealed ? (
                      <StatusMark key="sealed" tone="ok" title={t`Ja`} />
                    ) : (
                      <StatusMark key="sealed" tone="wait" title={t`Nein`} />
                    ),
                  ],
                ]}
              />
            ) : (
              <Empty
                title={t`Deine Backups liegen nur auf diesem Rechner`}
                action={
                  <Button look="solid" onClick={() => setEditing(true)}>
                    {t`Fernsicherung einrichten`}
                  </Button>
                }
              >
                {t`Geht er kaputt, sind auch sie weg. Headland kann jedes Backup zusätzlich verschlüsselt zu einem S3-Speicher oder über SFTP auf einen anderen Rechner legen.`}
              </Empty>
            )}
          </Section>
          {depot && <DepotServers />}
          <Dialog open={editing} onClose={() => setEditing(false)} title={t`Fernsicherung einrichten`}>
            {editing && <DepotForm depot={depot} onDone={() => setEditing(false)} />}
          </Dialog>
          <Confirm
            asked={leaving}
            onClose={() => setLeaving(false)}
            title={t`Fernsicherung ausschalten?`}
            text={t`Was dort schon liegt, bleibt liegen. Neue Backups gibt es dann nur noch auf diesem Rechner.`}
            action={t`Ausschalten`}
            onConfirm={() => leave.mutateAsync().then(() => undefined, complain)}
          />
        </>
      )}
    </Loaded>
  )
}
