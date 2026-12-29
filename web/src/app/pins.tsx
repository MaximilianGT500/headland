import { BedDouble, MapPin, Search, Skull } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from '../ui/cx.ts'
import { Face } from '../ui/marks.tsx'

export interface Pin {
  id: string
  kind: 'player' | 'place' | 'death' | 'home' | 'found'
  title: string
  uuid?: string
  color?: string
  x: number
  y: number | null
  z: number
}

const Badge = ({ children }: { children: ReactNode }) => (
  <span className="flex size-6 items-center justify-center rounded-full border border-black bg-ground text-ink outline-1 outline-white">
    {children}
  </span>
)

export function PinMark({ pin, active, label = true }: { pin: Pin; active: boolean; label?: boolean }) {
  return (
    <span className="flex flex-col items-center gap-1">
      {pin.kind === 'player' ? (
        <span className="rounded-sm border border-black outline-1 outline-white">
          <Face uuid={pin.uuid ?? ''} name={pin.title} size={22} />
        </span>
      ) : pin.kind === 'place' ? (
        <span
          className="flex size-6 items-center justify-center rounded-full border border-black text-white outline-1 outline-white"
          style={{ background: pin.color }}
        >
          <MapPin size={13} strokeWidth={2.5} className="drop-shadow-[0_1px_1px_rgb(0_0_0/0.7)]" />
        </span>
      ) : (
        <Badge>{pin.kind === 'death' ? <Skull size={13} /> : pin.kind === 'home' ? <BedDouble size={13} /> : <Search size={13} />}</Badge>
      )}
      {(label || active) && (
        <span
          className={cx('max-w-40 truncate rounded-sm px-1.5 text-xs font-medium', active ? 'bg-ink text-ground' : 'bg-ground text-ink')}
        >
          {pin.title}
        </span>
      )}
    </span>
  )
}
