import { useState, type ReactNode } from 'react'
import { pictureOf } from '../lib/api.ts'
import { cx } from './cx.ts'

export type Tone = 'ok' | 'wait' | 'fail' | 'off'

export const TONE_TEXT: Record<Tone, string> = { ok: 'text-good', wait: 'text-wait', fail: 'text-fail', off: 'text-faint' }

const SHAPES: Record<Tone, ReactNode> = {
  ok: <circle cx="6" cy="6" r="4" fill="currentColor" stroke="none" />,
  wait: (
    <>
      <circle cx="6" cy="6" r="4.75" />
      <path d="M6 3.6V6l1.7 1.3" />
    </>
  ),
  fail: <path d="m2.75 2.75 6.5 6.5M9.25 2.75l-6.5 6.5" strokeWidth="1.9" />,
  off: <circle cx="6" cy="6" r="4.25" strokeDasharray="1.4 2.4" />,
}

export function StatusMark({ tone, title, label = true, className }: { tone: Tone; title: string; label?: boolean; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-2', !className?.includes('whitespace-') && 'whitespace-nowrap', className)}>
      <svg
        viewBox="0 0 12 12"
        width="12"
        height="12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        aria-hidden="true"
        className={cx('shrink-0', TONE_TEXT[tone])}
      >
        {SHAPES[tone]}
      </svg>
      <span className={label ? (tone === 'off' ? 'text-soft' : undefined) : 'sr-only'}>{title}</span>
    </span>
  )
}

const BAR: Record<Tone, string> = { ok: 'bg-ink', wait: 'bg-wait', fail: 'bg-fail', off: 'bg-faint' }

export function Meter({ share, tone = 'ok', label, className }: { share: number | null; tone?: Tone; label: string; className?: string }) {
  const width = Math.max(0, Math.min(1, share ?? 0))
  return (
    <span
      role="meter"
      data-ui="bar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(width * 100)}
      className={cx('block h-1 overflow-hidden rounded-full bg-line', className)}
    >
      <span
        className={cx('block h-full rounded-full transition-[width] duration-250 ease-out', BAR[tone])}
        style={{ width: `${width * 100}%` }}
      />
    </span>
  )
}

export function Progress({ share, label, className }: { share: number | null; label: string; className?: string }) {
  return (
    <span
      role="progressbar"
      data-ui="bar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={share === null ? undefined : Math.round(share * 100)}
      className={cx('block h-1 overflow-hidden rounded-full bg-line', className)}
    >
      <span
        className={cx('block h-full rounded-full bg-ink', share === null ? 'w-1/3 animate-pulse' : 'transition-[width] duration-150')}
        style={share === null ? undefined : { width: `${Math.max(0, Math.min(1, share)) * 100}%` }}
      />
    </span>
  )
}

export function Picture({ src, name, size = 24, className }: { src: string | null; name: string; size?: number; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null)
  const box = cx(
    'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-sm border border-line bg-sheet text-xs text-soft',
    className,
  )
  return (
    <span className={box} style={{ width: size, height: size }} aria-hidden="true">
      {src && broken !== src ? (
        <img
          src={src}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          onError={() => setBroken(src)}
          className="size-full object-cover"
        />
      ) : (
        name
          .replace(/[^\p{L}\p{N}]/gu, '')
          .slice(0, 1)
          .toUpperCase() || '?'
      )}
    </span>
  )
}

export function Face({ uuid, name, size = 24 }: { uuid: string; name: string; size?: number }) {
  const [state, setState] = useState<'wait' | 'good' | 'none'>('wait')
  const known = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[\da-f]{4}-[\da-f]{12}$/i.test(uuid)
  const src = pictureOf(`skins/${uuid}`)
  if (!known || state === 'none') return <Picture src={null} name={name} size={size} />
  const layer = (offset: number) => ({
    backgroundImage: `url(${src})`,
    backgroundSize: `${size * 8}px ${size * 8}px`,
    backgroundPosition: `-${size * offset}px -${size}px`,
    imageRendering: 'pixelated' as const,
  })
  return (
    <span
      className="relative inline-block shrink-0 overflow-hidden rounded-sm bg-raise"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {state === 'wait' && <img src={src} alt="" className="hidden" onLoad={() => setState('good')} onError={() => setState('none')} />}
      {state === 'good' && (
        <>
          <span className="absolute inset-0" style={layer(1)} />
          <span className="absolute inset-0" style={layer(5)} />
        </>
      )}
    </span>
  )
}

export function Logo({ size = 20 }: { size?: number }) {
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} aria-hidden="true" fill="currentColor">
      <path d="M2 2h4.6v16H2zM13.4 2H18v16h-4.6zM7.7 7.7h4.6v4.6H7.7z" />
      <path d="M7.7 2h4.6v4.6H7.7zM7.7 13.4h4.6V18H7.7z" fillOpacity=".3" />
    </svg>
  )
}
