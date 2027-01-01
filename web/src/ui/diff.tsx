import { useMemo } from 'react'
import { diffOf, type DiffLine } from '../lib/diff.ts'
import { plural } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { visible } from '../lib/visible.ts'
import { cx } from './cx.ts'

const AROUND = 3
const LOOK: Record<DiffLine['kind'], string> = { same: 'text-faint', less: 'text-fail', more: 'text-good' }
const SIGN: Record<DiffLine['kind'], string> = { same: ' ', less: '−', more: '+' }

function shorten(lines: DiffLine[]): (DiffLine | number)[] {
  const near = lines.map((_, index) => lines.slice(Math.max(0, index - AROUND), index + AROUND + 1).some(({ kind }) => kind !== 'same'))
  const parts: (DiffLine | number)[] = []
  lines.forEach((line, index) => {
    const last = parts.at(-1)
    if (near[index]) parts.push(line)
    else if (typeof last === 'number') parts[parts.length - 1] = last + 1
    else parts.push(1)
  })
  return parts
}

export function Diff({ before, after, className }: { before: string; after: string; className?: string }) {
  const parts = useMemo(() => shorten(diffOf(before, after)), [before, after])
  if (before === after) return <p className="text-sm text-soft">{t`Beide Fassungen sind gleich.`}</p>
  return (
    <div className={cx('overflow-auto border-y border-line py-2 font-mono text-xs leading-5', className)}>
      {parts.map((part, index) =>
        typeof part === 'number' ? (
          <div key={index} className="py-1 font-sans text-faint">
            {plural(part, t`Zeile unverändert`, t`Zeilen unverändert`)}
          </div>
        ) : (
          <div key={index} className={cx('grid grid-cols-[2.5rem_1rem_1fr] whitespace-pre-wrap', LOOK[part.kind])}>
            <span className="num pr-2 text-right text-faint select-none">{part.after ?? part.before}</span>
            <span className="select-none">{SIGN[part.kind]}</span>
            <span className="wrap-anywhere">{visible(part.text)}</span>
          </div>
        ),
      )}
    </div>
  )
}
