import type { Brand } from '@shared/look.ts'
import { brandFile } from '../lib/brand.ts'
import { cx } from '../ui/cx.ts'
import { Logo } from '../ui/marks.tsx'

export function BrandMark({ brand, className }: { brand: Brand; className?: string }) {
  const logo = brandFile(brand, 'logo')
  const named = brand.show !== 'logo'
  return (
    <span className={cx('flex min-w-0 items-center gap-2.5 text-lg font-medium tracking-[-0.02em]', className)}>
      {brand.show !== 'name' &&
        (logo ? (
          <img src={logo} alt={named ? '' : brand.name} className={cx('w-auto max-w-40 shrink-0 object-contain', named ? 'h-5' : 'h-7')} />
        ) : (
          <Logo />
        ))}
      {named || !logo ? <span className="truncate">{brand.name}</span> : null}
    </span>
  )
}
