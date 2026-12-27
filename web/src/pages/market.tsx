import { Download, ExternalLink } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Software } from '@shared/software.ts'
import { SOURCE_TITLE, type Hit, type Hits, type MarketKind, type PanelSettings, type Source } from '@shared/types.ts'
import { pictureOf, useApi } from '../lib/api.ts'
import { ago, count, plural } from '../lib/format.ts'
import { useFilters } from '../lib/search.ts'
import { rich, t } from '../lib/i18n.ts'
import { SIDE } from '../lib/words.ts'
import { Button, Choice, SearchField, Select } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Loaded } from '../ui/layout.tsx'
import { Picture } from '../ui/marks.tsx'

const PAGE = 20
const ORDERS = [
  { value: 'relevance' as const, label: t`Beliebteste` },
  { value: 'downloads' as const, label: t`Meiste Downloads` },
  { value: 'updated' as const, label: t`Zuletzt aktualisiert` },
]
const SOURCES = (Object.keys(SOURCE_TITLE) as Source[]).map((value) => ({ value, label: SOURCE_TITLE[value] }))

export function Market({
  kind,
  software,
  version,
  action,
  extra,
  admin,
}: {
  kind: MarketKind
  software: Software | null
  version: string | null
  action: (hit: Hit) => ReactNode
  extra?: ReactNode
  admin: boolean
}) {
  const [search, setFilters] = useFilters()
  const source = (search.source ?? 'modrinth') as Source
  const order = (search.order ?? 'relevance') as (typeof ORDERS)[number]['value']
  const page = Number(search.page ?? 0)
  const settings = useApi<PanelSettings>('settings', {}, admin && source === 'curseforge')
  const locked = source === 'curseforge' && settings.data?.curseforge === false
  const ready = source === 'modrinth' || !admin || settings.data?.curseforge === true
  const hits = useApi<Hits>(
    'market',
    { source, kind, q: search.q, order, page: page || undefined, software: software ?? undefined, version: version ?? undefined },
    ready,
  )
  return (
    <>
      <div className="flex flex-wrap gap-2 pb-5">
        <SearchField
          value={search.q ?? ''}
          onChange={(q) => setFilters({ q, page: '' })}
          placeholder={t`Suchen`}
          className="w-full sm:w-72"
        />
        <Choice
          label={t`Quelle`}
          value={source}
          options={SOURCES}
          onChange={(next) => setFilters({ source: next === 'modrinth' ? '' : next, page: '' })}
        />
        <Select
          label={t`Reihenfolge`}
          value={order}
          options={ORDERS}
          onChange={(next) => setFilters({ order: next === 'relevance' ? '' : next, page: '' })}
        />
        {extra}
      </div>
      {locked ? (
        <Empty title={t`Für CurseForge fehlt der API-Schlüssel`}>
          {rich(
            t`Du bekommst ihn kostenlos in der Konsole von CurseForge for Studios. Trag ihn unter <0>Einstellungen › Allgemein</0> ein.`,
            [<strong className="font-medium text-ink" />],
          )}
        </Empty>
      ) : (
        <Loaded query={hits}>
          {({ hits: list, total }) =>
            list.length === 0 ? (
              <Empty
                title={t`Dazu gibt es nichts`}
                action={<Button onClick={() => setFilters({ q: '', page: '' })}>{t`Suche leeren`}</Button>}
              >
                {t`Probier ein anderes Wort oder die andere Quelle.`}
              </Empty>
            ) : (
              <>
                <ul className="border-t border-line">
                  {list.map((hit) => (
                    <li key={hit.id} className="flex items-start gap-4 border-b border-line py-4">
                      <Picture src={hit.icon ? pictureOf(`icons/${hit.source}/${hit.id}`) : null} name={hit.title} size={44} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="font-medium">{hit.title}</span>
                          <span className="text-sm text-faint">{hit.author}</span>
                        </div>
                        <p className="mt-0.5 line-clamp-2 max-w-prose text-sm text-soft">{hit.text}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-faint">
                          <span className="num flex items-center gap-1.5">
                            <Download size={12} />
                            {count(hit.downloads)}
                          </span>
                          <span>{t`Aktualisiert ${ago(hit.updatedAt)}`}</span>
                          {hit.side !== 'unknown' && <span>{SIDE[hit.side]}</span>}
                          <a href={hit.page} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-ink">
                            {SOURCE_TITLE[hit.source]}
                            <ExternalLink size={11} />
                          </a>
                        </div>
                      </div>
                      {action(hit)}
                    </li>
                  ))}
                </ul>
                <div className={cx('flex items-center justify-between gap-4 pt-4 text-sm text-soft', total <= PAGE && 'hidden')}>
                  <span className="num">
                    {t`${page * PAGE + 1} bis ${page * PAGE + list.length} von ${plural(total, t`Treffer¦Dativ`, t`Treffern`)}`}
                  </span>
                  <span className="flex gap-2">
                    <Button disabled={page === 0} onClick={() => setFilters({ page: page > 1 ? String(page - 1) : '' })}>
                      {t`Zurück`}
                    </Button>
                    <Button disabled={(page + 1) * PAGE >= total} onClick={() => setFilters({ page: String(page + 1) })}>
                      {t`Weiter`}
                    </Button>
                  </span>
                </div>
              </>
            )
          }
        </Loaded>
      )}
    </>
  )
}
