import { Camera as CameraIcon, Crosshair, Minus, Orbit, Plus, RotateCcw, RotateCw } from 'lucide-react'
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import type { MapInfo } from '@shared/types.ts'
import { pictureOf } from '../lib/api.ts'
import { saveCanvas } from '../lib/card.ts'
import { t } from '../lib/i18n.ts'
import { Button, Tip } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty } from '../ui/layout.tsx'
import { complain } from '../ui/overlay.tsx'
import { createRelief, type Relief } from '../ui/relief-gl.ts'
import { PinMark, type Pin } from './pins.tsx'

export const tileAddress = (
  server: string,
  world: string,
  dimension: string,
  x: number,
  z: number,
  at: number,
  drawing: string,
  more = '',
) => `servers/${server}/map/${encodeURIComponent(world)}/${encodeURIComponent(dimension)}/${x}.${z}?at=${at}&v=${drawing}${more}`

const toneOf = (element: Element): [number, number, number] => {
  const text = getComputedStyle(element).getPropertyValue('--color-edge').trim()
  return [1, 3, 5].map((at) => (parseInt(text.slice(at, at + 2), 16) || 0) / 255) as [number, number, number]
}
const SPEED = 0.16
const TAP = 6

export function ReliefMap({
  server,
  info,
  dimension,
  pins,
  start,
  selected,
  placing,
  file,
  onSelect,
  onPlace,
  onLook,
  children,
}: {
  server: string
  info: MapInfo
  dimension: string
  pins: Pin[]
  start: { x: number; z: number; count: number }
  selected: string | null
  placing: boolean
  file: string
  onSelect: (id: string | null) => void
  onPlace: (spot: [x: number, y: number | null, z: number]) => void
  onLook: (spot: [x: number, y: number | null, z: number] | null) => void
  children?: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const relief = useRef<Relief | null>(null)
  const marks = useRef(new Map<string, HTMLButtonElement>())
  const shown = useRef(pins)
  const [left, setLeft] = useState(0)
  const [failed, setFailed] = useState(false)
  const [flying, setFlying] = useState(false)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const tap = useRef<{ x: number; y: number } | null>(null)
  const grip = useRef<[x: number, z: number] | null>(null)
  const place = info.dimensions.find(({ id }) => id === dimension)!
  const regions = JSON.stringify(place.regions)

  const settle = () => {
    const view = relief.current
    if (!view) return
    for (const pin of shown.current) {
      const element = marks.current.get(pin.id)
      if (!element) continue
      const height = pin.y ?? (view.heightAt(pin.x, pin.z) ?? 64) + 1
      const spot = view.spotOf([pin.x + 0.5, height + 1.6, pin.z + 0.5])
      element.style.display = spot ? '' : 'none'
      if (!spot) continue
      element.style.transform = `translate(${spot.left}px, ${spot.top}px) translate(-50%, -100%)`
      element.style.opacity = spot.hidden ? '0.45' : '1'
      element.style.zIndex = String(Math.max(1, 5000 - Math.round(spot.far)))
    }
  }

  useEffect(() => {
    const holder = box.current!
    const canvas = document.createElement('canvas')
    canvas.className = 'absolute inset-0 size-full'
    holder.prepend(canvas)
    const made = createRelief(canvas, {
      regions: JSON.parse(regions) as MapInfo['dimensions'][number]['regions'],
      addressOf: (x, z, at, heights) =>
        pictureOf(tileAddress(server, info.world, dimension, x, z, at, info.drawing, heights ? '&hoch=1' : '')),
      haze: toneOf(holder),
      onLoad: setLeft,
    })
    if (!made) setFailed(true)
    else {
      made.onDraw(settle)
      made.move({ ...(relief.current?.camera ?? {}), x: start.x, z: start.z })
    }
    relief.current = made
    const watch = new ResizeObserver(() => made?.wake())
    watch.observe(holder)
    return () => {
      watch.disconnect()
      made?.drop()
      canvas.remove()
    }
  }, [server, info.world, info.drawing, dimension, regions])

  useEffect(() => {
    shown.current = pins
    settle()
  }, [pins, selected])
  useEffect(() => {
    if (start.count > 0) relief.current?.move({ x: start.x, z: start.z, far: Math.min(170, relief.current.camera.far) })
  }, [start])
  useEffect(() => {
    if (!flying) return
    let [frame, before] = [0, performance.now()]
    const step = (now: number) => {
      const view = relief.current
      view?.move({ turn: view.camera.turn + ((now - before) / 1000) * SPEED })
      before = now
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [flying])
  useEffect(() => {
    const holder = box.current!
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const view = relief.current
      if (view) view.move({ far: view.camera.far * Math.exp(event.deltaY * 0.0014) })
    }
    holder.addEventListener('wheel', onWheel, { passive: false })
    return () => holder.removeEventListener('wheel', onWheel)
  }, [])

  const spotAt = (event: { clientX: number; clientY: number }): [number, number] => {
    const area = box.current!.getBoundingClientRect()
    return [event.clientX - area.left, event.clientY - area.top]
  }
  const onDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    tap.current = pointers.current.size === 1 ? { x: event.clientX, y: event.clientY } : null
    grip.current = relief.current?.onPlane(...spotAt(event)) ?? null
    setFlying(false)
  }
  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const view = relief.current
    if (!view) return
    const known = pointers.current.get(event.pointerId)
    if (!known) {
      const spot = view.isSettled() ? view.pick(...spotAt(event)) : null
      return onLook(spot)
    }
    const [dx, dy] = [event.clientX - known.x, event.clientY - known.y]
    const { camera } = view
    if (pointers.current.size === 2) {
      const other = [...pointers.current].find(([id]) => id !== event.pointerId)![1]
      const [before, now] = [Math.hypot(known.x - other.x, known.y - other.y), Math.hypot(event.clientX - other.x, event.clientY - other.y)]
      const [angle, next] = [Math.atan2(known.y - other.y, known.x - other.x), Math.atan2(event.clientY - other.y, event.clientX - other.x)]
      const twist = Math.atan2(Math.sin(next - angle), Math.cos(next - angle))
      view.move({ far: (camera.far * before) / Math.max(1, now), turn: camera.turn - twist, tilt: camera.tilt + dy * 0.0025 })
    } else if (event.buttons === 2 || event.ctrlKey || event.shiftKey) {
      view.move({ turn: camera.turn + dx * 0.006, tilt: camera.tilt + dy * 0.005 })
    } else {
      const spot = view.onPlane(...spotAt(event))
      if (spot && grip.current) {
        const [x, z] = [grip.current[0] - spot[0], grip.current[1] - spot[1]]
        const limit = camera.far * 1.5
        view.move({ x: camera.x + Math.max(-limit, Math.min(limit, x)), z: camera.z + Math.max(-limit, Math.min(limit, z)) })
      }
    }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (tap.current && Math.hypot(event.clientX - tap.current.x, event.clientY - tap.current.y) > TAP) tap.current = null
  }
  const onUp = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId)
    grip.current = null
    if (!tap.current) return
    tap.current = null
    const spot = relief.current?.pick(...spotAt(event))
    if (placing && spot) onPlace([spot[0], spot[1] + 1, spot[2]])
    else if (!placing) onSelect(null)
  }
  const move = (across: number, ahead: number) => {
    const view = relief.current
    if (!view) return
    const { camera } = view
    const step = camera.far * 0.12
    view.move({
      x: camera.x + (Math.cos(camera.turn) * across + Math.sin(camera.turn) * ahead) * step,
      z: camera.z + (Math.sin(camera.turn) * across - Math.cos(camera.turn) * ahead) * step,
    })
  }
  const turn = (by: number, tilt = 0) => {
    const view = relief.current
    view?.move({ turn: view.camera.turn + by, tilt: view.camera.tilt + tilt })
  }
  const zoom = (by: number) => {
    const view = relief.current
    view?.move({ far: view.camera.far * by })
  }
  const keep = async () => {
    const canvas = await relief.current!.picture()
    const sheet = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height })
    const pen = sheet.getContext('2d')!
    pen.fillStyle = getComputedStyle(box.current!).getPropertyValue('--color-ground')
    pen.fillRect(0, 0, sheet.width, sheet.height)
    pen.drawImage(canvas, 0, 0)
    await saveCanvas(sheet, file)
  }

  if (failed)
    return (
      <Empty title={t`Dein Browser zeigt hier kein 3D`}>
        {t`Dafür braucht er WebGL 2. Schalte in seinen Einstellungen die Hardwarebeschleunigung ein oder nimm die flache Karte.`}
      </Empty>
    )
  const KEYS: Record<string, () => void> = {
    ArrowLeft: () => move(-1, 0),
    ArrowRight: () => move(1, 0),
    ArrowUp: () => move(0, 1),
    ArrowDown: () => move(0, -1),
    q: () => turn(-0.2),
    e: () => turn(0.2),
    r: () => turn(0, 0.12),
    f: () => turn(0, -0.12),
    '+': () => zoom(0.8),
    '-': () => zoom(1.25),
  }
  const tools: [label: string, icon: ReactNode, run: () => void, on?: boolean][] = [
    [t`Größer`, <Plus size={16} />, () => zoom(0.75)],
    [t`Kleiner`, <Minus size={16} />, () => zoom(1.35)],
    [t`Nach links drehen`, <RotateCcw size={16} />, () => turn(-Math.PI / 8)],
    [t`Nach rechts drehen`, <RotateCw size={16} />, () => turn(Math.PI / 8)],
    [t`Zum Spawn`, <Crosshair size={16} />, () => relief.current?.move({ x: info.spawn[0], z: info.spawn[1], far: 260 })],
    [flying ? t`Rundflug anhalten` : t`Rundflug`, <Orbit size={16} />, () => setFlying(!flying), flying],
    [t`Als Bild speichern`, <CameraIcon size={16} />, () => void keep().catch(complain)],
  ]
  return (
    <div
      ref={box}
      role="application"
      aria-label={t`Welt in 3D. Pfeiltasten bewegen, Q und E drehen, R und F kippen, Plus und Minus vergrößern`}
      tabIndex={0}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={() => onLook(null)}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        const run = KEYS[event.key]
        if (!run || event.target !== event.currentTarget || event.metaKey || event.ctrlKey) return
        event.preventDefault()
        run()
      }}
      className={cx(
        'relative isolate h-[calc(100dvh-17rem-var(--room,0rem))] min-h-96 touch-none overflow-hidden bg-linear-to-b from-raise to-ground select-none focus-visible:-outline-offset-2',
        placing ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing',
      )}
    >
      {pins.map((pin) => (
        <button
          key={pin.id}
          type="button"
          ref={(element) => {
            if (element) marks.current.set(pin.id, element)
            else marks.current.delete(pin.id)
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => onSelect(pin.id)}
          className={cx('absolute top-0 left-0 will-change-transform', placing && 'pointer-events-none')}
        >
          <PinMark pin={pin} active={pin.id === selected} />
        </button>
      ))}
      <div className="absolute top-3 right-3 z-[6000] grid gap-1.5" onPointerDown={(event) => event.stopPropagation()}>
        {tools.map(([label, icon, run, on]) => (
          <Tip key={label} text={label}>
            <Button
              aria-label={label}
              look={on ? 'solid' : 'line'}
              className={cx('size-9', !on && 'bg-ground')}
              icon={icon}
              onClick={run}
            />
          </Tip>
        ))}
        {children}
      </div>
      {left > 0 && (
        <span role="status" className="absolute bottom-3 left-3 z-[6000] rounded-md bg-ground px-2.5 py-1 text-xs text-soft">
          {t`Die Welt wird aufgebaut`}
        </span>
      )}
    </div>
  )
}
