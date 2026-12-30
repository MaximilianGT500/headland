import { MoreHorizontal, Plus } from 'lucide-react'
import { useNavigate } from '@tanstack/react-router'
import { useState, type SubmitEvent } from 'react'
import type { Template } from '@shared/types.ts'
import { Only } from '../app/session.tsx'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { date, gigabytes, plural } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { SOFTWARE_NAME } from '../lib/words.ts'
import { Button, Field, Input, Switch } from '../ui/controls.tsx'
import { Empty, Facts, Loaded, Page, Section } from '../ui/layout.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Menu, notify } from '../ui/overlay.tsx'
import { Table } from '../ui/table.tsx'

export const holds = ({ plan, software, version }: Template): [string, string][] => [
  [t`Software`, `${SOFTWARE_NAME[software]} ${version ?? ''}`.trim()],
  [t`Mods und Plugins`, plan.content.map(({ title }) => title).join(', ') || t`Keine`],
  [t`Aufgaben`, plan.tasks.map(({ name }) => name).join(', ') || t`Keine`],
  [t`Einstellungen`, t`Java, Backups, Neustart und die server.properties`],
]

function TemplateForm({ template, onDone }: { template: Template; onDone: () => void }) {
  const [name, setName] = useState(template.name)
  const [text, setText] = useState(template.text)
  const [newest, setNewest] = useState(template.version === null)
  const save = useSend(() => send('PUT', `templates/${template.id}`, { name, text, newest }), ['templates'])
  const problems = fieldsOf(save.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        onDone()
        notify(t`Vorlage gespeichert`, name)
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      <Field label={t`Name`} error={problems.name}>
        {(id) => <Input id={id} value={name} aria-invalid={Boolean(problems.name)} onChange={(event) => setName(event.target.value)} />}
      </Field>
      <Field label={t`Wofür`} hint={t`Steht beim Anlegen neben dem Namen.`} error={problems.text}>
        {(id) => <Input id={id} value={text} maxLength={300} onChange={(event) => setText(event.target.value)} />}
      </Field>
      {template.version !== null && (
        <div className="flex items-center justify-between gap-6 text-sm">
          {t`Immer die neueste Version vorschlagen`}
          <Switch label={t`Immer die neueste Version vorschlagen`} checked={newest} onChange={setNewest} />
        </div>
      )}
      <Facts items={holds(template)} />
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>
          {t`Speichern`}
        </Button>
      </div>
    </form>
  )
}

function Templates() {
  const navigate = useNavigate()
  const templates = useApi<Template[]>('templates')
  const [open, setOpen] = useState<Template | null>(null)
  const [doomed, setDoomed] = useState<Template | null>(null)
  const remove = useSend((id: string) => send('DELETE', `templates/${id}`), ['templates'])
  const create = (id: string) => void navigate({ to: '/server/neu', search: { view: 'vorlage', template: id } })
  return (
    <Page
      title={t`Vorlagen`}
      intro={t`Ein Server, der sich bewährt hat, als Muster für weitere: Software, Einstellungen, Mods oder Plugins und Aufgaben.`}
      actions={
        <Button icon={<Plus size={14} />} onClick={() => void navigate({ to: '/server' })}>
          {t`Server aussuchen`}
        </Button>
      }
    >
      <Loaded query={templates}>
        {(rows) => (
          <Section>
            {rows.length > 0 ? (
              <Table
                label={t`Vorlagen`}
                rows={rows}
                id={({ id }) => id}
                onOpen={setOpen}
                columns={[
                  {
                    key: 'name',
                    title: t`Name`,
                    sort: (row) => row.name,
                    render: (row) => (
                      <span className="grid min-w-0">
                        <span className="truncate font-medium">{row.name}</span>
                        <span className="truncate text-xs text-faint">{row.text}</span>
                      </span>
                    ),
                    cell: 'w-full max-w-0',
                  },
                  {
                    key: 'software',
                    title: t`Software`,
                    sort: (row) => row.software,
                    render: (row) => `${SOFTWARE_NAME[row.software]} ${row.version ?? ''}`,
                    cell: 'text-soft whitespace-nowrap',
                    className: '@max-[34rem]:hidden',
                  },
                  {
                    key: 'content',
                    title: t`Inhalt`,
                    render: (row) => plural(row.plan.content.length, t`Mod oder Plugin`, t`Mods oder Plugins`),
                    cell: 'text-soft whitespace-nowrap',
                    className: '@max-[48rem]:hidden',
                  },
                  {
                    key: 'memory',
                    title: 'RAM',
                    align: 'right',
                    sort: (row) => row.memory,
                    render: (row) => gigabytes(row.memory),
                    className: '@max-[42rem]:hidden',
                  },
                  {
                    key: 'at',
                    title: t`Angelegt`,
                    sort: (row) => row.createdAt,
                    render: (row) => date(row.createdAt),
                    cell: 'text-soft whitespace-nowrap',
                    className: '@max-[58rem]:hidden',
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
                          { label: t`Server damit anlegen`, onPick: () => create(row.id) },
                          { label: t`Bearbeiten`, onPick: () => setOpen(row) },
                          null,
                          { label: t`Löschen`, danger: true, onPick: () => setDoomed(row) },
                        ]}
                      />
                    ),
                  },
                ]}
              />
            ) : (
              <Empty title={t`Noch keine Vorlage`}>
                {t`Öffne einen Server und nimm im Menü „Als Vorlage speichern“. Welten und Spielerdaten bleiben dabei außen vor.`}
              </Empty>
            )}
          </Section>
        )}
      </Loaded>
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open?.name ?? ''}>
        {open && <TemplateForm template={open} onDone={() => setOpen(null)} />}
      </Dialog>
      <Confirm
        asked={doomed !== null}
        onClose={() => setDoomed(null)}
        title={t`${doomed?.name ?? ''} löschen?`}
        text={t`Server, die damit angelegt wurden, bleiben, wie sie sind.`}
        action={t`Löschen`}
        onConfirm={() => remove.mutateAsync(doomed!.id).then(() => notify(t`Vorlage gelöscht`, doomed?.name), complain)}
      />
    </Page>
  )
}

export const TemplatesPage = () => (
  <Only right="create" title={t`Vorlagen`}>
    <Templates />
  </Only>
)
