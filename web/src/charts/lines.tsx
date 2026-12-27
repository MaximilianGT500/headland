import { ChartLine, Table2 } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { dateTime, time } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { Button } from '../ui/controls.tsx'
import { Table } from '../ui/table.tsx'
import { TONES } from './tones.ts'

export interface Line<K extends string> {
  key: K
  label: string
  color: string
  format: (value: number) => string
}

const LEFT = 52
const TOP = 8
const BOTTOM = 24
const LABEL_ROOM = 90

function niceTop(top: number, ticks: number): number {
  const rough = top / ticks
  const power = 10 ** Math.floor(Math.log10(rough))
  return [1, 2, 2.5, 5, 10].find((unit) => unit * power >= rough)! * power * ticks
}

export function LineChart<K extends string, T extends Record<K, number | null> & { at: number }>({
  label,
  rows,
  lines,
  height = 180,
  top: fixedTop,
  limit,
  limitLabel,
  actions,
  from,
  until,
}: {
  label: string
  rows: T[]
  lines: Line<K>[]
  height?: number
  top?: number
  limit?: number
  limitLabel?: string
  actions?: ReactNode
  from?: number
  until?: number
}) {
  const box = useRef<HTMLDivElement>(null)
  const clip = useId()
  const [width, setWidth] = useState(0)
  const [active, setActive] = useState<number | null>(null)
  const [asTable, setAsTable] = useState(false)

  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [asTable])

  const highest = Math.max(limit ?? 0, ...rows.flatMap((row) => lines.map(({ key }) => row[key] ?? 0)))
  const top = fixedTop ?? niceTop(Math.max(1, highest * 1.05), 3)
  const start = from ?? rows[0]?.at ?? 0
  const end = Math.max(start + 1, until ?? rows.at(-1)?.at ?? 1)
  const plot = height - TOP - BOTTOM
  const room = Math.max(0, width - LEFT)
  const xOf = (at: number) => LEFT + ((at - start) / (end - start)) * room
  const yOf = (value: number) => TOP + plot - (Math.min(value, top) / top) * plot
  const gaps = rows.slice(1).map((row, index) => row.at - rows[index]!.at)
  const usual = gaps.toSorted((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 1
  const long = end - start > 26 * 60 * 60 * 1000
  const labels = Math.max(1, Math.floor(room / LABEL_ROOM))
  const hovered = active === null ? undefined : rows[active]

  const pathOf = (key: K) => {
    let path = ''
    let before: number | null = null
    for (const row of rows) {
      const value = row[key]
      if (value === null) {
        before = null
        continue
      }
      path += `${before === null || row.at - before > usual * 3.5 ? 'M' : 'L'}${xOf(row.at).toFixed(1)} ${yOf(value).toFixed(1)}`
      before = row.at
    }
    return path
  }

  const nearest = (at: number) =>
    rows.reduce((best, row, index) => (Math.abs(row.at - at) < Math.abs(rows[best]!.at - at) ? index : best), 0)
  const onMove = (event: PointerEvent<SVGRectElement>) => {
    if (rows.length === 0) return
    const area = event.currentTarget.getBoundingClientRect()
    setActive(nearest(start + ((event.clientX - area.left) / area.width) * (end - start)))
  }
  const onKey = (event: KeyboardEvent) => {
    if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || rows.length === 0) return
    event.preventDefault()
    setActive((before) => Math.min(rows.length - 1, Math.max(0, (before ?? rows.length) + (event.key === 'ArrowLeft' ? -1 : 1))))
  }
  const show = (line: Line<K>, row: T) => {
    const value = row[line.key]
    return value === null ? t`keine Angabe` : line.format(value)
  }

  return (
    <figure className="min-w-0">
      <div className="mb-3 flex min-h-8 items-center justify-between gap-4">
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {lines.map((line) => {
            const last = rows.findLast((row) => row[line.key] !== null)
            return (
              <li key={line.key} className="flex items-center gap-2 text-soft">
                <span className="h-0.5 w-3 rounded-full" style={{ background: line.color }} />
                {line.label}
                {last && <span className="num font-medium text-ink">{show(line, last)}</span>}
              </li>
            )
          })}
        </ul>
        <div className="flex items-center gap-1">
          {actions}
          <Button
            look="quiet"
            aria-label={asTable ? t`Als Diagramm zeigen` : t`Als Tabelle zeigen`}
            onClick={() => setAsTable(!asTable)}
            icon={asTable ? <ChartLine size={15} /> : <Table2 size={15} />}
          />
        </div>
      </div>
      {asTable ? (
        <div className="max-h-80 overflow-y-auto">
          <Table
            label={label}
            rows={rows.toReversed()}
            id={(row) => String(row.at)}
            dense
            columns={[
              { key: 'at', title: t`Zeit`, render: (row) => dateTime(row.at) },
              ...lines.map((line) => ({ key: line.key, title: line.label, align: 'right' as const, render: (row: T) => show(line, row) })),
            ]}
          />
        </div>
      ) : (
        <div ref={box} className="relative" style={{ height }}>
          {width > 0 && (
            <svg
              width={width}
              height={height}
              role="img"
              aria-label={`${label}. ${lines.map((line) => `${line.label}: ${rows.length > 0 ? show(line, rows.at(-1)!) : t`keine Angabe`}`).join(', ')}`}
              tabIndex={0}
              onKeyDown={onKey}
              onBlur={() => setActive(null)}
              className="block overflow-visible rounded-sm focus-visible:outline-offset-4"
            >
              <clipPath id={clip}>
                <rect x={LEFT} y={0} width={room} height={height} />
              </clipPath>
              {[0, 1, 2, 3].map((tick) => {
                const y = TOP + plot - (tick / 3) * plot
                return (
                  <g key={tick}>
                    <line x1={LEFT} x2={width} y1={y} y2={y} stroke={tick === 0 ? TONES.base : TONES.grid} shapeRendering="crispEdges" />
                    <text x={LEFT - 10} y={y + 4} textAnchor="end" fontSize="12" fill={TONES.axis} className="num">
                      {lines[0]!.format((tick / 3) * top)}
                    </text>
                  </g>
                )
              })}
              {Array.from({ length: labels }, (_, index) => start + ((index + 0.5) / labels) * (end - start)).map((at) => (
                <text key={at} x={xOf(at)} y={height - 6} textAnchor="middle" fontSize="12" fill={TONES.axis} className="num">
                  {long ? dateTime(at) : time(at)}
                </text>
              ))}
              {limit !== undefined && limit <= top && (
                <g>
                  <line
                    x1={LEFT}
                    x2={width}
                    y1={yOf(limit)}
                    y2={yOf(limit)}
                    stroke={TONES.wait}
                    strokeDasharray="3 4"
                    strokeOpacity="0.7"
                  />
                  {limitLabel && (
                    <text x={width} y={yOf(limit) - 5} textAnchor="end" fontSize="12" fill={TONES.wait}>
                      {limitLabel}
                    </text>
                  )}
                </g>
              )}
              <g clipPath={`url(#${clip})`}>
                {lines.map((line) => (
                  <path
                    key={line.key}
                    d={pathOf(line.key)}
                    fill="none"
                    stroke={line.color}
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                ))}
              </g>
              {hovered && (
                <g>
                  <line x1={xOf(hovered.at)} x2={xOf(hovered.at)} y1={TOP} y2={TOP + plot} stroke={TONES.base} />
                  {lines.map((line) => {
                    const value = hovered[line.key]
                    return value === null ? null : <circle key={line.key} cx={xOf(hovered.at)} cy={yOf(value)} r="3" fill={line.color} />
                  })}
                </g>
              )}
              <rect
                x={LEFT}
                width={room}
                height={height}
                fill="transparent"
                onPointerMove={onMove}
                onPointerLeave={() => setActive(null)}
              />
            </svg>
          )}
          {hovered && (
            <div
              className="pointer-events-none absolute top-0 z-10 min-w-36 rounded-md border border-edge bg-sheet px-3 py-2 text-xs shadow-xl shadow-shade"
              style={xOf(hovered.at) < width / 2 ? { left: xOf(hovered.at) + 12 } : { right: width - xOf(hovered.at) + 12 }}
            >
              <div className="mb-1 font-medium">{dateTime(hovered.at)}</div>
              {lines.map((line) => (
                <div key={line.key} className="flex items-center gap-2 text-soft">
                  <span className="h-0.5 w-2.5 rounded-full" style={{ background: line.color }} />
                  {line.label}
                  <span className="num ml-auto pl-4 text-ink">{show(line, hovered)}</span>
                </div>
              ))}
            </div>
          )}
          <span className="sr-only" aria-live="polite">
            {hovered && `${dateTime(hovered.at)}: ${lines.map((line) => `${line.label} ${show(line, hovered)}`).join(', ')}`}
          </span>
        </div>
      )}
    </figure>
  )
}
