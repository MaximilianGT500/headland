import type { AuditEntry } from '@shared/types.ts'
import { Only } from '../app/session.tsx'
import { usePages } from '../lib/api.ts'
import { dateTime } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { Button } from '../ui/controls.tsx'
import { Empty, Loaded, Page } from '../ui/layout.tsx'
import { Table, type Column } from '../ui/table.tsx'

const columns = (all: boolean): Column<AuditEntry>[] => [
  { key: 'at', title: t`Zeit`, render: (row) => dateTime(row.at), cell: 'num text-soft whitespace-nowrap w-32' },
  { key: 'user', title: t`Wer`, render: (row) => row.user, cell: 'w-32', className: '@max-[34rem]:hidden' },
  {
    key: 'action',
    title: t`Was`,
    render: (row) => (
      <span className="grid">
        <span className="font-medium">{say(row.action)}</span>
        {row.detail && <span className="line-clamp-2 wrap-anywhere text-soft">{say(row.detail)}</span>}
        <span className="text-xs text-faint @min-[34rem]:hidden">{row.user}</span>
      </span>
    ),
    cell: '@max-[34rem]:w-full',
  },
  ...(all
    ? [
        {
          key: 'server',
          title: t`Server`,
          render: (row: AuditEntry) => row.serverName ?? '–',
          cell: 'text-soft w-44',
          className: '@max-[44rem]:hidden',
        },
      ]
    : []),
  {
    key: 'ip',
    title: t`IP-Adresse`,
    render: (row) => <span className="font-mono text-xs">{row.ip || '–'}</span>,
    cell: 'text-soft w-40',
    className: '@max-[60rem]:hidden',
  },
]

export function AuditTable({ path, all = false }: { path: string; all?: boolean }) {
  const entries = usePages<AuditEntry>(path)
  return (
    <Loaded query={entries}>
      {(rows) =>
        rows.length > 0 ? (
          <>
            <Table label={t`Protokoll`} rows={rows} columns={columns(all)} id={(row) => String(row.id)} dense />
            {entries.more && (
              <Button className="mt-4" busy={entries.loading} onClick={entries.more}>
                {t`Ältere laden`}
              </Button>
            )}
          </>
        ) : (
          <Empty title={t`Noch steht nichts im Protokoll`}>{t`Hier siehst du ein Jahr lang, wer wann was geändert hat.`}</Empty>
        )
      }
    </Loaded>
  )
}

function Audit() {
  return (
    <Page title={t`Protokoll`} intro={t`Wer hat wann was gemacht? Auch Zugriffe über die API stehen hier.`}>
      <AuditTable path="audit" all />
    </Page>
  )
}

export const AuditPage = () => (
  <Only right="audit" title={t`Protokoll`}>
    <Audit />
  </Only>
)
