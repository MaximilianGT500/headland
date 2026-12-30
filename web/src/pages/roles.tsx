import { MoreHorizontal, Plus } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import { RIGHT_IDS, type Right, type Role } from '@shared/rights.ts'
import type { Level } from '@shared/types.ts'
import { AdminOnly } from '../app/session.tsx'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { count } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { LEVEL, RIGHT, STAGES } from '../lib/words.ts'
import { Button, Checkbox, Field, Input, Select } from '../ui/controls.tsx'
import { Empty, Loaded, Page, Section } from '../ui/layout.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Menu, notify } from '../ui/overlay.tsx'
import { Table } from '../ui/table.tsx'

const EVERY: { value: Level | ''; label: string }[] = [
  { value: '', label: t`Nur zugeteilte` },
  ...STAGES.map(({ value, label }) => ({ value, label: t`Alle: ${label}` })),
]

function RoleForm({ role, onDone }: { role: Role | null; onDone: () => void }) {
  const [name, setName] = useState(role?.name ?? '')
  const [rights, setRights] = useState<Right[]>(role?.rights ?? [])
  const [every, setEvery] = useState<Level | ''>(role?.every ?? '')
  const save = useSend(
    () => send(role ? 'PUT' : 'POST', role ? `roles/${role.id}` : 'roles', { name, rights, every: every || null }),
    ['roles', 'users', 'admin'],
  )
  const problems = fieldsOf(save.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        onDone()
        notify(t`Rolle gespeichert`, name)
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
            value={name}
            placeholder={t`Moderation`}
            aria-invalid={Boolean(problems.name)}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <div className="text-sm">
        <span className="font-medium">{t`Verwaltung`}</span>
        <ul className="mt-1.5">
          {RIGHT_IDS.map((right) => (
            <li key={right} className="flex items-start gap-3 border-t border-line py-2.5">
              <span className="mt-0.5">
                <Checkbox
                  label={RIGHT[right].title}
                  checked={rights.includes(right)}
                  onChange={(on) => setRights(on ? [...rights, right] : rights.filter((entry) => entry !== right))}
                />
              </span>
              <span>
                {RIGHT[right].title}
                <span className="block text-xs text-faint">{RIGHT[right].hint}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <Field label={t`Server¦mehrere`} hint={every ? LEVEL[every].hint : t`Welche das sind, legst du bei jeder Person fest.`}>
        {(id) => <Select id={id} label={t`Server¦mehrere`} value={every} options={EVERY} onChange={setEvery} className="h-9 w-full" />}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>
          {role ? t`Speichern` : t`Rolle anlegen`}
        </Button>
      </div>
    </form>
  )
}

function Roles() {
  const roles = useApi<Role[]>('roles')
  const [form, setForm] = useState<{ role: Role | null } | null>(null)
  const [doomed, setDoomed] = useState<Role | null>(null)
  const remove = useSend((id: string) => send('DELETE', `roles/${id}`), ['roles', 'users', 'admin'])
  return (
    <Page
      title={t`Rollen`}
      intro={t`Eine Rolle öffnet Bereiche der Verwaltung, ohne gleich alles freizugeben. Administratoren brauchen keine.`}
      actions={
        <Button look="solid" icon={<Plus size={14} />} onClick={() => setForm({ role: null })}>
          {t`Rolle anlegen`}
        </Button>
      }
    >
      <Loaded query={roles}>
        {(rows) => (
          <Section>
            {rows.length > 0 ? (
              <Table
                label={t`Rollen`}
                rows={rows}
                id={({ id }) => id}
                onOpen={(role) => setForm({ role })}
                columns={[
                  {
                    key: 'name',
                    title: t`Name`,
                    sort: (row) => row.name,
                    render: (row) => <span className="font-medium">{row.name}</span>,
                  },
                  {
                    key: 'rights',
                    title: t`Verwaltung`,
                    render: (row) => row.rights.map((right) => RIGHT[right].title).join(', ') || '–',
                    cell: 'text-soft',
                    className: '@max-[34rem]:hidden',
                  },
                  {
                    key: 'every',
                    title: t`Server¦mehrere`,
                    render: (row) => (row.every ? t`Alle: ${LEVEL[row.every].title}` : t`Nur zugeteilte`),
                    cell: 'text-soft',
                    className: '@max-[48rem]:hidden',
                  },
                  { key: 'people', title: t`Personen`, align: 'right', sort: (row) => row.people, render: (row) => count(row.people) },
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
                          { label: t`Bearbeiten`, onPick: () => setForm({ role: row }) },
                          null,
                          { label: t`Löschen`, danger: true, onPick: () => setDoomed(row) },
                        ]}
                      />
                    ),
                  },
                ]}
              />
            ) : (
              <Empty title={t`Noch keine Rolle`}>
                {t`Zum Beispiel für jemanden, der Personen einlädt, oder für eine Moderation mit Zugriff auf alle Server.`}
              </Empty>
            )}
          </Section>
        )}
      </Loaded>
      <Dialog open={form !== null} onClose={() => setForm(null)} title={form?.role?.name ?? t`Rolle anlegen`}>
        {form && <RoleForm role={form.role} onDone={() => setForm(null)} />}
      </Dialog>
      <Confirm
        asked={doomed !== null}
        onClose={() => setDoomed(null)}
        title={t`${doomed?.name ?? ''} löschen?`}
        text={t`Wer diese Rolle hat, verliert damit seine Rechte in der Verwaltung.`}
        action={t`Löschen`}
        onConfirm={() => remove.mutateAsync(doomed!.id).then(() => notify(t`Rolle gelöscht`, doomed?.name), complain)}
      />
    </Page>
  )
}

export const RolesPage = () => (
  <AdminOnly title={t`Rollen`}>
    <Roles />
  </AdminOnly>
)
