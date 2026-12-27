import { Crosshair, Minus, Plus, RefreshCw, SquareDashed } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { may } from '@shared/rights.ts'
import type { BackupsState, Job, MapInfo, ServerDetail } from '@shared/types.ts'
import { canGenerate } from '../app/generate.tsx'
import { isUp } from '../app/power.tsx'
import { ServerPage } from '../app/server.tsx'
import { pictureOf, send, useApi, useSend } from '../lib/api.ts'
import { count, dateTime, plural } from '../lib/format.ts'
import { useFilters } from '../lib/search.ts'
import { say, t } from '../lib/i18n.ts'
import { Button, Choice, Field, Select, Tip } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Loaded } from '../ui/layout.tsx'
import { Face } from '../ui/marks.tsx'
import { complain, Dialog } from '../ui/overlay.tsx'

const SIDE = 512
const CHUNK = 16
const FRESH = 'neu'
const SCALES = [0.0625, 0.125, 0.25, 0.5, 1, 2, 4, 8]

interface View {
  x: number
  z: number
  scale: number
}

const nearestScale = (scale: number, step: number) => {
  const index = SCALES.reduce((best, entry, at) => (Math.abs(entry - scale) < Math.abs(SCALES[best]! - scale) ? at : best), 0)
  return SCALES[Math.max(0, Math.min(SCALES.length - 1, index + step))]!
}

type Spot = [x: number, z: number]

interface Area {
  from: Spot
  to: Spot
}

const chunkAt = (x: number, z: number): Spot => [Math.floor(x / CHUNK), Math.floor(z / CHUNK)]
const cornersOf = ({ from, to }: Area) => ({
  left: Math.min(from[0], to[0]),
  top: Math.min(from[1], to[1]),
  wide: Math.abs(from[0] - to[0]) + 1,
  high: Math.abs(from[1] - to[1]) + 1,
})

function SectionDialog({
  server,
  world,
  dimension,
  area,
  onClose,
  onDone,
}: {
  server: ServerDetail
  world: string
  dimension: string
  area: Area | null
  onClose: () => void
  onDone: () => void
}) {
  const state = useApi<BackupsState>(`servers/${server.id}/backups`, {}, area !== null)
  const [picked, setPicked] = useState(FRESH)
  const change = useSend(
    () =>
      send<{ job: Job }>('POST', `servers/${server.id}/worlds/${encodeURIComponent(world)}/section`, {
        dimension,
        ...area,
        backup: picked === FRESH ? null : picked,
      }),
    [`servers/${server.id}/backups`],
  )
  const up = isUp(server)
  return (
    <Dialog open={area !== null} onClose={onClose} title={t`Ausschnitt ersetzen`}>
      <div className="grid grid-cols-1 gap-5">
        <Field
          label={t`Woher`}
          hint={
            picked === FRESH
              ? t`Minecraft erzeugt das Gelände beim nächsten Besuch neu, mit demselben Seed.`
              : t`Nur diese Chunks werden wie damals. Der Rest der Welt bleibt, wie er ist.`
          }
        >
          {(id) => (
            <Select
              id={id}
              label={t`Woher`}
              value={picked}
              options={[
                { value: FRESH, label: t`Neu erzeugen lassen` },
                ...(state.data?.backups ?? []).map((backup) => ({
                  value: backup.id,
                  label: say(backup.note) ? `${dateTime(backup.at)}, ${say(backup.note)}` : dateTime(backup.at),
                })),
              ]}
              onChange={setPicked}
              className="h-9 w-full"
            />
          )}
        </Field>
        {up && <p className="text-sm text-wait">{t`Stopp zuerst den Server, sonst überschreibt er den Ausschnitt wieder.`}</p>}
        <div className="flex items-center justify-between gap-4">
          <p className="text-xs text-faint">{t`Vorher legt Headland ein Backup an.`}</p>
          <Button
            look="solid"
            disabled={up}
            busy={change.isPending}
            onClick={() => change.mutate(undefined, { onSuccess: onDone, onError: complain })}
          >
            {t`Ersetzen`}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

const useSaving = (server: string) => useSend(() => send('POST', `servers/${server}/map/save`), [`servers/${server}/map`])

function WorldMap({ server: unit, info, dimension }: { server: ServerDetail; info: MapInfo; dimension: string }) {
  const server = unit.id
  const [picking, setPicking] = useState(false)
  const [area, setArea] = useState<Area | null>(null)
  const [asking, setAsking] = useState(false)
  const saving = useSaving(server)
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const pictures = useRef(new Map<string, HTMLImageElement>())
  const drag = useRef<{ x: number; z: number; startX: number; startY: number } | null>(null)
  const pinch = useRef(new Map<number, { x: number; y: number }>())
  const frame = useRef(0)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [view, setView] = useState<View>({ x: info.spawn[0], z: info.spawn[1], scale: 1 })
  const [mouse, setMouse] = useState<{ x: number; z: number } | null>(null)
  const [loaded, setLoaded] = useState(0)
  const [wanted, setWanted] = useState(0)
  const place = info.dimensions.find(({ id }) => id === dimension)!
  const players = info.players.filter((player) => player.dimension === dimension)

  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const sheet = canvas.current
    const pen = sheet?.getContext('2d')
    if (!sheet || !pen || size.width === 0) return
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      const ratio = window.devicePixelRatio || 1
      if (sheet.width !== Math.round(size.width * ratio) || sheet.height !== Math.round(size.height * ratio)) {
        sheet.width = Math.round(size.width * ratio)
        sheet.height = Math.round(size.height * ratio)
      }
      pen.setTransform(ratio, 0, 0, ratio, 0, 0)
      pen.clearRect(0, 0, size.width, size.height)
      pen.imageSmoothingEnabled = view.scale < 1
      const small = view.scale <= 0.25
      const left = view.x - size.width / 2 / view.scale
      const top = view.z - size.height / 2 / view.scale
      for (const [regionX, regionZ, changedAt] of place.regions) {
        const x = Math.round((regionX * SIDE - left) * view.scale)
        const y = Math.round((regionZ * SIDE - top) * view.scale)
        const wide = Math.round(((regionX + 1) * SIDE - left) * view.scale) - x
        const high = Math.round(((regionZ + 1) * SIDE - top) * view.scale) - y
        if (x > size.width || y > size.height || x + wide < 0 || y + high < 0) continue
        const address = `servers/${server}/map/${encodeURIComponent(info.world)}/${encodeURIComponent(dimension)}/${regionX}.${regionZ}?at=${changedAt}&v=${info.drawing}${small ? '&klein=1' : ''}`
        let picture = pictures.current.get(address)
        if (!picture) {
          picture = new Image()
          picture.decoding = 'async'
          picture.onload = picture.onerror = () => setLoaded((before) => before + 1)
          picture.src = pictureOf(address)
          pictures.current.set(address, picture)
          setWanted(pictures.current.size)
        }
        if (picture.complete && picture.naturalWidth > 0) pen.drawImage(picture, x, y, wide, high)
      }
    })
    return () => cancelAnimationFrame(frame.current)
  }, [view, size, loaded, place, server, info.world, info.drawing, dimension])

  const zoomAt = (scale: number, atX: number, atY: number) =>
    setView((before) => {
      const next = Math.max(SCALES[0]!, Math.min(SCALES.at(-1)!, scale))
      const worldX = before.x + (atX - size.width / 2) / before.scale
      const worldZ = before.z + (atY - size.height / 2) / before.scale
      return { scale: next, x: worldX - (atX - size.width / 2) / next, z: worldZ - (atY - size.height / 2) / next }
    })

  useEffect(() => {
    const element = box.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const area = element.getBoundingClientRect()
      zoomAt(view.scale * Math.exp(-event.deltaY * 0.0016), event.clientX - area.left, event.clientY - area.top)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  })

  const marking = useRef(false)
  const worldAt = (event: PointerEvent<HTMLDivElement>): Spot => {
    const place = event.currentTarget.getBoundingClientRect()
    return [
      view.x + (event.clientX - place.left - size.width / 2) / view.scale,
      view.z + (event.clientY - place.top - size.height / 2) / view.scale,
    ]
  }
  const onDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    if (picking && pinch.current.size === 0) {
      const at = chunkAt(...worldAt(event))
      marking.current = true
      return setArea({ from: at, to: at })
    }
    pinch.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    drag.current = { x: view.x, z: view.z, startX: event.clientX, startY: event.clientY }
  }
  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const frameBox = event.currentTarget.getBoundingClientRect()
    const [x, z] = worldAt(event)
    setMouse({ x, z })
    if (marking.current) return setArea((before) => before && { ...before, to: chunkAt(x, z) })
    const known = pinch.current.get(event.pointerId)
    if (!known) return
    if (pinch.current.size === 2) {
      const other = [...pinch.current].find(([id]) => id !== event.pointerId)![1]
      const before = Math.hypot(known.x - other.x, known.y - other.y)
      const now = Math.hypot(event.clientX - other.x, event.clientY - other.y)
      pinch.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (before > 0)
        zoomAt((view.scale * now) / before, (event.clientX + other.x) / 2 - frameBox.left, (event.clientY + other.y) / 2 - frameBox.top)
      drag.current = null
      return
    }
    const start = drag.current
    if (start)
      setView((before) => ({
        ...before,
        x: start.x - (event.clientX - start.startX) / before.scale,
        z: start.z - (event.clientY - start.startY) / before.scale,
      }))
  }
  const onUp = (event: PointerEvent<HTMLDivElement>) => {
    marking.current = false
    pinch.current.delete(event.pointerId)
    drag.current = null
  }
  const spot = (x: number, z: number) => ({
    left: size.width / 2 + (x - view.x) * view.scale,
    top: size.height / 2 + (z - view.z) * view.scale,
  })
  const step = 64 / view.scale
  const marked = area && cornersOf(area)

  return (
    <div className="border-y border-line">
      <div
        ref={box}
        role="application"
        aria-label={t`Karte. Pfeiltasten bewegen, Plus und Minus vergrößern`}
        tabIndex={0}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => setMouse(null)}
        onKeyDown={(event) => {
          const moves: Record<string, [number, number]> = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, -step],
            ArrowDown: [0, step],
          }
          const move = moves[event.key]
          if (move) {
            event.preventDefault()
            setView((before) => ({ ...before, x: before.x + move[0], z: before.z + move[1] }))
          }
          if (event.key === '+' || event.key === '-')
            zoomAt(nearestScale(view.scale, event.key === '+' ? 1 : -1), size.width / 2, size.height / 2)
        }}
        className={cx(
          'relative h-[calc(100dvh-17rem)] min-h-96 touch-none overflow-hidden select-none focus-visible:-outline-offset-2',
          picking ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing',
        )}
      >
        <canvas ref={canvas} className="absolute inset-0 size-full" />
        {marked && (
          <span
            style={{
              ...spot(marked.left * CHUNK, marked.top * CHUNK),
              width: marked.wide * CHUNK * view.scale,
              height: marked.high * CHUNK * view.scale,
            }}
            className="pointer-events-none absolute border-2 border-white bg-white/15 outline-1 outline-black"
          />
        )}
        {players.map((player) => (
          <span
            key={player.uuid}
            style={spot(player.x, player.z)}
            className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1"
          >
            <span className="rounded-sm border border-black outline-1 outline-white">
              <Face uuid={player.uuid} name={player.name} size={22} />
            </span>
            <span className="rounded-sm bg-ground px-1.5 text-xs font-medium">{player.name}</span>
          </span>
        ))}
        <div className="absolute top-3 right-3 grid gap-1.5" onPointerDown={(event) => event.stopPropagation()}>
          <Tip text={t`Größer`}>
            <Button
              aria-label={t`Größer`}
              className="size-9 bg-ground"
              icon={<Plus size={16} />}
              onClick={() => zoomAt(nearestScale(view.scale, 1), size.width / 2, size.height / 2)}
            />
          </Tip>
          <Tip text={t`Kleiner`}>
            <Button
              aria-label={t`Kleiner`}
              className="size-9 bg-ground"
              icon={<Minus size={16} />}
              onClick={() => zoomAt(nearestScale(view.scale, -1), size.width / 2, size.height / 2)}
            />
          </Tip>
          <Tip text={t`Zum Spawn`}>
            <Button
              aria-label={t`Zum Spawn`}
              className="size-9 bg-ground"
              icon={<Crosshair size={16} />}
              onClick={() => setView({ x: info.spawn[0], z: info.spawn[1], scale: 1 })}
            />
          </Tip>
          {may(unit, 'worlds') && unit.state === 'running' && (
            <Tip text={t`Jetzt speichern und neu zeichnen`}>
              <Button
                aria-label={t`Jetzt speichern und neu zeichnen`}
                className="size-9 bg-ground"
                busy={saving.isPending}
                icon={<RefreshCw size={16} />}
                onClick={() => saving.mutate(undefined, { onError: complain })}
              />
            </Tip>
          )}
          {may(unit, 'worlds') && (
            <Tip text={picking ? t`Karte wieder bewegen` : t`Ausschnitt markieren`}>
              <Button
                aria-label={t`Ausschnitt markieren`}
                aria-pressed={picking}
                look={picking ? 'solid' : 'line'}
                className={cx('size-9', !picking && 'bg-ground')}
                icon={<SquareDashed size={16} />}
                onClick={() => {
                  setPicking(!picking)
                  setArea(null)
                }}
              />
            </Tip>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3 text-sm">
        <span className="num w-44 font-mono text-xs text-soft">
          {mouse ? t`X ${Math.floor(mouse.x)}  Z ${Math.floor(mouse.z)}` : t`X ${Math.floor(view.x)}  Z ${Math.floor(view.z)}`}
        </span>
        {marked ? (
          <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="num">{t`${marked.wide} × ${marked.high} Chunks markiert`}</span>
            <Button onClick={() => setAsking(true)}>{t`Ausschnitt ersetzen`}</Button>
          </span>
        ) : (
          <span className="text-faint">
            {picking
              ? t`Zieh ein Rechteck über die Stelle, die du zurückholen willst.`
              : wanted > loaded
                ? t`Die Karte wird gezeichnet`
                : t`${plural(place.regions.length, t`Region`, t`Regionen`)} gezeichnet, so wie sie zuletzt gespeichert wurden`}
          </span>
        )}
        {players.length > 0 && (
          <span className="ml-auto flex flex-wrap gap-2">
            {players.map((player) => (
              <Button
                key={player.uuid}
                look="quiet"
                icon={<Face uuid={player.uuid} name={player.name} size={16} />}
                onClick={() => setView({ x: player.x, z: player.z, scale: 2 })}
              >
                {player.name}
              </Button>
            ))}
          </span>
        )}
      </div>
      <SectionDialog
        server={unit}
        world={info.world}
        dimension={dimension}
        area={asking ? area : null}
        onClose={() => setAsking(false)}
        onDone={() => {
          setAsking(false)
          setPicking(false)
          setArea(null)
        }}
      />
    </div>
  )
}

export function MapPage() {
  const [search, setFilters] = useFilters()
  return (
    <ServerPage title={t`Karte`}>
      {(server) => <MapView server={server} dimension={search.dimension ?? ''} onDimension={(dimension) => setFilters({ dimension })} />}
    </ServerPage>
  )
}

function MapView({
  server,
  dimension,
  onDimension,
}: {
  server: ServerDetail
  dimension: string
  onDimension: (dimension: string) => void
}) {
  const info = useApi<MapInfo>(`servers/${server.id}/map`, {}, true, server.online.length > 0 ? 10_000 : 15_000)
  const saving = useSaving(server.id)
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
          <>
            <div className="flex flex-wrap items-center gap-4 pb-4">
              <Choice
                label={t`Dimension`}
                value={current.id}
                options={drawn.map(({ id, title }) => ({ value: id, label: say(title) }))}
                onChange={(id) => onDimension(id === drawn[0]!.id ? '' : id)}
              />
              <span className="text-sm text-faint">{t`Welt „${data.world}“, ${data.players.length} Spieler auf der Karte`}</span>
            </div>
            <WorldMap key={`${data.world}${current.id}`} server={server} info={data} dimension={current.id} />
          </>
        )
      }}
    </Loaded>
  )
}
