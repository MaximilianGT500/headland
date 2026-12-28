import { Camera, Crosshair, MapPin, MapPinPlus, Minus, Pencil, Plus, RefreshCw, SquareDashed, Trash2 } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent, type ReactNode } from 'react'
import { may } from '@shared/rights.ts'
import type { BackupsState, Job, MapInfo, Place, PlacesState, ServerDetail } from '@shared/types.ts'
import { canGenerate } from '../app/generate.tsx'
import { PinMark, type Pin } from '../app/pins.tsx'
import { isUp } from '../app/power.tsx'
import { ReliefMap, tileAddress } from '../app/relief.tsx'
import { ServerPage } from '../app/server.tsx'
import { ACCENTS } from '../charts/tones.ts'
import { fieldsOf, pictureOf, send, useApi, useSend } from '../lib/api.ts'
import { saveCanvas } from '../lib/card.ts'
import { count, dateTime, plural } from '../lib/format.ts'
import { useFilters } from '../lib/search.ts'
import { say, t } from '../lib/i18n.ts'
import { Button, Choice, CopyButton, Field, Input, Segments, Select, Tip } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Loaded } from '../ui/layout.tsx'
import { complain, complainOutsideFields, Dialog, notify } from '../ui/overlay.tsx'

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

interface Shared {
  server: ServerDetail
  info: MapInfo
  dimension: string
  pins: Pin[]
  start: { x: number; z: number; count: number }
  selected: string | null
  placing: boolean
  tools: ReactNode
  onSelect: (id: string | null) => void
  onPlace: (spot: [x: number, y: number | null, z: number]) => void
}

const BIGGEST = 8192

async function keepPicture(server: ServerDetail, info: MapInfo, dimension: string) {
  const { regions } = info.dimensions.find(({ id }) => id === dimension)!
  const [xs, zs] = [regions.map(([x]) => x), regions.map(([, z]) => z)]
  const [left, top] = [Math.min(...xs), Math.min(...zs)]
  const [wide, high] = [Math.max(...xs) - left + 1, Math.max(...zs) - top + 1]
  const side = Math.min(SIDE, Math.max(16, 2 ** Math.floor(Math.log2(BIGGEST / Math.max(wide, high)))))
  const sheet = Object.assign(document.createElement('canvas'), { width: wide * side, height: high * side })
  const pen = sheet.getContext('2d')!
  for (const [x, z, at] of regions) {
    const picture = new Image()
    picture.src = pictureOf(tileAddress(server.id, info.world, dimension, x, z, at, info.drawing, side <= SIDE / 4 ? '&klein=1' : ''))
    await picture.decode().catch(() => undefined)
    if (picture.naturalWidth > 0) pen.drawImage(picture, (x - left) * side, (z - top) * side, side, side)
  }
  await saveCanvas(sheet, `${server.name} ${info.world}`)
}

function WorldMap({ server: unit, info, dimension, pins, start, selected, placing, tools, onSelect, onPlace }: Shared) {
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
  const [view, setView] = useState<View>({ x: start.x, z: start.z, scale: 1 })
  const [mouse, setMouse] = useState<{ x: number; z: number } | null>(null)
  const [loaded, setLoaded] = useState(0)
  const [wanted, setWanted] = useState(0)
  const place = info.dimensions.find(({ id }) => id === dimension)!
  const [keeping, setKeeping] = useState(false)
  const tap = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (start.count > 0) setView({ x: start.x, z: start.z, scale: 2 })
  }, [start])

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
        const address = tileAddress(server, info.world, dimension, regionX, regionZ, changedAt, info.drawing, small ? '&klein=1' : '')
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
    tap.current = pinch.current.size === 0 ? { x: event.clientX, y: event.clientY } : null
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
    if (tap.current && Math.hypot(event.clientX - tap.current.x, event.clientY - tap.current.y) > 6) tap.current = null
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
    pinch.current.delete(event.pointerId)
    drag.current = null
    if (tap.current && !marking.current) {
      const [x, z] = worldAt(event)
      if (placing) onPlace([Math.floor(x), null, Math.floor(z)])
      else onSelect(null)
    }
    marking.current = false
    tap.current = null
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
          'relative h-[calc(100dvh-17rem-var(--room,0rem))] min-h-96 touch-none overflow-hidden select-none focus-visible:-outline-offset-2',
          picking || placing ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing',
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
        {pins.map((pin) => (
          <button
            key={pin.id}
            type="button"
            style={{ ...spot(pin.x + 0.5, pin.z + 0.5), zIndex: pin.id === selected ? 3 : pin.kind === 'player' ? 2 : 1 }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => onSelect(pin.id)}
            className={cx('absolute -translate-x-1/2 -translate-y-3', (picking || placing) && 'pointer-events-none')}
          >
            <PinMark pin={pin} active={pin.id === selected} label={view.scale >= 0.5 || pin.kind === 'player'} />
          </button>
        ))}
        <div className="absolute top-3 right-3 z-10 grid gap-1.5" onPointerDown={(event) => event.stopPropagation()}>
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
          <Tip text={t`Ganze Karte als Bild speichern`}>
            <Button
              aria-label={t`Ganze Karte als Bild speichern`}
              className="size-9 bg-ground"
              busy={keeping}
              icon={<Camera size={16} />}
              onClick={() => {
                setKeeping(true)
                keepPicture(unit, info, dimension)
                  .catch(complain)
                  .finally(() => setKeeping(false))
              }}
            />
          </Tip>
          {tools}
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
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate(undefined, { onSuccess: () => onClose(), onError: complainOutsideFields })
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
}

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
  const guests = server.online.filter((name) => pin.kind !== 'player' || name !== pin.title)
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line py-3 text-sm">
      <span className="font-medium">{pin.title}</span>
      <span className="text-faint">{KIND[pin.kind]}</span>
      <span className="flex items-center gap-1 font-mono text-xs text-soft">
        {spot}
        <CopyButton text={spot} label={t`Koordinaten kopieren`} />
      </span>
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
          onDimension={(dimension) => setFilters({ dimension })}
          onDeep={(deep) => setFilters({ view: deep ? '3d' : '' })}
        />
      )}
    </ServerPage>
  )
}

function Placed({ server, data, dimension, deep }: { server: ServerDetail; data: MapInfo; dimension: string; deep: boolean }) {
  const state = useApi<PlacesState>(`servers/${server.id}/places`, {}, true, 60_000).data
  const [selected, setSelected] = useState<string | null>(null)
  const [spots, setSpots] = useState(false)
  const [placing, setPlacing] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [look, setLook] = useState<[number, number | null, number] | null>(null)
  const [start, setStart] = useState({ x: data.spawn[0], z: data.spawn[1], count: 0 })
  const pins = useMemo<Pin[]>(
    () => [
      ...(state?.places ?? [])
        .filter((place) => place.dimension === dimension)
        .map(({ id, title, color, x, y, z }) => ({ id, kind: 'place' as const, title, color, x, y, z })),
      ...(spots ? (state?.spots ?? []) : [])
        .filter((spot) => spot.dimension === dimension)
        .map(({ kind, name, uuid, x, y, z }) => ({ id: `${kind}-${uuid}`, kind, title: name, uuid, x, y, z })),
      ...data.players
        .filter((player) => player.dimension === dimension)
        .map(({ name, uuid, x, y, z }) => ({ id: uuid, kind: 'player' as const, title: name, uuid, x: x - 0.5, y, z: z - 0.5 })),
    ],
    [state, spots, data.players, dimension],
  )
  const pin = pins.find(({ id }) => id === selected)
  const go = ({ x, z }: Pin) => setStart(({ count }) => ({ x, z, count: count + 1 }))
  const tools = may(server, 'worlds') && (
    <Tip text={placing ? t`Doch keinen Ort merken` : t`Ort merken`}>
      <Button
        aria-label={t`Ort merken`}
        aria-pressed={placing}
        look={placing ? 'solid' : 'line'}
        className={cx('size-9', !placing && 'bg-ground')}
        icon={<MapPinPlus size={16} />}
        onClick={() => setPlacing(!placing)}
      />
    </Tip>
  )
  const shared: Shared = {
    server,
    info: data,
    dimension,
    pins,
    start,
    selected,
    placing,
    tools,
    onSelect: setSelected,
    onPlace: ([x, y, z]) => {
      setPlacing(false)
      setDraft({ id: null, title: '', color: COLORS[0]!, x, y, z })
    },
  }
  const places = pins.filter(({ kind }) => kind !== 'death' && kind !== 'home')
  return (
    <>
      {deep ? (
        <div className="border-y border-line">
          <ReliefMap {...shared} server={server.id} file={`${server.name} ${data.world} 3D`} onLook={setLook}>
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
        <WorldMap key={`${data.world}${dimension}`} {...shared} />
      )}
      {pin && (
        <Chosen
          key={pin.id}
          server={server}
          world={data.world}
          dimension={dimension}
          pin={pin}
          onGo={() => go(pin)}
          onEdit={() => setDraft({ id: pin.id, title: pin.title, color: pin.color ?? COLORS[0]!, x: pin.x, y: pin.y, z: pin.z })}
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
      {draft && <PlaceDialog server={server.id} world={data.world} dimension={dimension} draft={draft} onClose={() => setDraft(null)} />}
    </>
  )
}

function MapView({
  server,
  dimension,
  deep,
  onDimension,
  onDeep,
}: {
  server: ServerDetail
  dimension: string
  deep: boolean
  onDimension: (dimension: string) => void
  onDeep: (deep: boolean) => void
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
              <Segments label={t`Ansicht`} value={deep ? '3d' : 'flach'} options={VIEWS} onChange={(view) => onDeep(view === '3d')} />
              <span className="text-sm text-faint">{t`Welt „${data.world}“, ${data.players.length} Spieler auf der Karte`}</span>
            </div>
            <Placed key={`${data.world}${current.id}`} server={server} data={data} dimension={current.id} deep={deep} />
          </>
        )
      }}
    </Loaded>
  )
}
