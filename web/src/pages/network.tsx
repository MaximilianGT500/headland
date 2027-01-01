import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import type { Text } from '@shared/speech.ts'
import type { Network, ServerDetail } from '@shared/types.ts'
import { useMe } from '../app/session.tsx'
import { ServerPage } from '../app/server.tsx'
import { get, send, useApi, useSend } from '../lib/api.ts'
import { rich, say, t } from '../lib/i18n.ts'
import { Button, CopyButton } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Loaded, SaveBar, Section } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, Menu, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'

interface Member {
  id: string
  name: string
  alias: string | null
  hint: Text | null
  node: string | null
}

function Members({ server, network }: { server: ServerDetail; network: Network }) {
  const me = useMe()
  const stored = {
    servers: network.servers.map(({ id }) => id),
    first: network.servers.find(({ first }) => first)?.id ?? network.servers[0]?.id ?? null,
  }
  const [draft, setDraft] = useState<typeof stored | null>(null)
  const { servers, first } = draft ?? stored
  const area = `servers/${server.id}/network`
  const save = useSend(() => send('PUT', area, { servers, first }), [area, 'servers'])
  const members: Member[] = servers.flatMap((id): Member[] => {
    const known = network.servers.find((entry) => entry.id === id)
    const free = network.free.find((entry) => entry.id === id)
    return known ? [known] : free ? [{ ...free, alias: null, hint: null }] : []
  })
  const open = [...network.free, ...network.servers].filter(({ id }) => !servers.includes(id))
  const columns: Column<Member>[] = [
    {
      key: 'name',
      title: t`Name`,
      render: (row) => (
        <span className="grid">
          <span className="font-medium">{row.name}</span>
          {row.node !== null && <span className="text-xs text-faint">{t`auf ${row.node || t`Hauptrechner`}`}</span>}
        </span>
      ),
    },
    {
      key: 'alias',
      title: t`Im Spiel`,
      render: (row) =>
        row.alias ? (
          <span className="font-mono text-xs">
            {t`/server`} {row.alias}
          </span>
        ) : (
          <span className="text-faint">{t`Nach dem Speichern`}</span>
        ),
      className: '@max-[40rem]:hidden',
    },
    {
      key: 'state',
      title: t`Zustand`,
      render: (row) =>
        row.hint ? (
          <StatusMark tone="wait" title={say(row.hint)} className="whitespace-normal" />
        ) : (
          <StatusMark tone="ok" title={t`Bereit`} />
        ),
      className: '@max-[32rem]:hidden',
    },
    {
      key: 'first',
      title: t`Hier fangen alle an`,
      align: 'right',
      render: (row) => (
        <label className="inline-flex cursor-pointer items-center p-1.5 has-focus-visible:outline-2 has-focus-visible:outline-ink">
          <input
            type="radio"
            name="first"
            aria-label={t`${row.name} zuerst`}
            checked={row.id === first}
            disabled={!me.admin}
            onChange={() => setDraft({ servers, first: row.id })}
            className="sr-only"
          />
          <span
            className={cx(
              'flex size-4 items-center justify-center rounded-full border',
              row.id === first ? 'border-bright' : 'border-edge',
            )}
          >
            {row.id === first && <span className="size-2 rounded-full bg-bright" />}
          </span>
        </label>
      ),
    },
    ...(me.admin
      ? [
          {
            key: 'remove',
            title: '',
            align: 'right' as const,
            cell: 'w-10',
            render: (row: Member) => (
              <Button
                look="quiet"
                aria-label={t`${row.name} herausnehmen`}
                icon={<X size={14} />}
                onClick={() => {
                  const left = servers.filter((id) => id !== row.id)
                  setDraft({ servers: left, first: first === row.id ? (left[0] ?? null) : first })
                }}
              />
            ),
          },
        ]
      : []),
  ]
  return (
    <Section
      title={t`Server hinter diesem Proxy`}
      actions={
        me.admin &&
        open.length > 0 && (
          <Menu
            label={t`Server hinzufügen`}
            trigger={<Button icon={<Plus size={14} />}>{t`Server hinzufügen`}</Button>}
            items={open.map(({ id, name, node }) => ({
              label: node === null ? name : t`${name}, auf ${node || t`Hauptrechner`}`,
              onPick: () => setDraft({ servers: [...servers, id], first: first ?? id }),
            }))}
          />
        )
      }
    >
      {members.length > 0 ? (
        <Table label={t`Server hinter diesem Proxy`} rows={members} columns={columns} id={(row) => row.id} />
      ) : (
        <Empty title={t`Noch hängt kein Server dahinter`}>
          {open.length > 0 ? t`Füg oben einen hinzu. Er muss dafür aus sein.` : t`Leg zuerst einen Server an, am besten mit Paper.`}
        </Empty>
      )}
      <p className="max-w-prose pt-5 text-sm text-soft">
        {rich(
          t`Spieler verbinden sich nur noch mit dem Proxy und wechseln dort mit <0>/server</0>. Headland schließt die Ports der Server dahinter und stellt Anmeldung und Weiterleitung bei Paper, Purpur und Folia selbst ein.`,
          [<span className="font-mono text-xs" />],
        )}
      </p>
      <SaveBar
        open={draft !== null}
        busy={save.isPending}
        onReset={() => setDraft(null)}
        onSave={() =>
          save.mutate(undefined, {
            onSuccess: () => {
              setDraft((now) => (now === draft ? null : now))
              notify(t`Netzwerk gespeichert`)
            },
            onError: complain,
          })
        }
      />
    </Section>
  )
}

function Secret({ server }: { server: ServerDetail }) {
  const [secret, setSecret] = useState<string | null>(null)
  return (
    <Section title={t`Kennwort für Mods`}>
      <p className="max-w-prose pb-4 text-sm text-soft">
        {t`Server mit Fabric, Quilt, Forge oder NeoForge brauchen einen Mod für die Weiterleitung. Trag dort dieses Kennwort ein und gib es niemandem sonst.`}
      </p>
      {secret ? (
        <span className="flex items-center gap-1">
          <span className="font-mono text-xs break-all">{secret}</span>
          <CopyButton text={secret} label={t`Kennwort kopieren`} />
        </span>
      ) : (
        <Button
          onClick={() =>
            void get<{ secret: string }>(`servers/${server.id}/network/secret`).then(({ secret: found }) => setSecret(found), complain)
          }
        >
          {t`Kennwort zeigen`}
        </Button>
      )}
    </Section>
  )
}

function NetworkView({ server }: { server: ServerDetail }) {
  const network = useApi<Network>(`servers/${server.id}/network`)
  return (
    <Loaded query={network}>
      {(data) => (
        <>
          <Members server={server} network={data} />
          <Secret server={server} />
        </>
      )}
    </Loaded>
  )
}

export function NetworkPage() {
  return (
    <ServerPage area="settings" title={t`Netzwerk`}>
      {(server) => <NetworkView server={server} />}
    </ServerPage>
  )
}
