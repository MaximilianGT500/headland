import { Slider as BaseSlider } from '@base-ui/react/slider'
import { cx } from './cx.ts'

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  leap = step * 5,
  marks = [],
  textOf,
  onChange,
  className,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  leap?: number
  marks?: number[]
  textOf: (value: number) => string
  onChange: (value: number) => void
  className?: string
}) {
  const shareOf = (at: number) => `${((at - min) / Math.max(step, max - min)) * 100}%`
  return (
    <BaseSlider.Root
      value={value}
      min={min}
      max={max}
      step={step}
      largeStep={leap}
      thumbAlignment="center"
      onValueChange={(next) => onChange(next as number)}
      className={cx('px-2', className)}
    >
      <BaseSlider.Control className="flex h-8 touch-none items-center">
        <BaseSlider.Track className="relative h-1 w-full rounded-full bg-edge">
          <BaseSlider.Indicator className="rounded-full bg-bright" />
          {marks.map((mark) => (
            <span
              key={mark}
              aria-hidden="true"
              style={{ left: shareOf(mark) }}
              className="pointer-events-none absolute top-1/2 h-2.5 w-px -translate-x-1/2 -translate-y-1/2 bg-faint"
            />
          ))}
          <BaseSlider.Thumb
            getAriaLabel={() => label}
            getAriaValueText={(_, at) => textOf(at)}
            className="size-4 rounded-full border-2 border-ground bg-bright outline-1 outline-bright has-focus-visible:outline-3"
          />
        </BaseSlider.Track>
      </BaseSlider.Control>
    </BaseSlider.Root>
  )
}
