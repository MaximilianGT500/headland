import { Gauge } from 'lucide-react'
import { useState } from 'react'
import type { BrakePart, Brakes, Job, Server } from '@shared/types.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { ago, percent, plural } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { BRAKE } from '../lib/words.ts'
import { Button } from '../ui/controls.tsx'
import { Empty, Loaded, Section } from '../ui/layout.tsx'
import { Meter } from '../ui/marks.tsx'
import { complain } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'
import { useServerJob } from './server.tsx'

const toneOf = (share: number) => (share >= 0.4 ? 'fail' : share >= 0.2 ? 'wait' : 'ok')
const titleOf = ({ area, name }: BrakePart) => (area ? BRAKE[area].title : name)

const COLUMNS: Column<BrakePart>[] = [
  {
    key: 'name',
    title: t`Was`,
    render: (row) => (
      <span className="grid">
        <span className="font-medium">{titleOf(row)}</span>
        {row.area && <span className="text-xs text-faint">{BRAKE[row.area].hint}</span>}
      </span>
    ),
  },
  {
    key: 'share',
    title: t`Anteil an der Zeit`,
    align: 'right',
    sort: (row) => row.share,
    render: (row) => (
      <span className="flex items-center justify-end gap-3">
        <Meter share={row.share} tone={toneOf(row.share)} label={titleOf(row)} className="w-32 @max-[34rem]:hidden" />
        <span className="w-14">{percent(row.share)}</span>
      </span>
    ),
  },
]

function Findings({ brakes }: { brakes: Brakes }) {
  const [open, setOpen] = useState<string | null>(null)
  const { busy, parts, players, seconds, at } = brakes
  return (
    <>
      <p className="max-w-prose pb-5 text-sm text-soft">
        {t`Der Server hat ${percent(busy)} der Zeit gearbeitet, gemessen ${ago(at)} über ${plural(seconds, t`Sekunde`, t`Sekunden`)} mit ${plural(players, t`Spieler`, t`Spielern`)}. Bei 100 % kommt er nicht mehr hinterher und es ruckelt.`}
      </p>
      {parts.length > 0 && (
        <Table
          label={t`Was bremst`}
          rows={parts}
          columns={COLUMNS}
          id={(row) => row.name}
          active={open}
          onOpen={(row) => setOpen(open === row.name ? null : row.name)}
          detail={(row) =>
            open === row.name && (
              <ul className="grid gap-1.5 py-3 font-mono text-xs text-soft">
                {row.methods.map(({ name, share }) => (
                  <li key={name} className="flex gap-4">
                    <span className="min-w-0 flex-1 break-all">{name}</span>
                    <span className="num">{percent(share)}</span>
                  </li>
                ))}
              </ul>
            )
          }
        />
      )}
    </>
  )
}

export function BrakesSection({ server }: { server: Server }) {
  const area = `servers/${server.id}/brakes`
  const brakes = useApi<Brakes | null>(area)
  const start = useSend(() => send<{ job: Job }>('POST', area, { seconds: 30 }), [])
  const job = useServerJob(server.id)
  const up = server.state === 'running'
  return (
    <Section
      title={t`Was bremst?`}
      actions={
        <Button
          icon={<Gauge size={14} />}
          busy={start.isPending}
          disabled={!up || Boolean(job)}
          title={up ? undefined : t`Dafür muss der Server laufen.`}
          onClick={() => start.mutate(undefined, { onError: complain })}
        >
          {t`30 Sekunden messen`}
        </Button>
      }
    >
      <Loaded query={brakes}>
        {(data) =>
          data ? (
            <Findings brakes={data} />
          ) : (
            <Empty title={t`Noch nicht gemessen`}>
              {t`Headland schaut dem Server eine halbe Minute zu und zeigt dann, welches Plugin, welcher Mod oder welcher Teil des Spiels die meiste Zeit braucht. Spieler merken davon nichts.`}
            </Empty>
          )
        }
      </Loaded>
    </Section>
  )
}
