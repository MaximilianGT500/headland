import { useState } from 'react'
import { may } from '@shared/rights.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { Advice, Job, LiveStats, Sample, ServerDetail } from '@shared/types.ts'
import { BrakesSection } from '../app/brakes.tsx'
import { canGenerate, GenerateSection } from '../app/generate.tsx'
import { StorageSection } from '../app/storage.tsx'
import { isUp } from '../app/power.tsx'
import { ServerPage } from '../app/server.tsx'
import { LineChart } from '../charts/lines.tsx'
import { SERIES } from '../charts/tones.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { bytes, count, decimal, percent } from '../lib/format.ts'
import { useLive } from '../lib/live.ts'
import { useFilters } from '../lib/search.ts'
import { say, t } from '../lib/i18n.ts'
import { Button, Select } from '../ui/controls.tsx'
import { Columns, Empty, Figure, Figures, Loaded, Section } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, notify } from '../ui/overlay.tsx'
import { rateOf, tickTone } from './console.tsx'

const RANGES = [
  { value: '60', label: t`Letzte Stunde` },
  { value: '360', label: t`Letzte 6 Stunden` },
  { value: '1440', label: t`Letzte 24 Stunden` },
  { value: '10080', label: t`Letzte 7 Tage` },
  { value: '43200', label: t`Letzte 30 Tage` },
]

function Now({ server }: { server: ServerDetail }) {
  const [stats, setStats] = useState<LiveStats | null>(null)
  const running = isUp(server)
  useLive<LiveStats>(running ? `stats:${server.id}` : null, (items) => setStats(items.at(-1) ?? null))
  const live = running ? stats : null
  const tone = tickTone(live?.tick ?? null)
  const proxy = SOFTWARE_INFO[server.software].proxy
  return (
    <Section>
      <Figures>
        {!proxy && (
          <>
            <Figure
              label={t`Tick im Schnitt`}
              value={live?.tick == null ? '–' : `${decimal(live.tick)} ms`}
              tone={tone === 'fail' || tone === 'wait' ? tone : undefined}
              note={live?.tick == null ? t`Kommt kurz nach dem Start` : t`${decimal(rateOf(live.tick))} Ticks je Sekunde`}
            />
            <Figure
              label={t`Längster Tick`}
              value={live?.worst == null ? '–' : `${decimal(live.worst)} ms`}
              note={t`Aus den letzten 100`}
            />
          </>
        )}
        <Figure label="CPU" value={live ? percent(live.cpu / 100) : '–'} note={t`100 % ist ein Kern`} />
        <Figure
          label={t`Java belegt`}
          value={live?.heap == null ? '–' : bytes(live.heap)}
          note={live?.heapMax ? t`von ${bytes(live.heapMax)}` : t`Mit dem, was noch aufgeräumt wird`}
        />
        <Figure
          label={t`Aufräumen von Java`}
          value={live?.pause == null ? '–' : `${count(live.pause)} ms`}
          note={t`Pause in den letzten zwei Sekunden`}
        />
        <Figure
          label={t`Netz`}
          value={live ? `${bytes(live.sent)}/s` : '–'}
          note={live ? t`${bytes(live.received)}/s kommen herein` : t`Ausgehend`}
        />
      </Figures>
    </Section>
  )
}

function Charts({ server }: { server: ServerDetail }) {
  const [search, setFilters] = useFilters()
  const range = search.range ?? '60'
  const minutes = Number(range)
  const history = useApi<Sample[]>(`servers/${server.id}/history`, { minutes }, true, minutes <= 360 ? 30_000 : false)
  const proxy = SOFTWARE_INFO[server.software].proxy
  return (
    <Section
      title={t`Verlauf`}
      actions={
        <Select label={t`Zeitraum`} value={range} options={RANGES} onChange={(next) => setFilters({ range: next === '60' ? '' : next })} />
      }
    >
      <Loaded query={history}>
        {(rows) => {
          if (rows.length < 2)
            return (
              <Empty title={t`Noch keine Messwerte`}>
                {t`Headland misst alle zehn Sekunden, solange der Server läuft. Die ersten Werte siehst du nach etwa einer Minute.`}
              </Empty>
            )
          const until = Math.max(history.dataUpdatedAt, rows.at(-1)!.at)
          const from = until - minutes * 60_000
          return (
            <Columns className="gap-y-10">
              {!proxy && (
                <LineChart
                  label={t`Dauer eines Ticks`}
                  rows={rows}
                  from={from}
                  until={until}
                  limit={50}
                  limitLabel={t`Ab hier ruckelt es`}
                  lines={[{ key: 'tick', label: t`Tick`, color: SERIES[0], format: (value) => `${decimal(value)} ms` }]}
                />
              )}
              <LineChart
                label="CPU"
                rows={rows}
                from={from}
                until={until}
                lines={[{ key: 'cpu', label: 'CPU', color: SERIES[0], format: (value) => percent(Math.round(value) / 100) }]}
              />
              <LineChart
                label={t`Arbeitsspeicher`}
                rows={rows}
                from={from}
                until={until}
                top={server.memory * 1024 * 1024}
                lines={[{ key: 'used', label: t`Arbeitsspeicher`, color: SERIES[0], format: bytes }]}
              />
              <LineChart
                label={t`Spieler`}
                rows={rows}
                from={from}
                until={until}
                lines={[{ key: 'players', label: t`Spieler`, color: SERIES[0], format: (value) => decimal(value) }]}
              />
            </Columns>
          )
        }}
      </Loaded>
    </Section>
  )
}

function Suggestions({ server }: { server: ServerDetail }) {
  const advice = useApi<Advice[]>(`servers/${server.id}/advice`)
  const apply = useSend(
    (id: string) => send<{ job: Job | null }>('POST', `servers/${server.id}/advice/${encodeURIComponent(id)}`),
    [`servers/${server.id}/advice`, `servers/${server.id}`],
  )
  return (
    <Section title={t`Vorschläge`}>
      <Loaded query={advice}>
        {(list) =>
          list.length > 0 ? (
            <ul>
              {list.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line py-3.5 last:border-b-0">
                  <div className="min-w-0 flex-1 basis-72">
                    <StatusMark tone={entry.tone} title={say(entry.title)} className="text-sm font-medium whitespace-normal" />
                    <p className="max-w-prose pl-5 text-sm text-soft">
                      {say(entry.text)}
                      {entry.source && <span className="text-faint"> {t`Quelle: ${entry.source}`}</span>}
                    </p>
                  </div>
                  {entry.apply && (
                    <Button
                      className="max-sm:ml-5"
                      busy={apply.isPending && apply.variables === entry.id}
                      onClick={() =>
                        apply.mutate(entry.id, {
                          onSuccess: ({ job }) =>
                            !job && notify(t`Übernommen`, isUp(server) ? t`Es gilt ab dem nächsten Start.` : undefined),
                          onError: complain,
                        })
                      }
                    >
                      {t`Übernehmen`}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-soft">{t`Gerade gibt es nichts zu verbessern.`}</p>
          )
        }
      </Loaded>
    </Section>
  )
}

export function PerformancePage() {
  return (
    <ServerPage title={t`Leistung`}>
      {(server) => {
        const { proxy } = SOFTWARE_INFO[server.software]
        return (
          <>
            <Now server={server} />
            <Charts server={server} />
            {may(server, 'settings') && !proxy && <BrakesSection server={server} />}
            {may(server, 'settings') && !proxy && <Suggestions server={server} />}
            {canGenerate(server) && <GenerateSection server={server} />}
            {may(server, 'files') && <StorageSection server={server} />}
          </>
        )
      }}
    </ServerPage>
  )
}
