import { Link } from '@tanstack/react-router'
import { ChevronDown, MapPin, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { Holder, StockFind, StockLine, StockPlace, StockState } from '@shared/stock.ts'
import type { Job, ServerDetail } from '@shared/types.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { ago, count, plural } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { useJobs } from '../lib/live.ts'
import { useNames, type Names } from '../lib/names.ts'
import { useFilters } from '../lib/search.ts'
import { Button, CopyButton, SearchField } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Loaded, Section } from '../ui/layout.tsx'
import { Face, Progress } from '../ui/marks.tsx'
import { complain, Drawer } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'
import { dimensionOf } from './dimensions.ts'
import { CHEST, Pack, Slots, Thing } from './things.tsx'

const ROW = 9
const slotsFor = ({ items }: StockPlace) => {
  const most = items.reduce((top, { slot }) => Math.max(top, slot), 0)
  return most < ROW ? CHEST.slice(0, ROW) : Array.from({ length: Math.ceil((most + 1) / ROW) * ROW }, (_, slot) => slot)
}

function holderName({ kind, id, name }: Holder, names: Names): string {
  const who = name ?? id.slice(0, 8)
  if (kind === 'player') return t`Inventar von ${who}`
  if (kind === 'ender') return t`Endertruhe von ${who}`
  return name ?? names.nameOf('item', id)
}

function HolderMark({ server, holder, size = 24 }: { server: string; holder: Holder; size?: number }) {
  return holder.kind === 'player' || holder.kind === 'ender' ? (
    <Face uuid={holder.id} name={holder.name ?? ''} size={size} />
  ) : (
    <Thing server={server} item={{ id: holder.id }} size={size} />
  )
}

function PlaceRow({ server, place, names, onLeave }: { server: string; place: StockPlace; names: Names; onLeave: () => void }) {
  const [open, setOpen] = useState(false)
  const { count: here, dimension, items, kind, x, y, z } = place
  const person = kind === 'player' || kind === 'ender'
  const placed = kind !== 'ender' && dimension !== null
  const spot = `${x} ${y} ${z}`
  const title = holderName(place, names)
  return (
    <li className="border-b border-line py-3 text-sm">
      <div className="flex items-center gap-3">
        <HolderMark server={server} holder={place} size={28} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{title}</span>
          {placed && <span className="num block text-xs text-faint">{[dimensionOf(dimension), `${x} / ${y} / ${z}`].join(', ')}</span>}
        </span>
        <span className="num font-medium">{count(here)}</span>
        <Button
          look="quiet"
          aria-expanded={open}
          aria-label={t`Inhalt von ${title}`}
          icon={<ChevronDown size={16} className={cx('transition-transform duration-150', open && 'rotate-180')} />}
          onClick={() => setOpen(!open)}
        />
      </div>
      {open && (
        <div className="grid gap-4 pt-4 sm:pl-10">
          <div className="max-w-md">
            {kind === 'player' ? (
              <Pack server={server} items={items} names={names} />
            ) : (
              <Slots server={server} items={items} slots={slotsFor(place)} names={names} label={title} />
            )}
          </div>
          <span className="flex flex-wrap items-center gap-2">
            {placed && (
              <Link
                to="/server/$id/karte"
                params={{ id: server }}
                search={{ dimension, spot } as never}
                onClick={onLeave}
                className="inline-flex items-center gap-2 text-sm underline underline-offset-4 hover:text-soft"
              >
                <MapPin size={14} />
                {t`Auf der Karte zeigen`}
              </Link>
            )}
            {person ? (
              <Link
                to="/server/$id/spieler"
                params={{ id: server }}
                search={{ open: place.id } as never}
                className="text-sm underline underline-offset-4 hover:text-soft"
              >
                {t`Zum Spieler`}
              </Link>
            ) : (
              <CopyButton text={spot} label={t`Koordinaten kopieren`} />
            )}
          </span>
        </div>
      )}
    </li>
  )
}

function Places({ server, item, names, onLeave }: { server: string; item: string; names: Names; onLeave: () => void }) {
  const find = useApi<StockFind>(`servers/${server}/stock/places`, { item })
  return (
    <>
      <div className="flex items-center gap-4 pt-8 pb-6">
        <Thing server={server} item={{ id: item }} size={44} />
        <div className="min-w-0">
          <h2 className="text-xl font-medium tracking-[-0.015em]">{names.nameOf('item', item)}</h2>
          {find.data && (
            <p className="num text-sm text-soft">
              {t`${plural(find.data.count, t`Stück`, t`Stück¦mehrere`)} an ${plural(find.data.holders, t`Stelle¦eine`, t`Stellen`)}`}
            </p>
          )}
        </div>
      </div>
      <Loaded query={find}>
        {({ holders, places }) =>
          places.length === 0 ? (
            <Empty title={t`Davon gibt es hier nichts`}>{t`Beim letzten Zählen lag das nirgends.`}</Empty>
          ) : (
            <>
              <ul className="border-t border-line">
                {places.map((place, index) => (
                  <PlaceRow key={index} server={server} place={place} names={names} onLeave={onLeave} />
                ))}
              </ul>
              {holders > places.length && (
                <p className="pt-4 text-sm text-faint">{t`Dazu ${count(holders - places.length)} Stellen, an denen weniger liegt.`}</p>
              )}
            </>
          )
        }
      </Loaded>
    </>
  )
}

export function StockList({ server }: { server: ServerDetail }) {
  const [search, setFilters] = useFilters()
  const names = useNames(server.id)
  const area = `servers/${server.id}/stock`
  const stock = useApi<StockState>(area)
  const [mine, setMine] = useState<string | null>(null)
  const work = useJobs().find(({ id, state }) => id === mine && state === 'running')
  const start = useSend(() => send<{ job: Job }>('POST', area), [])
  const begin = () => start.mutate(undefined, { onSuccess: ({ job }) => setMine(job.id), onError: complain })
  const busy = start.isPending || work !== undefined
  const wanted = (search.q ?? '').toLowerCase()
  const progress = work && (
    <div className="max-w-md pb-5 text-sm">
      <p className="pb-2 text-soft">{say(work.step) || t`Startet`}</p>
      <Progress share={work.progress} label={say(work.title)} />
    </div>
  )
  const columns: Column<StockLine>[] = [
    {
      key: 'item',
      title: t`Gegenstand`,
      sort: (row) => names.nameOf('item', row.id),
      render: (row) => (
        <span className="flex items-center gap-3">
          <Thing server={server.id} item={{ id: row.id }} size={24} />
          <span className="min-w-0 truncate font-medium">{names.nameOf('item', row.id)}</span>
        </span>
      ),
    },
    { key: 'count', title: t`Anzahl`, align: 'right', sort: (row) => row.count, render: (row) => count(row.count) },
    {
      key: 'holders',
      title: t`Stellen`,
      align: 'right',
      sort: (row) => row.holders,
      render: (row) => count(row.holders),
      cell: 'text-soft',
      className: '@max-[34rem]:hidden',
    },
    {
      key: 'best',
      title: t`Am meisten`,
      render: (row) => (
        <span className="flex items-center gap-2.5 text-soft">
          <HolderMark server={server.id} holder={row.best} size={20} />
          <span className="min-w-0 truncate">
            {holderName(row.best, names)} <span className="num text-faint">{count(row.most)}</span>
          </span>
        </span>
      ),
      className: '@max-[52rem]:hidden',
    },
  ]
  return (
    <Loaded query={stock}>
      {({ at, holders, items, lines }) => {
        if (at === null)
          return (
            <>
              {progress}
              <Empty
                title={t`Wo liegt was?`}
                action={
                  <Button look="solid" busy={busy} onClick={begin}>
                    {t`Jetzt zählen`}
                  </Button>
                }
              >
                {t`Headland sieht in jede Kiste, jedes Fass, jede Lore und jedes Inventar und merkt sich, was dort liegt. In großen Welten dauert das beim ersten Mal ein paar Minuten, danach zählt nur noch, was sich geändert hat.`}
              </Empty>
            </>
          )
        const rows = lines.filter(({ id }) => `${names.nameOf('item', id)} ${id}`.toLowerCase().includes(wanted))
        return (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-5">
              <SearchField
                value={search.q ?? ''}
                onChange={(q) => setFilters({ q })}
                placeholder={t`Gegenstand`}
                className="w-full sm:w-60"
              />
              <span className="num text-sm text-faint">
                {t`${plural(items, t`Stück`, t`Stück¦mehrere`)} an ${plural(holders, t`Stelle¦eine`, t`Stellen`)}, gezählt ${ago(at)}`}
              </span>
              <Button className="ml-auto" icon={<RefreshCw size={14} />} busy={busy} onClick={begin}>
                {t`Neu zählen`}
              </Button>
            </div>
            {progress}
            {rows.length > 0 ? (
              <Table
                label={t`Gegenstände`}
                rows={rows}
                columns={columns}
                id={(row) => row.id}
                active={search.item ?? null}
                onOpen={(row) => setFilters({ item: row.id })}
              />
            ) : (
              <Empty
                title={lines.length === 0 ? t`Alle Kisten sind leer` : t`Davon gibt es hier nichts`}
                action={lines.length > 0 && <Button onClick={() => setFilters({ q: '' })}>{t`Filter leeren`}</Button>}
              />
            )}
            <Drawer open={Boolean(search.item)} onClose={() => setFilters({ item: '' })} title={t`Wo liegt was?`}>
              {search.item && (
                <Section first>
                  <Places key={search.item} server={server.id} item={search.item} names={names} onLeave={() => setFilters({ item: '' })} />
                </Section>
              )}
            </Drawer>
          </>
        )
      }}
    </Loaded>
  )
}
