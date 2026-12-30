import { Link, useParams } from '@tanstack/react-router'
import { CalendarPlus, Download, ExternalLink } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type SubmitEvent } from 'react'
import { nextOf, type PackOffer, type PublicView } from '@shared/meeting.ts'
import type { MapInfo } from '@shared/types.ts'
import { Ambient } from '../app/ambient.tsx'
import { BrandLinks } from '../app/door.tsx'
import { WorldMap, type MapServer, type View } from '../app/flat.tsx'
import { MotdText } from '../app/motd.tsx'
import type { Pin } from '../app/pins.tsx'
import { goalOf, Ranks } from '../app/ranks.tsx'
import { ReliefMap } from '../app/relief.tsx'
import { Left } from '../app/when.tsx'
import { fieldsOf, pictureOf, saveFile, send, useApi, useSend } from '../lib/api.ts'
import { useBrand } from '../lib/brand.ts'
import { ago, bytes, count, dateTime, plural } from '../lib/format.ts'
import { rich, say, t } from '../lib/i18n.ts'
import { presentTiles } from '../lib/tiles.ts'
import { STATE } from '../lib/words.ts'
import { Button, Choice, CopyButton, Field, Input, Segments, Textarea } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Loaded, Section } from '../ui/layout.tsx'
import { Face, Picture, StatusMark } from '../ui/marks.tsx'
import { complainOutsideFields } from '../ui/overlay.tsx'
import { Prose } from '../ui/prose.tsx'
import type { Relief } from '../ui/relief-gl.ts'

interface PublicMap {
  info: MapInfo
  places: { id: string; title: string; color: string; dimension: string; x: number; y: number | null; z: number }[]
}
const VIEWS = [
  { value: 'flach', label: t`Flach` },
  { value: '3d', label: '3D' },
]
const NOTHING = new Set<never>()
const nothing = () => undefined

function MapPart({ view }: { view: PublicView }) {
  const map = useApi<PublicMap>(`public/${view.slug}/map`, {}, true, 60_000)
  const [wanted, setWanted] = useState('')
  const [deep, setDeep] = useState(false)
  const drawn = map.data?.info.dimensions.filter(({ regions }) => regions.length > 0) ?? []
  const current = drawn.find(({ id }) => id === wanted) ?? drawn[0]
  if (!map.data || !current) return null
  return (
    <Section
      title={t`Karte`}
      actions={
        <span className="flex flex-wrap gap-2">
          {drawn.length > 1 && (
            <Choice
              label={t`Dimension`}
              value={current.id}
              options={drawn.map(({ id, title }) => ({ value: id, label: say(title) }))}
              onChange={setWanted}
            />
          )}
          <Segments label={t`Ansicht`} value={deep ? '3d' : 'flach'} options={VIEWS} onChange={(next) => setDeep(next === '3d')} />
        </span>
      }
    >
      <MapFrame key={current.id} view={view} map={map.data} dimension={current.id} deep={deep} />
    </Section>
  )
}

function MapFrame({ view, map, dimension, deep }: { view: PublicView; map: PublicMap; dimension: string; deep: boolean }) {
  const { info, places } = map
  const lens = useRef<View>({ x: info.spawn[0], z: info.spawn[1], scale: 1 })
  const stage = useRef<Relief | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [start] = useState({ x: info.spawn[0], z: info.spawn[1], count: 0 })
  const tiles = useMemo(
    () => presentTiles(`public/${view.slug}`, info, dimension),
    [view.slug, info.world, info.drawing, info.dimensions, dimension],
  )
  const pins = useMemo<Pin[]>(
    () => places.filter((place) => place.dimension === dimension).map((place) => ({ ...place, kind: 'place' as const })),
    [places, dimension],
  )
  const server: MapServer = { id: view.slug, name: view.name, state: 'stopped', level: 'view', areas: [] }
  return (
    <div className="[--room:12rem]">
      {deep ? (
        <ReliefMap
          tiles={tiles}
          hour={null}
          info={info}
          pins={pins}
          start={start}
          selected={selected}
          placing={false}
          file={`${view.name} 3D`}
          lens={lens}
          stage={stage}
          onSelect={setSelected}
          onPlace={nothing}
          onLook={nothing}
          onLeft={nothing}
        />
      ) : (
        <WorldMap
          server={server}
          info={info}
          dimension={dimension}
          tiles={tiles}
          now={null}
          split={null}
          changes={false}
          layers={NOTHING}
          pins={pins}
          start={start}
          selected={selected}
          placing={false}
          measuring={false}
          tools={null}
          lens={lens}
          onSelect={setSelected}
          onPlace={nothing}
          onLeft={nothing}
          onChanged={nothing}
        />
      )}
    </div>
  )
}

function Ask({ view }: { view: PublicView }) {
  const [wish, setWish] = useState({ name: '', text: '', mail: '' })
  const [done, setDone] = useState(false)
  const ask = useSend(() => send('POST', `public/${view.slug}/requests`, wish), [])
  const problems = fieldsOf(ask.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    ask.mutate(undefined, { onSuccess: () => setDone(true), onError: complainOutsideFields })
  }
  return (
    <Section title={t`Mitspielen`}>
      {done ? (
        <Empty title={t`Deine Anfrage ist da`}>{t`Sobald sie jemand annimmt, kannst du mit ${wish.name} beitreten.`}</Empty>
      ) : (
        <form noValidate onSubmit={submit} className="grid max-w-lg grid-cols-1 gap-5">
          <Field label={t`Dein Name in Minecraft`} error={problems.name ?? null}>
            {(id) => (
              <Input
                id={id}
                value={wish.name}
                maxLength={17}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => setWish({ ...wish, name: event.target.value.trim() })}
              />
            )}
          </Field>
          {view.question && (
            <Field label={view.question} error={problems.text ?? null}>
              {(id) => (
                <Textarea
                  id={id}
                  rows={3}
                  maxLength={500}
                  value={wish.text}
                  onChange={(event) => setWish({ ...wish, text: event.target.value })}
                />
              )}
            </Field>
          )}
          <input
            type="text"
            name="mail"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            value={wish.mail}
            onChange={(event) => setWish({ ...wish, mail: event.target.value })}
            className="sr-only"
          />
          <Button type="submit" look="solid" className="h-9 w-fit" busy={ask.isPending} disabled={wish.name === ''}>
            {t`Anfrage schicken`}
          </Button>
        </form>
      )}
    </Section>
  )
}

function PackPart({ slug, pack }: { slug: string; pack: PackOffer }) {
  const { extras, loader, mods, number, size, title, url, version } = pack
  const link = `${location.origin}/api/public/${slug}/modpack.mrpack`
  return (
    <Section title={t`Mods`} note={t`Minecraft ${version} mit ${loader}`}>
      {mods === null ? (
        <>
          <p className="max-w-prose text-sm text-soft">
            {rich(t`Hier läuft das Modpack <0/> in Version ${number ?? ''}. Installier genau diese Version in deinem Launcher.`, [
              <strong key="title" className="font-medium text-ink">
                {title}
              </strong>,
            ])}
          </p>
          {url && (
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex items-center gap-2 text-sm underline underline-offset-4 hover:text-soft"
            >
              {t`Zum Modpack`}
              <ExternalLink size={13} />
            </a>
          )}
          {extras.length > 0 && (
            <>
              <p className="pt-5 pb-2 text-sm text-soft">{t`Dazu brauchst du noch:`}</p>
              <ul className="border-t border-line text-sm">
                {extras.map(({ name, page }) => (
                  <li key={name} className="border-b border-line py-2">
                    {page ? (
                      <a href={page} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-soft">
                        {name}
                      </a>
                    ) : (
                      name
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : mods === 0 ? (
        <p className="max-w-prose text-sm text-soft">
          {t`Zum Mitspielen brauchst du keine Mods. Dein normales Minecraft in Version ${version} reicht.`}
        </p>
      ) : (
        <>
          <p className="max-w-prose text-sm text-soft">
            {t`Zum Mitspielen brauchst du dieselben Mods wie der Server, zurzeit ${count(mods)}. Öffne das Modpack im Modrinth-Launcher, in Prism oder ATLauncher. Daraus wird ein eigenes Profil, dein normales Minecraft bleibt, wie es ist.`}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-4">
            <Button icon={<Download size={14} />} onClick={() => saveFile(`public/${slug}/modpack.mrpack`)}>
              {size === null ? t`Modpack herunterladen` : t`Modpack herunterladen, ${bytes(size)}`}
            </Button>
            <CopyButton text={link} label={t`Link kopieren`} />
          </div>
          <p className="max-w-prose pt-3 text-xs text-faint">
            {t`Ändern sich die Mods, gibt es unter demselben Link die neue Fassung.`}
            {number && ` ${t`Diese ist ${number}.`}`}
          </p>
        </>
      )}
    </Section>
  )
}

function Body({ view }: { view: PublicView }) {
  const { address } = view
  const host = address.replace(/:\d+$/, '')
  const running = view.state === 'running'
  const now = Date.now()
  const dates = view.dates
    .map((date) => ({ ...date, next: nextOf({ ...date, at: date.next }, now) }))
    .filter(({ next, minutes }) => next + minutes * 60_000 > now)
    .sort((a, b) => a.next - b.next)
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-6 gap-y-5 pb-10">
        <Picture src={pictureOf(`public/${view.slug}/icon`)} name={view.name} size={72} />
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-lead font-medium tracking-[-0.03em] break-words">{view.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <StatusMark {...STATE[view.state]} />
            {running && <span className="num text-soft">{t`${view.online} von ${view.slots}`}</span>}
            <span className="text-faint">{view.software}</span>
          </div>
        </div>
      </header>
      {view.motd.trim() && (
        <div
          className={cx(
            'game mb-10 w-fit max-w-full rounded-md border border-line bg-black px-6 py-3 text-[15px] leading-6 text-mc-7',
            /^ {2}/m.test(view.motd) && 'text-center',
          )}
        >
          <MotdText text={view.motd.replace(/^ +/gm, '')} />
        </div>
      )}
      {address && (
        <Section first title={t`So kommst du rein`}>
          <p className="flex flex-wrap items-center gap-2 font-mono text-xl break-all">
            {address}
            <CopyButton text={address} label={t`Adresse kopieren`} />
          </p>
          <p className="mt-2 max-w-prose text-sm text-soft">
            {t`In Minecraft unter Mehrspieler auf „Server hinzufügen“ und die Adresse einfügen.`}
            {view.bedrock !== null && ` ${t`Bedrock: ${host}, Port ${String(view.bedrock)}.`}`}
            {view.voice && ` ${t`Mit dem Mod Simple Voice Chat redest du im Spiel mit allen in deiner Nähe.`}`}
            {view.whitelist && (
              <>
                {' '}
                {view.requests ? t`Der Server hat eine Whitelist. Melde dich unten an.` : t`Der Server hat eine Whitelist.`}{' '}
                <Link to="/k" className="text-ink underline underline-offset-4 hover:text-soft">
                  {t`Schlüssel einlösen`}
                </Link>
              </>
            )}
          </p>
          {view.players && view.players.length > 0 && (
            <ul
              aria-label={plural(view.players.length, t`Spieler ist online`, t`Spieler sind online`)}
              className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm"
            >
              {view.players.map(({ name, uuid }) => (
                <li key={uuid} className="flex items-center gap-2">
                  <Face uuid={uuid} name={name} size={20} />
                  {name}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
      {view.pack && <PackPart slug={view.slug} pack={view.pack} />}
      {view.contest && (
        <Section title={view.contest.title} note={rich(t`Noch <0/>`, [<Left until={view.contest.endsAt} />])}>
          <p className="pb-4 text-sm text-soft">{goalOf(view.contest.kind, view.contest.what)}</p>
          {view.contest.ranks && <Ranks kind={view.contest.kind} ranks={view.contest.ranks} most={10} />}
        </Section>
      )}
      {dates.length > 0 && (
        <Section
          title={t`Termine`}
          actions={
            <Button icon={<CalendarPlus size={14} />} onClick={() => saveFile(`public/${view.slug}/dates.ics`)}>
              {t`In den Kalender`}
            </Button>
          }
        >
          <ul className="border-t border-line">
            {dates.map((date) => (
              <li key={date.id} className="grid gap-x-6 gap-y-1 border-b border-line py-4 text-sm sm:grid-cols-[11rem_minmax(0,1fr)]">
                <span className="num">
                  <span className="block font-medium">{dateTime(date.next)}</span>
                  <span className="text-xs text-faint">{date.next <= now ? t`Läuft gerade¦Termin` : ago(date.next)}</span>
                </span>
                <span className="min-w-0">
                  <span className="block font-medium break-words">{date.title}</span>
                  {date.text && <span className="block break-words whitespace-pre-line text-soft">{date.text}</span>}
                  <span className="flex flex-wrap gap-x-4 text-xs text-faint">
                    {date.weekly && <span>{t`Jede Woche`}</span>}
                    {date.game && <span>{t`Mit Wettbewerb`}</span>}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {view.text && (
        <Section title={t`Über den Server`}>
          <Prose text={view.text} className="max-w-prose text-soft" />
        </Section>
      )}
      {view.map && <MapPart view={view} />}
      {view.requests && <Ask view={view} />}
    </>
  )
}

export function PublicPage() {
  const { slug } = useParams({ strict: false }) as { slug: string }
  const view = useApi<PublicView>(`public/${encodeURIComponent(slug)}`, {}, true, 20_000)
  const brand = useBrand()
  useEffect(() => {
    document.title = view.data?.name ?? brand.name
  }, [view.data?.name, brand.name])
  return (
    <main data-frame className="relative isolate min-h-dvh px-4 py-10 sm:py-16">
      <Ambient />
      <div data-ui="body" className="mx-auto max-w-4xl">
        {view.error && !view.data ? (
          <Empty
            title={t`Diese Seite gibt es nicht`}
          >{t`Vielleicht hat sich die Adresse geändert. Frag die Person, die dir den Link geschickt hat.`}</Empty>
        ) : (
          <Loaded query={view}>{(data) => <Body view={data} />}</Loaded>
        )}
        <BrandLinks brand={brand} className="mt-12" />
      </div>
    </main>
  )
}
