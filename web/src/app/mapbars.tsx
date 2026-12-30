import { Clapperboard, Diff, Layers, Moon, Pause, Play, SquareSplitHorizontal, Sun } from 'lucide-react'
import { useEffect, useRef, useState, type SubmitEvent, type ReactNode, type RefObject } from 'react'
import { may } from '@shared/rights.ts'
import type { Border, MapInfo, PastMoment, ServerDetail } from '@shared/types.ts'
import { BORDER, HEAT, SLIME } from '../charts/tones.ts'
import { fieldsOf, send, useSend } from '../lib/api.ts'
import { count, dateTime, time } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { Button, Field, Input, Switch } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { complain, complainOutsideFields, Dialog, notify, Popover } from '../ui/overlay.tsx'
import { Slider } from '../ui/slider.tsx'

export type LayerId = 'grid' | 'slime' | 'lived' | 'biomes' | 'border'
const LAYER_IDS: LayerId[] = ['grid', 'biomes', 'lived', 'slime', 'border']
export const layersIn = (text: string | undefined) =>
  new Set((text ?? '').split('.').filter((id): id is LayerId => LAYER_IDS.includes(id as LayerId)))

const Patch = ({ tone }: { tone: string }) => (
  <span aria-hidden="true" className="size-3 shrink-0 rounded-sm border border-edge" style={{ background: tone }} />
)

function BorderDialog({
  server,
  dimension,
  border,
  spawn,
  onClose,
}: {
  server: ServerDetail
  dimension: string
  border: Border | null
  spawn: [number, number]
  onClose: () => void
}) {
  const [wish, setWish] = useState({
    x: String(border?.x ?? spawn[0]),
    z: String(border?.z ?? spawn[1]),
    size: String(border?.size ?? 4000),
  })
  const save = useSend(
    () => send('POST', `servers/${server.id}/map/border`, { dimension, x: wish.x, z: wish.z, size: wish.size }),
    [`servers/${server.id}/map`],
  )
  const problems = fieldsOf(save.error)
  const running = server.state === 'running'
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        notify(t`Weltgrenze gesetzt`)
        onClose()
      },
      onError: complainOutsideFields,
    })
  }
  const field = (key: 'x' | 'z' | 'size', label: string, hint?: string) => (
    <Field label={label} hint={hint} error={problems[key] ?? null}>
      {(id) => (
        <Input
          id={id}
          inputMode="numeric"
          value={wish[key]}
          onChange={(event) => setWish({ ...wish, [key]: event.target.value.replace(/[^\d-]/g, '') })}
          className="num"
        />
      )}
    </Field>
  )
  return (
    <Dialog open onClose={onClose} title={t`Weltgrenze`}>
      <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-5">
        <div className="grid grid-cols-2 gap-4">
          {field('x', t`Mitte X`)}
          {field('z', t`Mitte Z`)}
        </div>
        {field(
          'size',
          t`Breite in Blöcken`,
          t`Von einer Seite zur anderen. Niemand kommt darüber hinaus, und dort entsteht keine neue Welt.`,
        )}
        <div className="flex items-center justify-between gap-4">
          <p className="text-xs text-wait">{running ? null : t`Das geht nur, während der Server läuft.`}</p>
          <Button type="submit" look="solid" disabled={!running} busy={save.isPending}>
            {t`Setzen`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function LayerMenu({
  server,
  info,
  dimension,
  layers,
  onChange,
}: {
  server: ServerDetail
  info: MapInfo
  dimension: string
  layers: Set<LayerId>
  onChange: (layers: Set<LayerId>) => void
}) {
  const [asking, setAsking] = useState(false)
  const border = info.dimensions.find(({ id }) => id === dimension)?.border ?? null
  const above = dimension === 'minecraft:overworld'
  const entries: { id: LayerId; title: string; hint: string; mark?: ReactNode; shown?: boolean }[] = [
    { id: 'grid', title: t`Raster`, hint: t`Chunks und Regionen, mit Namen der Datei` },
    { id: 'biomes', title: t`Biome`, hint: t`Welches Gelände wo liegt, der Name steht unter der Karte` },
    {
      id: 'lived',
      title: t`Belebte Gegend`,
      hint: t`Wie lange sich dort Spieler aufgehalten haben`,
      mark: (
        <span className="mt-1.5 flex items-center gap-2 text-xs text-faint">
          {t`kurz`}
          <span
            aria-hidden="true"
            className="h-1.5 w-24 rounded-full"
            style={{ background: `linear-gradient(to right, ${HEAT.join()})` }}
          />
          {t`lang`}
        </span>
      ),
    },
    {
      id: 'slime',
      title: t`Schleim-Chunks`,
      hint: t`Hier entstehen unter Höhe 40 Schleime`,
      mark: <Patch tone={SLIME} />,
      shown: above && info.slime !== null,
    },
    {
      id: 'border',
      title: t`Weltgrenze`,
      hint: border ? t`${count(border.size)} Blöcke breit` : t`Noch keine gesetzt`,
      mark: border ? <Patch tone={BORDER} /> : null,
    },
  ]
  return (
    <>
      <Popover
        label={t`Ebenen`}
        trigger={
          <Button icon={<Layers size={14} />} className={cx(layers.size > 0 && 'bg-raise')}>
            {layers.size > 0 ? t`Ebenen (${layers.size})` : t`Ebenen`}
          </Button>
        }
      >
        <ul className="divide-y divide-line">
          {entries
            .filter(({ shown }) => shown !== false)
            .map(({ id, title, hint, mark }) => (
              <li key={id} className="flex items-start justify-between gap-4 py-3">
                <span className="min-w-0">
                  <span className="flex items-center gap-2 font-medium">
                    {title}
                    {id === 'slime' || id === 'border' ? mark : null}
                  </span>
                  <span className="block text-xs text-faint">{hint}</span>
                  {id === 'lived' && mark}
                  {id === 'border' && may(server, 'worlds') && (
                    <Button className="mt-2" onClick={() => setAsking(true)}>
                      {border ? t`Ändern` : t`Setzen`}
                    </Button>
                  )}
                </span>
                <Switch
                  label={title}
                  checked={layers.has(id)}
                  disabled={id === 'border' && !border}
                  onChange={(on) => {
                    const next = new Set(layers)
                    if (on) next.add(id)
                    else next.delete(id)
                    onChange(next)
                  }}
                />
              </li>
            ))}
        </ul>
      </Popover>
      {asking && <BorderDialog server={server} dimension={dimension} border={border} spawn={info.spawn} onClose={() => setAsking(false)} />}
    </>
  )
}

const PACE = 1100
const Toggle = ({ on, icon, label, onClick }: { on: boolean; icon: ReactNode; label: string; onClick: () => void }) => (
  <Button aria-pressed={on} icon={icon} className={cx(on && 'bg-raise')} onClick={onClick}>
    {label}
  </Button>
)

export function Timeline({
  moments,
  at,
  busy,
  split,
  changes,
  changed,
  flat,
  onAt,
  onSplit,
  onChanges,
  onFilm,
}: {
  moments: PastMoment[]
  at: number
  busy: RefObject<number>
  split: boolean
  changes: boolean
  changed: number | null
  flat: boolean
  onAt: (at: number) => void
  onSplit: (on: boolean) => void
  onChanges: (on: boolean) => void
  onFilm: (() => Promise<void>) | null
}) {
  const [playing, setPlaying] = useState(false)
  const [filming, setFilming] = useState(false)
  const place = useRef(at)
  place.current = at
  useEffect(() => {
    if (!playing) return
    let since = performance.now()
    const timer = setInterval(() => {
      if (busy.current > 0 || performance.now() - since < PACE) return
      since = performance.now()
      if (place.current >= moments.length) setPlaying(false)
      else onAt(place.current + 1)
    }, 120)
    return () => clearInterval(timer)
  }, [playing, moments.length])
  if (moments.length === 0)
    return (
      <p className="border-b border-line py-3 text-sm text-faint">
        {t`Noch gibt es kein Backup mit dieser Welt. Mit jedem Backup kommt hier ein Moment dazu.`}
      </p>
    )
  const now = at >= moments.length
  const moment = moments[at]
  const textOf = (value: number) => (value >= moments.length ? t`Jetzt` : dateTime(moments[value]!.at))
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line py-3 text-sm">
      <Button
        aria-label={playing ? t`Anhalten` : t`Abspielen`}
        icon={playing ? <Pause size={14} /> : <Play size={14} />}
        onClick={() => {
          if (!playing && now) onAt(0)
          setPlaying(!playing)
        }}
      />
      <Slider
        label={t`Zeitpunkt`}
        value={at}
        min={0}
        max={moments.length}
        marks={moments.length <= 40 ? moments.map((_, index) => index) : []}
        textOf={textOf}
        onChange={(value) => {
          setPlaying(false)
          onAt(value)
        }}
        className="min-w-48 flex-1"
      />
      <span className="num w-64 max-w-full truncate">
        <span className="font-medium">{textOf(at)}</span>
        {moment && say(moment.note) && <span className="text-faint">{` ${say(moment.note)}`}</span>}
      </span>
      <span className="flex flex-wrap items-center gap-2">
        {flat && (
          <>
            <Toggle on={split} icon={<SquareSplitHorizontal size={14} />} label={t`Vergleichen`} onClick={() => onSplit(!split)} />
            <Toggle on={changes} icon={<Diff size={14} />} label={t`Änderungen`} onClick={() => onChanges(!changes)} />
          </>
        )}
        {onFilm && (
          <Button
            busy={filming}
            icon={<Clapperboard size={14} />}
            onClick={() => {
              setPlaying(false)
              setFilming(true)
              onFilm()
                .catch(complain)
                .finally(() => setFilming(false))
            }}
          >
            {filming ? t`Wird gefilmt` : t`Als Video`}
          </Button>
        )}
      </span>
      {changes && !now && flat && (
        <span className="num basis-full text-xs text-soft">
          {changed === null ? t`Vergleicht die Karten` : t`${count(changed)} Blöcke sehen heute anders aus, im sichtbaren Teil der Karte`}
        </span>
      )}
    </div>
  )
}

const ROUND = 24
const clockText = (hour: number) => {
  const minutes = Math.round((hour % ROUND) * 60)
  return time(new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60).getTime())
}

export function Daylight({ hour, onHour }: { hour: number; onHour: (hour: number) => void }) {
  const [playing, setPlaying] = useState(false)
  const place = useRef(hour)
  place.current = hour
  useEffect(() => {
    if (!playing) return
    let [frame, before] = [0, performance.now()]
    const step = (now: number) => {
      onHour((place.current + (now - before) / 1400) % ROUND)
      before = now
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [playing])
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line py-3 text-sm">
      <Button
        aria-label={playing ? t`Anhalten` : t`Tag und Nacht abspielen`}
        icon={playing ? <Pause size={14} /> : <Play size={14} />}
        onClick={() => setPlaying(!playing)}
      />
      <Slider
        label={t`Tageszeit`}
        value={Math.round(hour * 4) / 4}
        min={0}
        max={ROUND}
        step={0.25}
        leap={3}
        textOf={clockText}
        onChange={(value) => {
          setPlaying(false)
          onHour(value)
        }}
        className="min-w-48 flex-1"
      />
      <span className="num flex w-20 items-center gap-2 font-medium">
        {hour > 6 && hour < 18 ? <Sun size={14} className="text-faint" /> : <Moon size={14} className="text-faint" />}
        {clockText(hour)}
      </span>
    </div>
  )
}
