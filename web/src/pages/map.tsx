import { Bookmark, Crosshair, History, MapPin, MapPinPlus, Pencil, Ruler, Search, Sun, Trash2 } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { useMemo, useRef, useState, type CSSProperties, type SubmitEvent, type ReactNode } from 'react'
import { may } from '@shared/rights.ts'
import { REGION } from '@shared/tiles.ts'
import type { MapInfo, PastMoment, Place, PlacesState, ServerDetail } from '@shared/types.ts'
import { Finder } from '../app/finder.tsx'
import { useSaving, WorldMap, type Shared, type View } from '../app/flat.tsx'
import { canGenerate } from '../app/generate.tsx'
import { Daylight, layersIn, LayerMenu, Timeline } from '../app/mapbars.tsx'
import type { Pin } from '../app/pins.tsx'
import { ReliefMap } from '../app/relief.tsx'
import { ServerPage } from '../app/server.tsx'
import { ACCENTS } from '../charts/tones.ts'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { canFilm, caption, film } from '../lib/film.ts'
import { dateTime } from '../lib/format.ts'
import { useFilters } from '../lib/search.ts'
import { say, t } from '../lib/i18n.ts'
import { loadPicture, pastTiles, presentTiles, type TileSet } from '../lib/tiles.ts'
import type { Relief } from '../ui/relief-gl.ts'
import { Button, Choice, CopyButton, Field, Input, Segments, Select, Tip } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Loaded } from '../ui/layout.tsx'
import { complain, complainOutsideFields, Dialog, notify } from '../ui/overlay.tsx'

const COLORS = ACCENTS.filter((color) => color !== null)

interface Draft {
  id: string | null
  title: string
  color: string
  x: number
  y: number | null
  z: number
}

function PlaceDialog({
  server,
  world,
  dimension,
  draft,
  onClose,
}: {
  server: string
  world: string
  dimension: string
  draft: Draft
  onClose: (kept?: Place) => void
}) {
  const [wish, setWish] = useState(draft)
  const area = `servers/${server}/places`
  const save = useSend(() => {
    const { id, ...place } = wish
    return id
      ? send<Place>('PUT', `${area}/${id}`, { ...place, world, dimension })
      : send<Place>('POST', area, { ...place, world, dimension })
  }, [area])
  const problems = fieldsOf(save.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, { onSuccess: onClose, onError: complainOutsideFields })
  }
  const number = (key: 'x' | 'y' | 'z') => (
    <label className="flex items-center gap-2 text-sm text-soft">
      {key.toUpperCase()}
      <Input
        inputMode="numeric"
        value={wish[key] ?? ''}
        placeholder={key === 'y' ? t`Boden` : undefined}
        onChange={(event) => {
          const text = event.target.value.replace(/[^\d-]/g, '')
          setWish({ ...wish, [key]: key === 'y' && text === '' ? null : (text as unknown as number) })
        }}
        className="num w-24 text-right"
      />
    </label>
  )
  return (
    <Dialog open onClose={() => onClose()} title={wish.id ? t`Ort ändern` : t`Ort merken`}>
      <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-5">
        <Field label={t`Name`} error={problems.title ?? null}>
          {(id) => (
            <Input
              id={id}
              autoFocus
              maxLength={60}
              value={wish.title}
              placeholder={t`Hafen, Mühle, Dorf`}
              onChange={(event) => setWish({ ...wish, title: event.target.value })}
            />
          )}
        </Field>
        <Field label={t`Farbe`}>
          {() => (
            <span className="flex flex-wrap gap-2">
              {COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={color}
                  aria-pressed={wish.color === color}
                  onClick={() => setWish({ ...wish, color })}
                  className="size-6 rounded-full border border-edge outline-offset-2 aria-pressed:outline-2 aria-pressed:outline-ink"
                  style={{ background: color }}
                />
              ))}
            </span>
          )}
        </Field>
        <Field label={t`Stelle`} hint={t`Ohne Y nimmt Headland den obersten Block.`} error={problems.x ?? problems.y ?? problems.z ?? null}>
          {() => (
            <span className="flex flex-wrap gap-4">
              {number('x')}
              {number('y')}
              {number('z')}
            </span>
          )}
        </Field>
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={save.isPending}>
            {t`Merken`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

const KIND: Record<Pin['kind'], string> = {
  player: t`Spielt gerade`,
  place: t`Ort`,
  death: t`Zuletzt gestorben`,
  home: t`Bett`,
  found: t`Gefunden`,
}
const DEEPER = 8

function Chosen({
  server,
  world,
  dimension,
  pin,
  onGo,
  onEdit,
  onGone,
}: {
  server: ServerDetail
  world: string
  dimension: string
  pin: Pin
  onGo: () => void
  onEdit: () => void
  onGone: () => void
}) {
  const area = `servers/${server.id}/places`
  const bring = useSend(
    (player: string) =>
      send('POST', `${area}/bring`, {
        player,
        world,
        dimension,
        x: Math.floor(pin.x),
        y: pin.y === null ? null : Math.floor(pin.y),
        z: Math.floor(pin.z),
      }),
    [],
  )
  const drop = useSend(() => send('DELETE', `${area}/${pin.id}`), [area])
  const spot = [pin.x, pin.y, pin.z].flatMap((value) => (value === null ? [] : [Math.floor(value)])).join(' ')
  const factor = dimension === 'minecraft:overworld' ? 1 / DEEPER : dimension === 'minecraft:the_nether' ? DEEPER : null
  const beyond = factor && [pin.x, pin.z].map((value) => Math.floor(value * factor)).join(' ')
  const guests = server.online.filter((name) => pin.kind !== 'player' || name !== pin.title)
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line py-3 text-sm">
      <span className="font-medium">{pin.title}</span>
      <span className="text-faint">{KIND[pin.kind]}</span>
      <span className="flex items-center gap-1 font-mono text-xs text-soft">
        {spot}
        <CopyButton text={spot} label={t`Koordinaten kopieren`} />
      </span>
      {beyond && (
        <span className="num text-xs text-faint">
          {dimension === 'minecraft:overworld' ? t`Im Nether bei ${beyond}` : t`In der Oberwelt bei ${beyond}`}
        </span>
      )}
      <span className="flex flex-wrap items-center gap-2 sm:ml-auto">
        <Button icon={<Crosshair size={14} />} onClick={onGo}>
          {t`Zeigen`}
        </Button>
        {may(server, 'players') && server.state === 'running' && guests.length > 0 && (
          <Select
            label={t`Hierher teleportieren`}
            value=""
            options={[{ value: '', label: t`Hierher teleportieren` }, ...guests.map((name) => ({ value: name, label: name }))]}
            onChange={(name) =>
              name &&
              bring.mutate(name, { onSuccess: () => notify(t`Teleportiert`, t`${name} ist jetzt bei ${pin.title}`), onError: complain })
            }
          />
        )}
        {pin.kind === 'found' && may(server, 'worlds') && (
          <Button icon={<Bookmark size={14} />} onClick={onEdit}>
            {t`Merken`}
          </Button>
        )}
        {pin.kind === 'place' && may(server, 'worlds') && (
          <>
            <Button look="quiet" aria-label={t`Ort ändern`} icon={<Pencil size={14} />} onClick={onEdit} />
            <Button
              look="quiet"
              aria-label={t`Ort löschen`}
              busy={drop.isPending}
              icon={<Trash2 size={14} />}
              onClick={() => drop.mutate(undefined, { onSuccess: onGone, onError: complain })}
            />
          </>
        )}
      </span>
    </div>
  )
}

const touch = matchMedia('(pointer: coarse)').matches
const NONE: PastMoment[] = []
const VIEWS = [
  { value: 'flach', label: t`Flach` },
  { value: '3d', label: '3D' },
]

export function MapPage() {
  const [search, setFilters] = useFilters()
  return (
    <ServerPage title={t`Karte`}>
      {(server) => (
        <MapView
          server={server}
          dimension={search.dimension ?? ''}
          deep={search.view === '3d'}
          layers={search.layers}
          spot={search.spot}
          onLayers={(layers) => setFilters({ layers })}
          onDimension={(dimension) => setFilters({ dimension, spot: '' })}
          onDeep={(deep) => setFilters({ view: deep ? '3d' : '' })}
        />
      )}
    </ServerPage>
  )
}

async function paintScene(pen: CanvasRenderingContext2D, tiles: TileSet, { x, z, scale }: View) {
  const { width, height } = pen.canvas
  pen.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--color-ground')
  pen.fillRect(0, 0, width, height)
  pen.imageSmoothingEnabled = scale < 1
  const [left, top] = [x - width / 2 / scale, z - height / 2 / scale]
  await Promise.all(
    tiles.regions.map(async (mark) => {
      const [atX, atZ] = [(mark[0] * REGION - left) * scale, (mark[1] * REGION - top) * scale]
      const side = REGION * scale
      if (atX > width || atZ > height || atX + side < 0 || atZ + side < 0) return
      const picture = await loadPicture(tiles.addressOf(mark, scale <= 0.25)).catch(() => null)
      if (picture) pen.drawImage(picture, Math.round(atX), Math.round(atZ), Math.ceil(side), Math.ceil(side))
    }),
  )
}

const SCREEN = { width: 1280, height: 720 }
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const NOON = 12
const hourOf = (ticks: number) => ((((ticks % 24_000) + 24_000) % 24_000) / 1000 + 6) % 24

const MARKED = 'gefunden'
const markOf = (spot: string | undefined): Pin | null => {
  const [x, y, z] = (spot ?? '').split(' ').map(Number)
  return [x, y, z].every((value) => Number.isSafeInteger(value)) && z !== undefined
    ? { id: MARKED, kind: 'found', title: t`Diese Stelle`, x: x!, y: y!, z }
    : null
}

function Placed({
  server,
  data,
  dimension,
  deep,
  layers,
  mark,
  onLayers,
  head,
}: {
  server: ServerDetail
  data: MapInfo
  dimension: string
  deep: boolean
  layers: Shared['layers']
  mark: Pin | null
  onLayers: (layers: Shared['layers']) => void
  head: ReactNode
}) {
  const state = useApi<PlacesState>(`servers/${server.id}/places`, {}, true, 60_000).data
  const [selected, setSelected] = useState<string | null>(mark && mark.id)
  const [spots, setSpots] = useState(false)
  const [mode, setMode] = useState<'place' | 'measure' | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [look, setLook] = useState<[number, number | null, number] | null>(null)
  const [start, setStart] = useState({ x: mark?.x ?? data.spawn[0], z: mark?.z ?? data.spawn[1], count: 0 })
  const [travelling, setTravelling] = useState(false)
  const [at, setAt] = useState<number | null>(null)
  const [split, setSplit] = useState(false)
  const [changes, setChanges] = useState(false)
  const [changed, setChanged] = useState<number | null>(null)
  const [hour, setHour] = useState<number | null>(null)
  const [finding, setFinding] = useState(false)
  const [found, setFound] = useState<Pin | null>(mark)
  const lens = useRef<View>({ ...start, scale: 1 })
  const busy = useRef(0)
  const stage = useRef<Relief | null>(null)
  const past = useApi<PastMoment[]>(`servers/${server.id}/map/past`, { world: data.world, dimension }, travelling)
  const moments = past.data ?? NONE
  const moment = travelling && at !== null ? moments[at] : undefined
  const now = useMemo(
    () => presentTiles(`servers/${server.id}`, data, dimension),
    [server.id, data.world, data.drawing, data.dimensions, dimension],
  )
  const tiles = useMemo(() => (moment ? pastTiles(`servers/${server.id}`, data, dimension, moments, at!) : now), [moment, moments, at, now])
  const pins = useMemo<Pin[]>(
    () => [
      ...(state?.places ?? [])
        .filter((place) => place.dimension === dimension)
        .map(({ id, title, color, x, y, z }) => ({ id, kind: 'place' as const, title, color, x, y, z })),
      ...(spots ? (state?.spots ?? []) : [])
        .filter((spot) => spot.dimension === dimension)
        .map(({ kind, name, uuid, x, y, z }) => ({ id: `${kind}-${uuid}`, kind, title: name, uuid, x, y, z })),
      ...(found ? [found] : []),
      ...(moment ? [] : data.players)
        .filter((player) => player.dimension === dimension)
        .map(({ name, uuid, x, y, z }) => ({ id: uuid, kind: 'player' as const, title: name, uuid, x: x - 0.5, y, z: z - 0.5 })),
    ],
    [state, spots, data.players, dimension, found, moment],
  )
  const pin = pins.find(({ id }) => id === selected)
  const go = ({ x, z }: { x: number; z: number }) => setStart(({ count }) => ({ x, z, count: count + 1 }))
  const placing = mode === 'place'
  const tools = may(server, 'worlds') && (
    <Tip text={placing ? t`Doch keinen Ort merken` : t`Ort merken`}>
      <Button
        aria-label={t`Ort merken`}
        aria-pressed={placing}
        look={placing ? 'solid' : 'line'}
        className={cx('size-9', !placing && 'bg-ground')}
        icon={<MapPinPlus size={16} />}
        onClick={() => setMode(placing ? null : 'place')}
      />
    </Tip>
  )
  const onPlace = ([x, y, z]: [number, number | null, number]) => {
    setMode(null)
    setDraft({ id: null, title: '', color: COLORS[0]!, x, y, z })
  }
  const onLeft = (count: number) => {
    busy.current = count
  }
  const shootTime = async () => {
    const view = { ...lens.current }
    const label = (scene: number) => (scene < moments.length ? dateTime(moments[scene]!.at) : t`Jetzt`)
    const setOf = (scene: number) => (scene < moments.length ? pastTiles(`servers/${server.id}`, data, dimension, moments, scene) : now)
    await film(t`${server.name} Zeitraffer`, { ...SCREEN, scenes: moments.length + 1 }, async (pen, scene) => {
      const relief = deep ? stage.current : null
      if (relief) {
        relief.show(setOf(scene))
        for (let round = 0; round < 400 && (round < 4 || relief.busy()); round++) await pause(50)
        const canvas = await relief.picture()
        const zoom = Math.max(SCREEN.width / canvas.width, SCREEN.height / canvas.height)
        const [wide, high] = [canvas.width * zoom, canvas.height * zoom]
        pen.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--color-ground')
        pen.fillRect(0, 0, SCREEN.width, SCREEN.height)
        pen.drawImage(canvas, (SCREEN.width - wide) / 2, (SCREEN.height - high) / 2, wide, high)
      } else await paintScene(pen, setOf(scene), view)
      caption(pen, SCREEN.height, label(scene), server.name)
    }).finally(() => stage.current?.show(tiles))
  }
  const places = pins.filter(({ kind }) => kind !== 'death' && kind !== 'home')
  const mayTravel = may(server, 'backups')
  return (
    <div style={{ '--bars': `${3.75 * (Number(travelling) + Number(deep && hour !== null))}rem` } as CSSProperties}>
      <div className="flex flex-wrap items-center gap-2 pb-4">
        {head}
        {!deep && <LayerMenu server={server} info={data} dimension={dimension} layers={layers} onChange={onLayers} />}
        {mayTravel && (
          <Button
            aria-pressed={travelling}
            icon={<History size={14} />}
            className={cx(travelling && 'bg-raise')}
            onClick={() => {
              setTravelling(!travelling)
              setAt(null)
            }}
          >
            {t`Zeitreise`}
          </Button>
        )}
        {deep && (
          <Button
            aria-pressed={hour !== null}
            icon={<Sun size={14} />}
            className={cx(hour !== null && 'bg-raise')}
            onClick={() => setHour(hour === null ? (data.time === null ? NOON : hourOf(data.time)) : null)}
          >
            {t`Tageszeit`}
          </Button>
        )}
        {!deep && (
          <Button
            aria-pressed={mode === 'measure'}
            icon={<Ruler size={14} />}
            className={cx(mode === 'measure' && 'bg-raise')}
            onClick={() => setMode(mode === 'measure' ? null : 'measure')}
          >
            {t`Messen`}
          </Button>
        )}
        {may(server, 'worlds') && (
          <Button icon={<Search size={14} />} onClick={() => setFinding(true)}>
            {t`Suchen`}
          </Button>
        )}
      </div>
      {deep ? (
        <div className="border-y border-line">
          <ReliefMap
            tiles={tiles}
            hour={hour}
            info={data}
            pins={pins}
            start={start}
            selected={selected}
            placing={placing}
            file={`${server.name} ${data.world} 3D`}
            lens={lens}
            stage={stage}
            onSelect={setSelected}
            onPlace={onPlace}
            onLook={setLook}
            onLeft={onLeft}
          >
            {tools}
          </ReliefMap>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3 text-sm">
            <span className={cx('num w-44 font-mono text-xs text-soft', touch && 'hidden')}>
              {look ? t`X ${look[0]}  Y ${look[1] ?? 0}  Z ${look[2]}` : touch ? null : t`Zeig auf einen Block`}
            </span>
            <span className="text-faint">
              {placing
                ? t`Klick auf die Stelle, die du dir merken willst.`
                : touch
                  ? t`Ein Finger bewegt, zwei drehen, kippen und vergrößern.`
                  : t`Ziehen bewegt, mit der rechten Maustaste drehst und kippst du, das Mausrad vergrößert.`}
            </span>
          </div>
        </div>
      ) : (
        <WorldMap
          server={server}
          info={data}
          dimension={dimension}
          tiles={tiles}
          now={moment ? now : null}
          split={split && moment ? dateTime(moment.at) : null}
          changes={changes && moment !== undefined}
          layers={layers}
          pins={pins}
          start={start}
          selected={selected}
          placing={placing}
          measuring={mode === 'measure'}
          tools={tools}
          lens={lens}
          onSelect={setSelected}
          onPlace={onPlace}
          onLeft={onLeft}
          onChanged={setChanged}
        />
      )}
      {travelling && past.data && (
        <Timeline
          moments={moments}
          at={at ?? moments.length}
          busy={busy}
          split={split}
          changes={changes}
          changed={changed}
          flat={!deep}
          onAt={(next) => setAt(next >= moments.length ? null : next)}
          onSplit={setSplit}
          onChanges={setChanges}
          onFilm={canFilm() ? shootTime : null}
        />
      )}
      {deep && hour !== null && <Daylight hour={hour} onHour={setHour} />}
      {pin && (
        <Chosen
          key={pin.id}
          server={server}
          world={data.world}
          dimension={dimension}
          pin={pin}
          onGo={() => go(pin)}
          onEdit={() =>
            setDraft({
              id: pin.kind === 'place' ? pin.id : null,
              title: pin.title,
              color: pin.color ?? COLORS[0]!,
              x: Math.floor(pin.x),
              y: pin.y,
              z: Math.floor(pin.z),
            })
          }
          onGone={() => setSelected(null)}
        />
      )}
      <div className="flex flex-wrap items-center gap-2 pt-4">
        {places.map((entry) => (
          <Button
            key={entry.id}
            look="quiet"
            icon={entry.kind === 'player' ? undefined : <MapPin size={14} style={{ color: entry.color }} />}
            onClick={() => {
              setSelected(entry.id)
              go(entry)
            }}
          >
            {entry.title}
          </Button>
        ))}
        {(state?.spots.length ?? 0) > 0 && (
          <Button aria-pressed={spots} className={cx('ml-auto', spots && 'bg-raise')} onClick={() => setSpots(!spots)}>
            {t`Betten und letzte Tode`}
          </Button>
        )}
      </div>
      {draft && (
        <PlaceDialog
          server={server.id}
          world={data.world}
          dimension={dimension}
          draft={draft}
          onClose={(kept) => {
            setDraft(null)
            if (!kept || draft.id) return
            setFound(null)
            setSelected(kept.id)
          }}
        />
      )}
      {finding && (
        <Finder
          server={server}
          info={data}
          dimension={dimension}
          middle={lens.current}
          onClose={() => setFinding(false)}
          onFound={(spot) => {
            setFinding(false)
            setFound({ id: MARKED, kind: 'found', ...spot })
            setSelected(MARKED)
            go(spot)
          }}
        />
      )}
    </div>
  )
}

function MapView({
  server,
  dimension,
  deep,
  layers,
  spot,
  onLayers,
  onDimension,
  onDeep,
}: {
  server: ServerDetail
  dimension: string
  deep: boolean
  layers: string | undefined
  spot: string | undefined
  onLayers: (layers: string) => void
  onDimension: (dimension: string) => void
  onDeep: (deep: boolean) => void
}) {
  const info = useApi<MapInfo>(`servers/${server.id}/map`, {}, true, server.online.length > 0 ? 10_000 : 15_000)
  const saving = useSaving(server.id)
  const chosen = useMemo(() => layersIn(layers), [layers])
  return (
    <Loaded query={info}>
      {(data) => {
        const drawn = data.dimensions.filter(({ regions }) => regions.length > 0)
        if (drawn.length === 0)
          return (
            <Empty
              title={t`Noch gibt es nichts zu zeichnen`}
              action={
                may(server, 'worlds') && (
                  <span className="flex flex-wrap items-center gap-x-5 gap-y-2">
                    {server.state === 'running' && (
                      <Button busy={saving.isPending} onClick={() => saving.mutate(undefined, { onError: complain })}>
                        {t`Jetzt speichern`}
                      </Button>
                    )}
                    {canGenerate(server) && (
                      <Link
                        to="/server/$id/leistung"
                        params={{ id: server.id }}
                        className="text-sm text-soft underline underline-offset-4 hover:text-ink"
                      >
                        {t`Welt vorab erzeugen`}
                      </Link>
                    )}
                  </span>
                )
              }
            >
              {server.state === 'running'
                ? t`Minecraft speichert die Welt alle paar Minuten. Danach erscheint sie hier, und mit jedem gespeicherten Stück wächst sie.`
                : t`Beim ersten Start erzeugt Minecraft die Welt. Danach erscheint sie hier, und mit jedem gespeicherten Stück wächst sie.`}
            </Empty>
          )
        if (!data.supported)
          return <Empty title={t`Diese Welt ist zu alt für die Karte`}>{t`Headland zeichnet Welten ab Minecraft 1.13.`}</Empty>
        const current = drawn.find(({ id }) => id === dimension) ?? drawn[0]!
        return (
          <Placed
            key={`${server.id}${data.world}${current.id}${spot ?? ''}`}
            server={server}
            data={data}
            dimension={current.id}
            deep={deep}
            layers={chosen}
            mark={markOf(spot)}
            onLayers={(next) => onLayers([...next].join('.'))}
            head={
              <>
                <Choice
                  label={t`Dimension`}
                  value={current.id}
                  options={drawn.map(({ id, title }) => ({ value: id, label: say(title) }))}
                  onChange={(id) => onDimension(id === drawn[0]!.id ? '' : id)}
                />
                <Segments label={t`Ansicht`} value={deep ? '3d' : 'flach'} options={VIEWS} onChange={(view) => onDeep(view === '3d')} />
              </>
            }
          />
        )
      }}
    </Loaded>
  )
}
