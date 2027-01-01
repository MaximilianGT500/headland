import { Camera, Crosshair, Minus, Plus, RefreshCw, SquareDashed } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { may } from '@shared/rights.ts'
import { CELLS, REGION } from '@shared/tiles.ts'
import type { BackupsState, Job, MapInfo, ServerDetail } from '@shared/types.ts'
import { BEYOND, BORDER, RASTER, RULER } from '../charts/tones.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { saveCanvas } from '../lib/card.ts'
import { count, dateTime, duration, plural } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { loadChanges, loadLayers, slimeSheet, type Sheets } from '../lib/layers.ts'
import { useNames } from '../lib/names.ts'
import type { RegionMark, TileSet } from '../lib/tiles.ts'
import { Button, Field, Select, Tip } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { complain, Dialog } from '../ui/overlay.tsx'
import type { LayerId } from './mapbars.tsx'
import { PinMark, type Pin } from './pins.tsx'
import { isUp } from './power.tsx'

const CHUNK = 16
const CHUNKS = REGION / CHUNK
const FRESH = 'neu'
const SCALES = [0.0625, 0.125, 0.25, 0.5, 1, 2, 4, 8]
const BIGGEST = 8192
const KEPT = 400
const COMPARED = 80

export interface View {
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
const lengthOf = (points: Spot[]) =>
  points.reduce((sum, [x, z], at) => (at === 0 ? 0 : sum + Math.hypot(x - points[at - 1]![0], z - points[at - 1]![1])), 0)

function SectionDialog({
  server,
  world,
  dimension,
  area,
  from,
  onClose,
  onDone,
}: {
  server: MapServer
  world: string
  dimension: string
  area: Area
  from: string | null
  onClose: () => void
  onDone: () => void
}) {
  const state = useApi<BackupsState>(`servers/${server.id}/backups`)
  const [picked, setPicked] = useState(from ?? FRESH)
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
    <Dialog open onClose={onClose} title={t`Ausschnitt ersetzen`}>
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

export const useSaving = (server: string) => useSend(() => send('POST', `servers/${server}/map/save`), [`servers/${server}/map`])

async function keepPicture(name: string, tiles: TileSet) {
  const { regions } = tiles
  const [xs, zs] = [regions.map(([x]) => x), regions.map(([, z]) => z)]
  const [left, top] = [Math.min(...xs), Math.min(...zs)]
  const [wide, high] = [Math.max(...xs) - left + 1, Math.max(...zs) - top + 1]
  const side = Math.min(REGION, Math.max(16, 2 ** Math.floor(Math.log2(BIGGEST / Math.max(wide, high)))))
  const sheet = Object.assign(document.createElement('canvas'), { width: wide * side, height: high * side })
  const pen = sheet.getContext('2d')!
  for (const mark of regions) {
    const picture = new Image()
    picture.src = tiles.addressOf(mark, side <= REGION / 4)
    await picture.decode().catch(() => undefined)
    if (picture.naturalWidth > 0) pen.drawImage(picture, (mark[0] - left) * side, (mark[1] - top) * side, side, side)
  }
  await saveCanvas(sheet, name)
}

function drawGrid(pen: CanvasRenderingContext2D, view: View, size: { width: number; height: number }) {
  const [left, top] = [view.x - size.width / 2 / view.scale, view.z - size.height / 2 / view.scale]
  const lines = (step: number, tone: string, wide: number) => {
    pen.strokeStyle = tone
    pen.lineWidth = wide
    pen.beginPath()
    for (let x = Math.ceil(left / step) * step; x < left + size.width / view.scale; x += step) {
      const at = Math.round((x - left) * view.scale) + 0.5
      pen.moveTo(at, 0)
      pen.lineTo(at, size.height)
    }
    for (let z = Math.ceil(top / step) * step; z < top + size.height / view.scale; z += step) {
      const at = Math.round((z - top) * view.scale) + 0.5
      pen.moveTo(0, at)
      pen.lineTo(size.width, at)
    }
    pen.stroke()
  }
  if (view.scale * CHUNK >= 7) lines(CHUNK, RASTER.chunk, 1)
  lines(REGION, RASTER.region, 1.5)
}

export type MapServer = Pick<ServerDetail, 'id' | 'name' | 'state' | 'level' | 'areas'>

export interface Shared {
  server: MapServer
  info: MapInfo
  dimension: string
  tiles: TileSet
  now: TileSet | null
  split: string | null
  changes: boolean
  layers: Set<LayerId>
  pins: Pin[]
  start: { x: number; z: number; count: number }
  selected: string | null
  placing: boolean
  measuring: boolean
  tools: ReactNode
  lens: RefObject<View>
  onSelect: (id: string | null) => void
  onPlace: (spot: [x: number, y: number | null, z: number]) => void
  onLeft: (count: number) => void
  onChanged: (count: number | null) => void
}

export function WorldMap({
  server: unit,
  info,
  dimension,
  tiles,
  now,
  split,
  changes,
  layers,
  pins,
  start,
  selected,
  placing,
  measuring,
  tools,
  lens,
  onSelect,
  onPlace,
  onLeft,
  onChanged,
}: Shared) {
  const server = unit.id
  const [picking, setPicking] = useState(false)
  const [area, setArea] = useState<Area | null>(null)
  const [asking, setAsking] = useState(false)
  const saving = useSaving(server)
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const pictures = useRef(new Map<string, HTMLImageElement>())
  const latest = useRef(new Map<string, HTMLImageElement>())
  const sheets = useRef(new Map<string, Sheets | 'loading' | 'none'>())
  const slimes = useRef(new Map<string, HTMLCanvasElement>())
  const marks = useRef(new Map<string, { count: number; sheet: HTMLCanvasElement } | 'loading' | 'none'>())
  const drag = useRef<{ x: number; z: number; startX: number; startY: number } | null>(null)
  const pinch = useRef(new Map<number, { x: number; y: number }>())
  const frame = useRef(0)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [view, setView] = useState<View>(lens.current)
  const [mouse, setMouse] = useState<{ x: number; z: number } | null>(null)
  const [turn, setTurn] = useState(0)
  const [left, setLeft] = useState(0)
  const [keeping, setKeeping] = useState(false)
  const [cut, setCut] = useState(0.5)
  const [points, setPoints] = useState<Spot[]>([])
  const cutting = useRef(false)
  const tap = useRef<{ x: number; y: number } | null>(null)
  const border = info.dimensions.find(({ id }) => id === dimension)?.border ?? null
  const again = () => setTurn((before) => before + 1)
  const { nameOf } = useNames(server, layers.has('biomes'))

  useEffect(() => {
    if (start.count > 0) setView((before) => ({ x: start.x, z: start.z, scale: Math.max(2, before.scale) }))
  }, [start])
  useEffect(() => {
    if (!measuring) setPoints([])
  }, [measuring])
  useEffect(() => {
    lens.current = view
  }, [view])
  useEffect(() => onLeft(left), [left])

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
      const small = view.scale <= 0.25
      const [west, north] = [view.x - size.width / 2 / view.scale, view.z - size.height / 2 / view.scale]
      const [across, down] = [(x: number) => Math.round((x - west) * view.scale), (z: number) => Math.round((z - north) * view.scale)]
      const seen = ({ regions }: TileSet) =>
        regions.flatMap((mark): { mark: RegionMark; spot: [number, number, number, number] }[] => {
          const [x, y] = [across(mark[0] * REGION), down(mark[1] * REGION)]
          const [wide, high] = [across((mark[0] + 1) * REGION) - x, down((mark[1] + 1) * REGION) - y]
          return x > size.width || y > size.height || x + wide < 0 || y + high < 0 ? [] : [{ mark, spot: [x, y, wide, high] }]
        })
      let missing = 0
      const paint = (set: TileSet, keep: boolean) => {
        pen.imageSmoothingEnabled = view.scale < 1
        for (const { mark, spot } of seen(set)) {
          const address = set.addressOf(mark, small)
          let picture = pictures.current.get(address)
          if (!picture) {
            picture = new Image()
            picture.decoding = 'async'
            picture.onload = picture.onerror = again
            picture.src = address
            pictures.current.set(address, picture)
          }
          const key = `${mark[0]} ${mark[1]}`
          if (!picture.complete) missing++
          const ready = picture.complete && picture.naturalWidth > 0
          if (ready && keep) latest.current.set(key, picture)
          const shown = ready ? picture : keep ? latest.current.get(key) : undefined
          if (shown) pen.drawImage(shown, ...spot)
        }
      }
      if (split !== null && now) {
        const edge = Math.round(size.width * cut)
        paint(now, false)
        pen.clearRect(0, 0, edge, size.height)
        pen.save()
        pen.beginPath()
        pen.rect(0, 0, edge, size.height)
        pen.clip()
        paint(tiles, true)
        pen.restore()
      } else paint(tiles, true)
      if (pictures.current.size > KEPT) {
        const needed = new Set([tiles, ...(now ? [now] : [])].flatMap((set) => seen(set).map(({ mark }) => set.addressOf(mark, small))))
        for (const address of pictures.current.keys())
          if (pictures.current.size > KEPT / 2 && !needed.has(address)) pictures.current.delete(address)
      }

      pen.imageSmoothingEnabled = false
      if (layers.has('lived') || layers.has('biomes'))
        for (const { mark, spot } of seen(tiles)) {
          const key = `${tiles.key} ${mark.join(' ')}`
          const known = sheets.current.get(key)
          if (!known) {
            sheets.current.set(key, 'loading')
            void loadLayers(tiles, mark)
              .then(
                (found) => sheets.current.set(key, found),
                () => sheets.current.set(key, 'none'),
              )
              .then(again)
          }
          if (typeof known !== 'object') continue
          if (layers.has('biomes') && known.biomes) pen.drawImage(known.biomes, ...spot)
          if (layers.has('lived') && known.lived) pen.drawImage(known.lived, ...spot)
        }
      if (layers.has('slime') && info.slime && dimension === 'minecraft:overworld' && view.scale * CHUNK >= 3)
        for (const { mark, spot } of seen(tiles)) {
          const key = `${mark[0]} ${mark[1]}`
          let found = slimes.current.get(key)
          if (!found) slimes.current.set(key, (found = slimeSheet(mark[0], mark[1], info.slime)))
          pen.drawImage(found, ...spot)
        }
      if (changes && now) {
        const spots = new Map([...seen(now), ...seen(tiles)].map((entry) => [`${entry.mark[0]} ${entry.mark[1]}`, entry.spot]))
        const needed = new Set<string>()
        let [sum, whole] = [0, true]
        for (const [key, spot] of spots) {
          const [old, fresh] = [tiles, now].map(({ regions }) => regions.find(([x, z]) => `${x} ${z}` === key))
          const name = `${key} ${old?.[2]} ${fresh?.[2]}`
          needed.add(name)
          const known = marks.current.get(name)
          if (!known) {
            marks.current.set(name, 'loading')
            void loadChanges(tiles, old, now, fresh)
              .then(
                (found) => marks.current.set(name, found),
                () => marks.current.set(name, 'none'),
              )
              .then(again)
          }
          if (typeof known === 'object') {
            pen.drawImage(known.sheet, ...spot)
            sum += known.count
          } else if (known !== 'none') whole = false
        }
        for (const [name, known] of marks.current)
          if (marks.current.size > COMPARED && known !== 'loading' && !needed.has(name)) marks.current.delete(name)
        onChanged(whole ? sum : null)
      }
      if (layers.has('grid')) drawGrid(pen, view, size)
      if (layers.has('border') && border) {
        const half = border.size / 2
        const [x, y] = [across(border.x - half), down(border.z - half)]
        const [wide, high] = [across(border.x + half) - x, down(border.z + half) - y]
        pen.fillStyle = BEYOND
        pen.beginPath()
        pen.rect(0, 0, size.width, size.height)
        pen.rect(x, y, wide, high)
        pen.fill('evenodd')
        pen.strokeStyle = BORDER
        pen.lineWidth = 2
        pen.strokeRect(x, y, wide, high)
      }
      if (points.length > 0) {
        const spots = points.map(([x, z]): Spot => [across(x + 0.5), down(z + 0.5)])
        for (const [tone, wide] of [
          [RASTER.under, 5],
          [RULER, 2.5],
        ] as const) {
          pen.strokeStyle = tone
          pen.lineWidth = wide
          pen.lineJoin = pen.lineCap = 'round'
          pen.beginPath()
          spots.forEach(([x, y], at) => (at === 0 ? pen.moveTo(x, y) : pen.lineTo(x, y)))
          pen.stroke()
          pen.fillStyle = tone
          for (const [x, y] of spots) {
            pen.beginPath()
            pen.arc(x, y, wide + 1, 0, Math.PI * 2)
            pen.fill()
          }
        }
      }
      setLeft(missing)
    })
    return () => cancelAnimationFrame(frame.current)
  }, [view, size, turn, tiles, now, split, changes, cut, layers, points, info.slime, border, dimension])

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
      const place = element.getBoundingClientRect()
      zoomAt(view.scale * Math.exp(-event.deltaY * 0.0016), event.clientX - place.left, event.clientY - place.top)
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
      const wide = Math.hypot(event.clientX - other.x, event.clientY - other.y)
      pinch.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (before > 0)
        zoomAt((view.scale * wide) / before, (event.clientX + other.x) / 2 - frameBox.left, (event.clientY + other.y) / 2 - frameBox.top)
      drag.current = null
      return
    }
    const from = drag.current
    if (from)
      setView((before) => ({
        ...before,
        x: from.x - (event.clientX - from.startX) / before.scale,
        z: from.z - (event.clientY - from.startY) / before.scale,
      }))
  }
  const onUp = (event: PointerEvent<HTMLDivElement>) => {
    pinch.current.delete(event.pointerId)
    drag.current = null
    if (tap.current && !marking.current) {
      const [x, z] = worldAt(event)
      if (measuring) setPoints((before) => [...before, [Math.floor(x), Math.floor(z)]])
      else if (placing) onPlace([Math.floor(x), null, Math.floor(z)])
      else onSelect(null)
    }
    marking.current = false
    tap.current = null
  }
  const onCut = (event: PointerEvent<HTMLElement>) => {
    const place = box.current!.getBoundingClientRect()
    if (cutting.current) setCut(Math.max(0.03, Math.min(0.97, (event.clientX - place.left) / place.width)))
  }
  const spot = (x: number, z: number) => ({
    left: size.width / 2 + (x - view.x) * view.scale,
    top: size.height / 2 + (z - view.z) * view.scale,
  })
  const step = 64 / view.scale
  const marked = area && cornersOf(area)
  const [lookX, lookZ] = mouse ? [Math.floor(mouse.x), Math.floor(mouse.z)] : [Math.floor(view.x), Math.floor(view.z)]
  const facts = (() => {
    const [chunkX, chunkZ] = chunkAt(lookX, lookZ)
    const [regionX, regionZ] = [Math.floor(lookX / REGION), Math.floor(lookZ / REGION)]
    const found: string[] = []
    if (layers.has('grid')) found.push(t`Chunk ${chunkX} ${chunkZ}`, `r.${regionX}.${regionZ}.mca`)
    const mark = tiles.regions.find(([x, z]) => x === regionX && z === regionZ)
    const known = mark && sheets.current.get(`${tiles.key} ${mark.join(' ')}`)
    if (typeof known === 'object' && known.layers) {
      const [insideX, insideZ] = [lookX - regionX * REGION, lookZ - regionZ * REGION]
      const biome = known.layers.names[known.layers.biomes[(insideZ >> 2) * CELLS + (insideX >> 2)]!]
      const lived = known.layers.lived[(insideZ >> 4) * CHUNKS + (insideX >> 4)]!
      if (layers.has('biomes') && biome) found.push(nameOf('biome', biome))
      if (layers.has('lived')) found.push(lived > 0 ? t`${duration(lived)} belebt` : t`Noch nie belebt`)
    }
    return found
  })()
  const way = lengthOf(points)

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
          const move = event.target === event.currentTarget ? moves[event.key] : undefined
          if (move) {
            event.preventDefault()
            setView((before) => ({ ...before, x: before.x + move[0], z: before.z + move[1] }))
          }
          if (event.key === '+' || event.key === '-')
            zoomAt(nearestScale(view.scale, event.key === '+' ? 1 : -1), size.width / 2, size.height / 2)
        }}
        className={cx(
          'relative h-[calc(100dvh-17rem-var(--bars,0rem)-var(--room,0rem))] min-h-96 touch-none overflow-hidden select-none focus-visible:-outline-offset-2',
          picking || placing || measuring ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing',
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
            className={cx('absolute -translate-x-1/2 -translate-y-3', (picking || placing || measuring) && 'pointer-events-none')}
          >
            <PinMark pin={pin} active={pin.id === selected} label={view.scale >= 0.5 || pin.kind === 'player'} />
          </button>
        ))}
        {split !== null && (
          <>
            <button
              type="button"
              aria-label={t`Vergleich verschieben`}
              style={{ left: `${cut * 100}%` }}
              onPointerDown={(event) => {
                event.stopPropagation()
                event.currentTarget.setPointerCapture(event.pointerId)
                cutting.current = true
              }}
              onPointerMove={onCut}
              onPointerUp={() => (cutting.current = false)}
              onPointerCancel={() => (cutting.current = false)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                event.preventDefault()
                setCut((before) => Math.max(0.03, Math.min(0.97, before + (event.key === 'ArrowLeft' ? -0.04 : 0.04))))
              }}
              className="absolute inset-y-0 z-5 w-6 -translate-x-1/2 cursor-ew-resize touch-none before:absolute before:inset-y-0 before:left-1/2 before:w-0.5 before:-translate-x-1/2 before:bg-white before:outline-1 before:outline-black/60"
            >
              <span className="absolute top-1/2 left-1/2 flex h-9 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-0.5 rounded-full border border-black bg-white">
                <span className="h-3.5 w-px bg-black" />
                <span className="h-3.5 w-px bg-black" />
              </span>
            </button>
            <span
              style={{ right: `${(1 - cut) * 100}%` }}
              className="num pointer-events-none absolute bottom-3 z-5 mr-3 rounded-md bg-ground px-2.5 py-1 text-xs whitespace-nowrap"
            >
              {split}
            </span>
            <span
              style={{ left: `${cut * 100}%` }}
              className="pointer-events-none absolute bottom-3 z-5 ml-3 rounded-md bg-ground px-2.5 py-1 text-xs whitespace-nowrap"
            >
              {t`Jetzt`}
            </span>
          </>
        )}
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
                keepPicture(`${unit.name} ${info.world}`, tiles)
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
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 py-3 text-sm">
        <span className="num font-mono text-xs text-soft">{t`X ${lookX}  Z ${lookZ}`}</span>
        {facts.map((fact) => (
          <span key={fact} className="num text-xs text-soft">
            {fact}
          </span>
        ))}
        {marked ? (
          <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="num">{t`${marked.wide} × ${marked.high} Chunks markiert`}</span>
            <Button onClick={() => setAsking(true)}>{t`Ausschnitt ersetzen`}</Button>
          </span>
        ) : measuring && points.length > 1 ? (
          <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="num font-medium">{plural(Math.round(way), t`Block¦Strecke`, t`Blöcke¦Strecke`)}</span>
            <span className="num text-faint">{t`${count(points.length)} Punkte`}</span>
            <Button onClick={() => setPoints([])}>{t`Neu messen`}</Button>
          </span>
        ) : (
          <span className="text-faint">
            {picking
              ? t`Zieh ein Rechteck über die Stelle, die du zurückholen willst.`
              : measuring
                ? t`Klick auf den Anfang und dann auf jeden weiteren Punkt.`
                : left > 0
                  ? t`Die Karte wird gezeichnet`
                  : t`${plural(tiles.regions.length, t`Region`, t`Regionen`)} gezeichnet, so wie sie zuletzt gespeichert wurden`}
          </span>
        )}
      </div>
      {asking && area && (
        <SectionDialog
          server={unit}
          world={info.world}
          dimension={dimension}
          area={area}
          from={tiles.key || null}
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false)
            setPicking(false)
            setArea(null)
          }}
        />
      )}
    </div>
  )
}
