import { Combobox } from '@base-ui/react/combobox'
import { Check, ChevronDown } from 'lucide-react'
import type { ReactNode } from 'react'
import { t } from '../lib/i18n.ts'
import type { Option } from './controls.tsx'
import { cx } from './cx.ts'

const SHOWN = 80

export function Combo({
  id,
  value,
  options,
  onChange,
  placeholder,
  picture,
  invalid = false,
  className,
}: {
  id?: string
  value: string
  options: Option<string>[]
  onChange: (value: string) => void
  placeholder?: string
  picture?: ((value: string) => ReactNode) | undefined
  invalid?: boolean
  className?: string
}) {
  return (
    <Combobox.Root
      items={options}
      limit={SHOWN}
      value={options.find((option) => option.value === value) ?? null}
      onValueChange={(next) => next && onChange(next.value)}
      isItemEqualToValue={(one, other) => one.value === other.value}
      autoHighlight
    >
      <Combobox.InputGroup
        className={cx(
          'relative flex h-9 items-center rounded-md border border-edge hover:border-faint focus-within:outline-2 focus-within:outline-ink',
          className,
        )}
      >
        {picture && value && <span className="ml-2.5 flex size-5 shrink-0 items-center justify-center empty:hidden">{picture(value)}</span>}
        <Combobox.Input
          id={id}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          spellCheck={false}
          className={cx('h-full min-w-0 flex-1 bg-transparent text-sm outline-hidden placeholder:text-faint', picture ? 'pl-2.5' : 'pl-3')}
        />
        <Combobox.Trigger aria-label={t`Auswahl öffnen`} className="flex h-full w-9 items-center justify-center text-faint hover:text-ink">
          <ChevronDown size={14} />
        </Combobox.Trigger>
      </Combobox.InputGroup>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={6} className="z-60 outline-hidden">
          <Combobox.Popup
            data-ui="sheet"
            className="w-(--anchor-width) rounded-lg border border-edge bg-sheet p-1 text-sm shadow-2xl shadow-shade transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0"
          >
            <Combobox.Empty className="px-3 py-2 text-soft empty:hidden">{t`Dazu gibt es nichts.`}</Combobox.Empty>
            <Combobox.List className="max-h-[min(18rem,var(--available-height))] overflow-y-auto overscroll-contain">
              {(option: Option<string>) => (
                <Combobox.Item
                  key={option.value}
                  value={option}
                  className={cx(
                    'grid cursor-default items-center rounded-md py-1.5 pr-2 pl-3 outline-hidden select-none data-highlighted:bg-raise',
                    picture ? 'grid-cols-[20px_1fr_16px] gap-3' : 'grid-cols-[1fr_16px] gap-4',
                  )}
                >
                  {picture && <span className="flex size-5 items-center justify-center">{picture(option.value)}</span>}
                  <span className="min-w-0">
                    <span className="block truncate">{option.label}</span>
                    {option.hint && <span className="block truncate text-xs text-faint">{option.hint}</span>}
                  </span>
                  <Combobox.ItemIndicator>
                    <Check size={14} strokeWidth={2.5} />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}
