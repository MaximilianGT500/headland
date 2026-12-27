import type { Login } from '@shared/types.ts'
import { ago, dateTime } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { Button } from '../ui/controls.tsx'
import { Table } from '../ui/table.tsx'

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
]
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS X/, 'macOS'],
  [/Linux/, 'Linux'],
]
const match = (list: [RegExp, string][], text: string) => list.find(([pattern]) => pattern.test(text))?.[1]

export function deviceOf(agent: string): string {
  const [browser, system] = [match(BROWSERS, agent), match(SYSTEMS, agent)]
  return browser && system ? t`${browser} auf ${system}` : (browser ?? system ?? t`Unbekanntes Gerät`)
}

export function LoginTable({ rows, onEnd }: { rows: Login[]; onEnd?: (row: Login) => void }) {
  return (
    <Table
      label={t`Angemeldete Geräte`}
      rows={rows}
      id={(row) => row.id}
      columns={[
        {
          key: 'device',
          title: t`Gerät`,
          render: (row) => (
            <span className="grid">
              <span className="font-medium">
                {deviceOf(row.agent)}
                {row.own && <span className="font-normal text-faint"> {t`dieses hier`}</span>}
              </span>
              <span className="font-mono text-xs text-faint">{row.ip || '–'}</span>
            </span>
          ),
        },
        {
          key: 'since',
          title: t`Angemeldet seit`,
          render: (row) => dateTime(row.createdAt),
          cell: 'text-soft whitespace-nowrap',
          className: '@max-[34rem]:hidden',
        },
        { key: 'seen', title: t`Zuletzt da`, align: 'right', render: (row) => ago(row.seenAt), cell: 'text-soft whitespace-nowrap' },
        ...(onEnd
          ? [
              {
                key: 'end',
                title: '',
                align: 'right' as const,
                render: (row: Login) =>
                  !row.own && (
                    <Button look="quiet" onClick={() => onEnd(row)}>
                      {t`Abmelden`}
                    </Button>
                  ),
              },
            ]
          : []),
      ]}
    />
  )
}
