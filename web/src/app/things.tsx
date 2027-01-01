import { Tooltip } from '@base-ui/react/tooltip'
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Item } from '@shared/items.ts'
import type { PicturesState } from '@shared/types.ts'
import { pictureOf, useApi } from '../lib/api.ts'
import { count } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import type { Names } from '../lib/names.ts'
import { cx } from '../ui/cx.ts'
import { Face } from '../ui/marks.tsx'

export type Shown = Pick<Item, 'id'> & Partial<Item>

export const usePictures = (on = true) => useApi<PicturesState>('pictures', {}, on).data

const placed = (part: string) => part.split('/').map(encodeURIComponent).join('/')

export function addressOf(server: string, stamp: string, { id, tint }: Pick<Shown, 'id' | 'tint'>): string {
  const [name = '', space = 'minecraft'] = id.split(':').reverse()
  const [file, area] = [placed(name), placed(space)]
  const end = tint === undefined ? '' : `?tint=${tint.toString(16).padStart(6, '0')}`
  return pictureOf(
    space === 'minecraft' ? `pictures/${stamp}/${file}.png${end}` : `servers/${server}/pictures/${stamp}/${area}/${file}.png${end}`,
  )
}

export function Thing({
  server,
  item,
  size = 24,
  className,
  children = null,
}: {
  server: string
  item: Shown
  size?: number
  className?: string
  children?: ReactNode
}) {
  const stamp = usePictures()?.stamp
  const [broken, setBroken] = useState<string | null>(null)
  if (item.skin) return <Face uuid={item.skin} name={item.name ?? ''} size={size} />
  const source = stamp ? addressOf(server, stamp, item) : null
  if (!source || broken === source) return children
  return (
    <span className={cx('relative inline-block shrink-0', className)} style={{ width: size, height: size }} aria-hidden="true">
      <img
        src={source}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setBroken(source)}
      />
      {item.enchanted && <span className="glint" style={{ maskImage: `url("${source}")` }} />}
    </span>
  )
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']
export const levelOf = (level: number) => ROMAN[level - 1] ?? String(level)

const baseOf = ({ nameOf, words }: Names, { id, potion }: Shown) =>
  (potion && words?.brew[`${id}.${potion.replace(/^(?:long|strong)_/, '')}`]) || nameOf('item', id)
export const titleOf = (names: Names, item: Shown) => item.name ?? baseOf(names, item)

const wearOf = ({ words }: Names, { id, damage, most }: Shown): { left: number; most: number } | null => {
  const whole = most ?? words?.wear[id]
  return whole ? { left: Math.max(0, whole - (damage ?? 0)), most: whole } : null
}
const wornTone = (share: number) => (share > 0.5 ? 'bg-good' : share > 0.2 ? 'bg-wait' : 'bg-fail')

export function ItemCard({ server, item, names }: { server: string; item: Item; names: Names }) {
  const wear = wearOf(names, item)
  return (
    <div className="grid max-w-80 gap-1.5 text-xs">
      <div className="flex items-center gap-2.5">
        <Thing server={server} item={item} size={32} />
        <span className="min-w-0">
          <span className={cx('block text-sm font-medium break-words', item.name && 'italic')}>{titleOf(names, item)}</span>
          {item.name && <span className="block text-faint">{baseOf(names, item)}</span>}
        </span>
      </div>
      {item.spells && (
        <ul className="text-soft">
          {item.spells.map(([id, level]) => (
            <li key={id}>
              {names.nameOf('enchantment', id)} {levelOf(level)}
            </li>
          ))}
        </ul>
      )}
      {item.lore && <p className="whitespace-pre-line text-soft italic">{item.lore.join('\n')}</p>}
      {wear && <p className="num text-soft">{t`Haltbarkeit ${count(wear.left)} von ${count(wear.most)}`}</p>}
      {item.inside && (
        <ul className="grid w-fit grid-cols-9 border-t border-l border-line">
          {Array.from({ length: Math.max(9, Math.ceil(((item.inside.at(-1)?.slot ?? 0) + 1) / 9) * 9) }, (_, slot) => {
            const held = item.inside!.find((entry) => entry.slot === slot)
            return (
              <li key={slot} className="relative size-7 border-r border-b border-line p-0.5">
                {held && (
                  <>
                    <Thing server={server} item={held} size={22} />
                    {held.count > 1 && <span className="stacked absolute right-0.5 bottom-0">{held.count}</span>}
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <p className="font-mono text-faint">{item.id.includes(':') ? item.id : `minecraft:${item.id}`}</p>
    </div>
  )
}

const GEAR: Record<number, string> = {
  103: 'M3 12V7.5a5 5 0 0 1 10 0V12h-3V9H6v3z',
  102: 'M5 3 2 5v3.5h2.2V13h7.6V8.5H14V5l-3-2c-.6 1.2-1.7 1.8-3 1.8S5.6 4.2 5 3z',
  101: 'M4 3h8v10.5H9.3v-6H6.7v6H4z',
  100: 'M3 4h3.2v5.5H7V12H2.2V9.5H3zM9.8 4H13v5.5h.8V12H9V9.5h.8z',
  [-106]: 'M3 3h10v4.5c0 3-2 5-5 6.2-3-1.2-5-3.2-5-6.2z',
}

export function Slots({
  server,
  items,
  slots,
  names,
  label,
  onPick,
  className = 'grid-cols-9',
}: {
  server: string
  items: Item[]
  slots: number[]
  names: Names
  label: string
  onPick?: ((item: Item) => void) | undefined
  className?: string
}) {
  const [seen, setSeen] = useState<{ item: Item; place: HTMLElement } | null>(null)
  const shown = seen && items.find(({ id, slot }) => slot === seen.item.slot && id === seen.item.id)
  const list = useRef<HTMLUListElement>(null)
  const filled = slots.filter((slot) => items.some((item) => item.slot === slot))
  const walk = (event: KeyboardEvent<HTMLUListElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 9, ArrowLeft: -1, ArrowUp: -9 }[event.key]
    if (!step) return
    event.preventDefault()
    const buttons = [...list.current!.querySelectorAll('button')]
    const now = Number(buttons.find((button) => button === document.activeElement)?.dataset.index ?? 0)
    const next = buttons
      .map((button) => ({ button, away: (Number(button.dataset.index) - now) / step }))
      .filter(({ away }) => away > 0)
      .sort((a, b) => Math.abs(a.away - 1) - Math.abs(b.away - 1))[0]
    next?.button.focus()
  }
  return (
    <>
      <ul ref={list} aria-label={label} onKeyDown={walk} className={cx('grid border-t border-l border-line', className)}>
        {slots.map((slot, index) => {
          const item = items.find((entry) => entry.slot === slot)
          const wear = item?.damage ? wearOf(names, item) : null
          const share = wear ? wear.left / wear.most : 1
          return (
            <li key={slot} className="relative aspect-square min-w-0 border-r border-b border-line">
              {item ? (
                <button
                  type="button"
                  data-index={index}
                  tabIndex={slot === filled[0] ? 0 : -1}
                  aria-label={item.count > 1 ? t`${titleOf(names, item)}, ${item.count} Stück` : titleOf(names, item)}
                  onPointerEnter={(event) => event.pointerType === 'mouse' && setSeen({ item, place: event.currentTarget })}
                  onPointerLeave={(event) => event.pointerType === 'mouse' && setSeen(null)}
                  onFocus={(event) => setSeen({ item, place: event.currentTarget })}
                  onBlur={() => setSeen(null)}
                  onClick={() => onPick?.(item)}
                  className="flex size-full items-center justify-center overflow-hidden bg-sheet p-[11%] hover:bg-raise focus-visible:z-10"
                >
                  <Thing server={server} item={item} size={32} className="size-full! *:size-full">
                    <span
                      className={cx('line-clamp-3 text-xs leading-3 break-words hyphens-auto', item.enchanted ? 'text-ink' : 'text-soft')}
                    >
                      {titleOf(names, item)}
                    </span>
                  </Thing>
                  {item.count > 1 && <span className="stacked absolute right-1 bottom-0.5 text-xs">{item.count}</span>}
                  {wear && (
                    <span className="absolute inset-x-[14%] bottom-[7%] h-0.5 overflow-hidden rounded-full bg-black" aria-hidden="true">
                      <span className={cx('block h-full', wornTone(share))} style={{ width: `${Math.max(4, share * 100)}%` }} />
                    </span>
                  )}
                </button>
              ) : (
                GEAR[slot] && (
                  <svg viewBox="0 0 16 16" className="absolute inset-0 m-auto size-1/2 fill-current text-line" aria-hidden="true">
                    <path d={GEAR[slot]} />
                  </svg>
                )
              )}
            </li>
          )
        })}
      </ul>
      <Tooltip.Root open={Boolean(shown)} onOpenChange={(open) => !open && setSeen(null)}>
        <Tooltip.Portal>
          <Tooltip.Positioner anchor={seen?.place ?? null} sideOffset={6} collisionPadding={12} className="pointer-events-none z-60">
            <Tooltip.Popup data-ui="sheet" className="rounded-lg border border-edge bg-sheet p-3 shadow-2xl shadow-shade">
              {shown && <ItemCard server={server} item={shown} names={names} />}
            </Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      </Tooltip.Root>
    </>
  )
}

const run = (from: number, size: number) => Array.from({ length: size }, (_, index) => from + index)
const WORN = [103, 102, 101, 100, -106]
export const CHEST = run(0, 27)
const PACK = run(9, 27)
const BELT = run(0, 9)

export function Pack(props: { server: string; items: Item[]; names: Names; onPick?: (item: Item) => void }) {
  return (
    <div className="grid gap-3">
      <Slots {...props} slots={WORN} label={t`Getragen`} className="w-5/9 grid-cols-5" />
      <Slots {...props} slots={PACK} label={t`Inventar`} />
      <Slots {...props} slots={BELT} label={t`Schnellleiste`} />
    </div>
  )
}
