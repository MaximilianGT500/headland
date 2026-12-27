import { Database, MoreHorizontal, Plus } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import type { DatabasesState, Job, ServerDatabase, ServerDetail } from '@shared/types.ts'
import { ServerPage, useServerJob } from '../app/server.tsx'
import { useUploads } from '../app/uploads.ts'
import { fieldsOf, saveFile, send, useApi, useSend } from '../lib/api.ts'
import { bytes, count, date } from '../lib/format.ts'
import { useFilters } from '../lib/search.ts'
import { say, t } from '../lib/i18n.ts'
import { Button, CopyButton, Field, Input } from '../ui/controls.tsx'
import { Empty, Facts, Loaded, Notice, Notices, Section } from '../ui/layout.tsx'
import { Progress } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Drawer, Menu, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'

const COLUMNS: Column<ServerDatabase>[] = [
  {
    key: 'name',
    title: t`Name`,
    sort: (row) => row.name,
    render: (row) => (
      <span className="grid min-w-0">
        <span className="font-medium">{row.name}</span>
        <span className="truncate font-mono text-xs text-faint">{row.full}</span>
      </span>
    ),
  },
  {
    key: 'tables',
    title: t`Tabellen`,
    align: 'right',
    sort: (row) => row.tables ?? 0,
    render: (row) => (row.tables === null ? '–' : count(row.tables)),
    cell: 'text-soft',
    className: '@max-[30rem]:hidden',
  },
  {
    key: 'size',
    title: t`Größe`,
    align: 'right',
    sort: (row) => row.size ?? 0,
    render: (row) => (row.size === null ? '–' : bytes(row.size)),
    cell: 'text-soft whitespace-nowrap',
  },
  {
    key: 'created',
    title: t`Angelegt`,
    align: 'right',
    sort: (row) => row.createdAt,
    render: (row) => date(row.createdAt),
    cell: 'text-soft whitespace-nowrap',
    className: '@max-[44rem]:hidden',
  },
]

function Copyable({ text }: { text: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className="min-w-0 font-mono text-xs break-all">{text}</span>
      <CopyButton text={text} />
    </span>
  )
}

function NewForm({ server, onDone }: { server: string; onDone: () => void }) {
  const [name, setName] = useState('')
  const add = useSend(() => send<{ job: Job }>('POST', `servers/${server}/databases`, { name }), [])
  const problems = fieldsOf(add.error)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    add.mutate(undefined, { onSuccess: onDone, onError: complainOutsideFields })
  }
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      <Field
        label={t`Name`}
        error={problems.name}
        hint={t`Zum Beispiel das Plugin, das sie benutzt. Kleinbuchstaben, Ziffern und Unterstriche.`}
      >
        {(id) => (
          <Input
            id={id}
            value={name}
            placeholder="luckperms"
            autoFocus
            aria-invalid={Boolean(problems.name)}
            onChange={(event) => setName(event.target.value)}
            className="font-mono"
          />
        )}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={add.isPending}>
          {t`Datenbank anlegen`}
        </Button>
      </div>
    </form>
  )
}

function DatabaseView({
  server,
  database,
  host,
  port,
  onGone,
}: {
  server: string
  database: ServerDatabase
  host: string
  port: number
  onGone: () => void
}) {
  const area = `servers/${server}/databases`
  const { name, full, password } = database
  const [asked, setAsked] = useState<'remove' | 'renew' | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const job = useServerJob(server)
  const renew = useSend(() => send('POST', `${area}/${name}/password`), [area])
  const remove = useSend(() => send('DELETE', `${area}/${name}`), [area])
  const uploads = useUploads(
    (file) => `${area}/${name}/upload?file=${encodeURIComponent(file.name)}`,
    () => undefined,
  )
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 pt-8 pb-6">
        <h2 className="mr-auto text-xl font-medium tracking-[-0.015em]">{name}</h2>
        <Button onClick={() => saveFile(`${area}/${name}/download`)}>{t`Herunterladen`}</Button>
        <Button
          disabled={Boolean(job)}
          title={job ? t`Erst muss „${say(job.title)}“ fertig werden` : undefined}
          onClick={() => picker.current?.click()}
        >
          {t`Einspielen`}
        </Button>
        <Menu
          label={t`Mehr`}
          trigger={<Button look="quiet" icon={<MoreHorizontal size={16} />} />}
          items={[
            { label: t`Neues Passwort`, onPick: () => setAsked('renew') },
            null,
            { label: t`Löschen`, danger: true, onPick: () => setAsked('remove') },
          ]}
        />
        <input
          ref={picker}
          type="file"
          accept=".sql,.gz"
          className="hidden"
          aria-label={t`SQL-Datei einspielen`}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])]
            event.target.value = ''
            if (files.length > 0) void uploads.start(files)
          }}
        />
      </div>
      {uploads.state && (
        <div className="pb-6 text-sm">
          <div className="mb-2 truncate">{uploads.state.name}</div>
          <Progress share={uploads.state.share} label={t`Hochladen`} />
        </div>
      )}
      <Section title={t`Zugangsdaten`}>
        <Facts
          items={[
            [t`Adresse`, <Copyable key="host" text={host} />],
            [t`Port`, String(port)],
            [t`Datenbank`, <Copyable key="full" text={full} />],
            [t`Benutzer`, <Copyable key="user" text={full} />],
            [t`Passwort`, <Copyable key="password" text={password} />],
          ]}
        />
        <p className="max-w-prose pt-5 text-xs text-faint">
          {t`Trag das in den Einstellungen des Plugins oder Mods ein. Die Adresse gilt für alle Server auf diesem Rechner, von außen ist die Datenbank nicht erreichbar.`}
        </p>
      </Section>
      <Section title={t`Für Plugins, die eine JDBC-Adresse wollen`}>
        <Copyable text={`jdbc:mariadb://${host}:${port}/${full}`} />
      </Section>
      <Confirm
        asked={asked === 'renew'}
        onClose={() => setAsked(null)}
        title={t`Neues Passwort für ${name}?`}
        text={t`Das alte gilt dann sofort nicht mehr. Trag das neue überall ein, wo es gebraucht wird.`}
        action={t`Neues Passwort`}
        onConfirm={() => renew.mutateAsync().then(() => notify(t`Neues Passwort gesetzt`), complain)}
      />
      <Confirm
        asked={asked === 'remove'}
        onClose={() => setAsked(null)}
        title={t`${name} löschen?`}
        text={t`Alle Tabellen darin sind dann weg. In früheren Backups bleibt sie enthalten.`}
        action={t`Löschen`}
        onConfirm={() => remove.mutateAsync().then(onGone, complain)}
      />
    </>
  )
}

function DatabaseList({ server }: { server: ServerDetail }) {
  const [search, setFilters] = useFilters()
  const [adding, setAdding] = useState(false)
  const state = useApi<DatabasesState>(`servers/${server.id}/databases`)
  const job = useServerJob(server.id)
  const add = (
    <Button
      look="solid"
      icon={<Plus size={14} />}
      disabled={Boolean(job)}
      title={job ? t`Erst muss „${say(job.title)}“ fertig werden` : undefined}
      onClick={() => setAdding(true)}
    >
      {t`Datenbank anlegen`}
    </Button>
  )
  return (
    <Loaded query={state}>
      {({ databases, host, port, problem }) => {
        const open = databases.find(({ name }) => name === search.open)
        return (
          <>
            {problem && (
              <Notices>
                <Notice tone="fail" title={t`MariaDB antwortet nicht`}>
                  {say(problem)}
                </Notice>
              </Notices>
            )}
            <Section title={t`Alle Datenbanken`} actions={add}>
              {databases.length > 0 ? (
                <>
                  <Table
                    label={t`Datenbanken`}
                    rows={databases}
                    columns={COLUMNS}
                    id={(row) => row.name}
                    onOpen={(row) => setFilters({ open: row.name })}
                    active={search.open ?? null}
                  />
                  <p className="max-w-prose pt-5 text-xs text-faint">{t`Jedes Backup des Servers enthält auch seine Datenbanken.`}</p>
                </>
              ) : (
                <Empty title={t`Noch keine Datenbank`}>
                  {t`Manche Plugins legen ihre Daten lieber in MariaDB ab als in Dateien. Headland startet sie bei der ersten Datenbank, in einem eigenen Container.`}
                </Empty>
              )}
            </Section>
            <Drawer open={Boolean(open)} onClose={() => setFilters({ open: '' })} title={t`Datenbank`}>
              {open && (
                <DatabaseView
                  key={open.name}
                  server={server.id}
                  database={open}
                  host={host}
                  port={port}
                  onGone={() => setFilters({ open: '' })}
                />
              )}
            </Drawer>
            <Dialog open={adding} onClose={() => setAdding(false)} title={t`Datenbank anlegen`}>
              {adding && <NewForm server={server.id} onDone={() => setAdding(false)} />}
            </Dialog>
          </>
        )
      }}
    </Loaded>
  )
}

export function DatabasesPage() {
  return (
    <ServerPage area="databases" title={t`Datenbanken`}>
      {(server) => <DatabaseList server={server} />}
    </ServerPage>
  )
}
