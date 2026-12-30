import { Check } from 'lucide-react'
import { useMemo } from 'react'
import type { Feats, ServerDetail, Words } from '@shared/types.ts'
import { useApi } from '../lib/api.ts'
import { date, percent, plural } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { useNames } from '../lib/names.ts'
import { useFilters } from '../lib/search.ts'
import { Select, Tip } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Loaded, Section } from '../ui/layout.tsx'
import { Face, Meter } from '../ui/marks.tsx'
import { Thing } from './things.tsx'

const TABS: Record<string, string> = {
  story: t`Geschichte`,
  nether: t`Nether`,
  end: t`Ende`,
  adventure: t`Abenteuer`,
  husbandry: t`Landwirtschaft`,
}
const SHOWN = 6

const plain = (id: string) => {
  const text = id.replace(/^.*[/:]/, '').replaceAll('_', ' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function List({ server, feats, words }: { server: string; feats: Feats; words: Words | null }) {
  const [search, setFilters] = useFilters()
  const player = feats.people.find(({ uuid }) => uuid === search.player)
  const names = useMemo(() => new Map(feats.people.map(({ uuid, name }) => [uuid, name])), [feats.people])
  const known = useMemo(
    () => [...new Set([...Object.keys(words?.advancement ?? {}), ...Object.keys(feats.reached).filter((id) => !id.includes(':'))])],
    [words, feats.reached],
  )
  const more = Object.keys(feats.reached).filter((id) => id.includes(':')).length
  return (
    <>
      <Section first title={t`Wer am weitesten ist`} note={t`von ${known.length} Fortschritten`}>
        <ol className="grid gap-x-10 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
          {feats.people.slice(0, 9).map(({ uuid, name, done }) => (
            <li key={uuid} className="grid gap-2 text-sm">
              <span className="flex items-center gap-3">
                <Face uuid={uuid} name={name} size={20} />
                <span className="mr-auto min-w-0 truncate font-medium">{name}</span>
                <span className="num text-soft">{`${done} (${percent(done / Math.max(1, known.length))})`}</span>
              </span>
              <Meter label={name} share={done / Math.max(1, known.length)} />
            </li>
          ))}
        </ol>
      </Section>
      <div className="flex flex-wrap items-center gap-3 pb-2">
        <Select
          label={t`Ansicht`}
          value={player?.uuid ?? ''}
          options={[
            { value: '', label: t`Alle Spieler` },
            ...feats.people.map(({ uuid, name }) => ({ value: uuid, label: t`Was ${name} noch fehlt` })),
          ]}
          onChange={(uuid) => setFilters({ player: uuid })}
          className="min-w-52"
        />
      </div>
      {Object.entries(TABS).map(([tab, title]) => {
        const rows = known
          .filter((id) => id.startsWith(`${tab}/`) && !(player && feats.reached[id]?.by.some(({ uuid }) => uuid === player.uuid)))
          .map((id) => ({
            id,
            name: words?.advancement[id]?.[0] ?? plain(id),
            text: words?.advancement[id]?.[1] ?? '',
            picture: words?.advancement[id]?.[2] ?? '',
            found: feats.reached[id],
          }))
          .sort((a, b) => (b.found?.count ?? 0) - (a.found?.count ?? 0) || a.name.localeCompare(b.name))
        if (rows.length === 0) return null
        return (
          <Section key={tab} title={title} note={player ? t`${rows.length} offen` : undefined}>
            <ul className="grid gap-x-12 border-t border-line lg:grid-cols-2">
              {rows.map(({ id, name, text, picture, found }) => (
                <li key={id} className="flex items-center gap-4 border-b border-line py-2.5 text-sm">
                  <Check size={14} aria-hidden="true" className={cx('shrink-0', found ? 'text-good' : 'text-edge')} />
                  {picture && (
                    <Thing server={server} item={{ id: picture }} size={28} className={found ? undefined : 'opacity-40 grayscale'} />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className={cx('block truncate font-medium', !found && 'text-soft')}>{name}</span>
                    {text && <span className="block text-xs text-faint">{text}</span>}
                  </span>
                  {found ? (
                    <span className="flex shrink-0 items-center gap-1">
                      {found.by.slice(0, SHOWN).map(({ uuid, at }) => (
                        <Tip key={uuid} text={at ? t`${names.get(uuid) ?? ''} am ${date(at)}` : (names.get(uuid) ?? '')}>
                          <span>
                            <Face uuid={uuid} name={names.get(uuid) ?? ''} size={20} />
                          </span>
                        </Tip>
                      ))}
                      {found.count > SHOWN && <span className="num pl-1 text-xs text-faint">{`+${found.count - SHOWN}`}</span>}
                    </span>
                  ) : (
                    <span className="shrink-0 text-xs text-faint">{t`Noch niemand`}</span>
                  )}
                </li>
              ))}
            </ul>
          </Section>
        )
      })}
      {more > 0 && (
        <p className="pt-6 text-sm text-faint">{t`Dazu ${plural(more, t`Fortschritt¦Minecraft`, t`Fortschritte¦Minecraft`)} aus Mods und Datenpaketen.`}</p>
      )}
    </>
  )
}

export function FeatsList({ server }: { server: ServerDetail }) {
  const feats = useApi<Feats>(`servers/${server.id}/feats`)
  const { words } = useNames(server.id)
  return (
    <Loaded query={feats}>
      {(data) =>
        data.people.length === 0 ? (
          <Empty title={t`Noch keine Fortschritte`}>
            {t`Minecraft schreibt sie beim Speichern der Welt auf. Nach der ersten Runde steht hier etwas.`}
          </Empty>
        ) : (
          <List server={server.id} feats={data} words={words} />
        )
      }
    </Loaded>
  )
}
