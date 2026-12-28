import { Download } from 'lucide-react'
import { useState } from 'react'
import type { Review, ServerDetail } from '@shared/types.ts'
import { ServerPage } from '../app/server.tsx'
import { ColumnChart } from '../charts/columns.tsx'
import { TONES } from '../charts/tones.ts'
import { useApi } from '../lib/api.ts'
import { useBrand } from '../lib/brand.ts'
import { count, date, dateShort, decimal, duration, plural } from '../lib/format.ts'
import { say, speech, t } from '../lib/i18n.ts'
import { drawCard, type Fact } from '../lib/card.ts'
import { useFilters } from '../lib/search.ts'
import { Button, Select } from '../ui/controls.tsx'
import { Empty, Figure, Figures, Loaded, Section } from '../ui/layout.tsx'
import { Face, Meter } from '../ui/marks.tsx'
import { complain } from '../ui/overlay.tsx'

const month = new Intl.DateTimeFormat(speech.locale, { month: 'short' })
const monthLong = new Intl.DateTimeFormat(speech.locale, { month: 'long' })
const clock = new Intl.DateTimeFormat(speech.locale, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

const hoursOf = (seconds: number) => `${decimal(Math.round(seconds / 360) / 10)}\u00a0h`

function factsOf(review: Review): Fact[] {
  const { longest, busiest, crowd, streak } = review
  return [
    ...(busiest
      ? [
          {
            label: t`Vollster Tag`,
            value: dateShort(busiest.day),
            note: t`${decimal(busiest.hours)} Stunden mit ${plural(busiest.people, t`Person¦eine`, t`Personen¦mehrere`)}`,
          },
        ]
      : []),
    ...(crowd && crowd.count > 1 ? [{ label: t`Meiste auf einmal`, value: count(crowd.count), note: clock.format(crowd.at) }] : []),
    ...(longest
      ? [{ label: t`Längster Besuch`, value: duration(longest.seconds), note: t`${longest.name}, ${dateShort(longest.at)}` }]
      : []),
    ...(streak
      ? [{ label: t`Längste Serie`, value: plural(streak.days, t`Tag¦einer`, t`Tage`), note: t`${streak.name}, jeden Tag da` }]
      : []),
  ]
}

function Look({ server, review, onYear }: { server: ServerDetail; review: Review; onYear: (year: string) => void }) {
  const brand = useBrand()
  const [busy, setBusy] = useState(false)
  if (review.visits === 0)
    return (
      <Empty title={t`${String(review.year)} hat hier niemand gespielt`}>
        {t`Headland merkt sich jeden Besuch ein Jahr lang. Sobald jemand spielt, entsteht hier der Rückblick.`}
      </Empty>
    )
  const facts = factsOf(review)
  const best = review.top[0]?.seconds ?? 1
  const picture = async () => {
    setBusy(true)
    await drawCard({
      brand: brand.name,
      server: server.name,
      year: review.year,
      hours: decimal(Math.round(review.hours)),
      people: plural(review.people, t`Person¦eine`, t`Personen¦mehrere`),
      days: plural(review.days, t`Tag¦einer`, t`Tage`),
      facts,
      top: review.top.map(({ name, uuid, seconds }) => ({ name, uuid, value: hoursOf(seconds), share: seconds / best })),
      months: review.months,
      names: review.months.map((_, index) => month.format(new Date(review.year, index, 1))),
      file: `${server.name} ${review.year}`,
    })
      .catch(complain)
      .finally(() => setBusy(false))
  }
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 pb-8">
        <p className="max-w-3xl text-lead font-medium tracking-[-0.03em] text-balance">
          {t`${decimal(Math.round(review.hours))} Stunden habt ihr ${String(review.year)} hier gespielt.`}
        </p>
        <span className="flex gap-2">
          {review.years.length > 1 && (
            <Select
              label={t`Jahr`}
              value={String(review.year)}
              options={review.years.map((year) => ({ value: String(year), label: String(year) }))}
              onChange={onYear}
              className="h-9"
            />
          )}
          <Button look="solid" className="h-9" busy={busy} icon={<Download size={14} />} onClick={() => void picture()}>
            {t`Als Bild speichern`}
          </Button>
        </span>
      </div>
      <Section>
        <Figures>
          <Figure
            label={t`Personen`}
            value={count(review.people)}
            note={review.fresh > 0 ? t`${review.fresh} zum ersten Mal` : undefined}
          />
          <Figure label={t`Besuche`} value={count(review.visits)} />
          <Figure label={t`Tage mit Leben`} value={count(review.days)} />
          {facts.map(({ label, value, note }) => (
            <Figure key={label} label={label} value={value} note={note} />
          ))}
        </Figures>
      </Section>
      <Section title={t`Monat für Monat`} note={t`Gespielte Stunden`}>
        <ColumnChart
          label={t`Gespielte Stunden je Monat`}
          rows={review.months.map((hours, index) => ({ hours, index }))}
          sum={false}
          series={[{ key: 'hours', label: t`Stunden`, color: TONES.bright }]}
          title={({ index }) => monthLong.format(new Date(review.year, index, 1))}
          axis={({ index }) => month.format(new Date(review.year, index, 1))}
        />
      </Section>
      <Section title={t`Wer am meisten da war`}>
        <ol className="grid gap-4">
          {review.top.map(({ name, uuid, seconds }) => (
            <li key={uuid} className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 text-sm">
              <Face uuid={uuid} name={name} size={28} />
              <span className="grid min-w-0 gap-1.5">
                <span className="truncate font-medium">{name}</span>
                <Meter label={name} share={seconds / best} />
              </span>
              <span className="num text-soft">{hoursOf(seconds)}</span>
            </li>
          ))}
        </ol>
      </Section>
      {review.ever.length > 0 && (
        <Section title={t`Seit es die Welt gibt`} note={t`Aus den Statistiken von Minecraft, alle zusammen`}>
          <Figures>
            {review.ever.map(({ label, value }) => (
              <Figure key={say(label)} label={say(label)} value={say(value)} />
            ))}
          </Figures>
        </Section>
      )}
      <p className="text-xs text-faint">{t`Gezählt sind die Besuche, die Headland gesehen hat, zuletzt am ${date(Date.now())}.`}</p>
    </>
  )
}

export function ReviewPage() {
  const [search, setFilters] = useFilters()
  return (
    <ServerPage title={t`Rückblick`}>
      {(server) => <View server={server} year={search.year ?? ''} onYear={(year) => setFilters({ year })} />}
    </ServerPage>
  )
}

function View({ server, year, onYear }: { server: ServerDetail; year: string; onYear: (year: string) => void }) {
  const review = useApi<Review>(`servers/${server.id}/review`, { year })
  return <Loaded query={review}>{(data) => <Look server={server} review={data} onYear={onYear} />}</Loaded>
}
