import { useState } from 'react'
import type { EventKind, GameEvent } from '@shared/types.ts'
import { usePages } from '../lib/api.ts'
import { dateTime } from '../lib/format.ts'
import { useLive } from '../lib/live.ts'
import { useFilters } from '../lib/search.ts'
import { say, t } from '../lib/i18n.ts'
import { EVENT, EVENTS } from '../lib/words.ts'
import { Button, SearchField, Select } from '../ui/controls.tsx'
import { Empty, Loaded } from '../ui/layout.tsx'
import { Table, type Column } from '../ui/table.tsx'

const KINDS: { value: EventKind | ''; label: string }[] = [{ value: '', label: t`Alles` }, ...EVENTS]

const COLUMNS: Column<GameEvent>[] = [
  { key: 'at', title: t`Zeit`, render: (row) => dateTime(row.at), cell: 'num text-soft whitespace-nowrap w-32' },
  { key: 'kind', title: t`Was`, render: (row) => EVENT[row.kind], cell: 'w-28 whitespace-nowrap' },
  { key: 'player', title: t`Wer`, render: (row) => row.player ?? '–', cell: 'w-40', className: '@max-[32rem]:hidden' },
  {
    key: 'text',
    title: t`Einzelheiten`,
    render: (row) => (
      <span className="break-words">
        {row.player && <span className="text-ink @min-[32rem]:hidden">{row.player} </span>}
        {say(row.text)}
      </span>
    ),
    cell: 'text-soft',
  },
]

function EventRows({ server, kind, player }: { server: string; kind: EventKind | ''; player: string }) {
  const [, setFilters] = useFilters()
  const events = usePages<GameEvent>(`servers/${server}/events`, { kind, player })
  const [fresh, setFresh] = useState<GameEvent[]>([])
  useLive<GameEvent>(`events:${server}`, (items) =>
    setFresh((before) =>
      [
        ...items
          .filter((item) => (!kind || item.kind === kind) && (!player || item.player?.toLowerCase() === player.toLowerCase()))
          .toReversed(),
        ...before,
      ].slice(0, 200),
    ),
  )
  return (
    <Loaded query={events}>
      {(rows) => {
        const known = new Set(rows.map(({ id }) => id))
        const all = [...fresh.filter(({ id }) => !known.has(id)), ...rows]
        if (all.length === 0)
          return kind || player ? (
            <Empty
              title={t`Dazu ist nichts passiert`}
              action={<Button onClick={() => setFilters({ kind: '', player: '' })}>{t`Filter leeren`}</Button>}
            />
          ) : (
            <Empty title={t`Noch ist nichts passiert`}>{t`Hier stehen Beitritte, Chat, Tode und Abstürze der letzten 30 Tage.`}</Empty>
          )
        return (
          <>
            <Table label={t`Ereignisse`} rows={all} columns={COLUMNS} id={(row) => String(row.id)} dense />
            {events.more && (
              <Button className="mt-4" busy={events.loading} onClick={events.more}>
                {t`Ältere laden`}
              </Button>
            )}
          </>
        )
      }}
    </Loaded>
  )
}

export function EventList({ server }: { server: string }) {
  const [search, setFilters] = useFilters()
  const kind = (search.kind ?? '') as EventKind | ''
  const player = search.player ?? ''
  return (
    <>
      <div className="flex flex-wrap gap-2 pb-5">
        <SearchField
          value={player}
          onChange={(next) => setFilters({ player: next })}
          placeholder={t`Genauer Spielername`}
          className="w-full sm:w-60"
        />
        <Select label={t`Art`} value={kind} options={KINDS} onChange={(next) => setFilters({ kind: next })} className="min-w-36" />
      </div>
      <EventRows key={`${kind}:${player}`} server={server} kind={kind} player={player} />
    </>
  )
}
