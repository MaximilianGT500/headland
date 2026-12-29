import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import { Select as BaseSelect } from '@base-ui/react/select'
import { Switch as BaseSwitch } from '@base-ui/react/switch'
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip'
import { Check, ChevronDown, Copy, Eye, EyeOff, Search as SearchIcon, Upload, X } from 'lucide-react'
import {
  useEffect,
  useId,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type ComponentProps,
} from 'react'
import { cx } from './cx.ts'
import { t } from '../lib/i18n.ts'

type Look = 'solid' | 'line' | 'quiet' | 'danger'

const LOOKS: Record<Look, string> = {
  solid: 'bg-bright text-onbright hover:bg-bright/85 disabled:bg-raise disabled:text-faint',
  line: 'border border-edge text-ink hover:border-faint hover:bg-raise disabled:border-line disabled:text-faint disabled:hover:bg-transparent',
  quiet: 'text-soft hover:bg-raise hover:text-ink disabled:text-faint disabled:hover:bg-transparent',
  danger: 'border border-edge text-fail hover:border-fail disabled:border-line disabled:text-faint',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  look?: Look
  busy?: boolean
  icon?: ReactNode
}

const lacks = (className: string | undefined, prefix: string) => !className?.split(/\s+/).some((name) => name.startsWith(prefix))

const shaped = (look: Look, filled: boolean, className: string | undefined) =>
  cx(
    'inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-colors duration-100 select-none',
    LOOKS[look],
    lacks(className, 'h-') && lacks(className, 'size-') && 'h-8',
    filled ? lacks(className, 'px-') && 'px-3' : lacks(className, 'size-') && 'w-8',
    className,
  )

export function Button({ look = 'line', busy = false, icon, children, className, disabled, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      data-ui="button"
      data-look={look}
      className={shaped(look, Boolean(children), className)}
      {...props}
    >
      {busy ? <Spinner /> : icon}
      {children}
    </button>
  )
}

type OutsideButtonProps = AnchorHTMLAttributes<HTMLAnchorElement> & Pick<ButtonProps, 'look' | 'icon'>

export function OutsideButton({ look = 'line', icon, children, className, ...props }: OutsideButtonProps) {
  return (
    <a target="_blank" rel="noreferrer" data-ui="button" data-look={look} className={shaped(look, Boolean(children), className)} {...props}>
      {icon}
      {children}
    </a>
  )
}

export function Spinner() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      className="animate-spin"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M8 1.75A6.25 6.25 0 1 1 1.75 8" />
    </svg>
  )
}

export interface Option<T extends string> {
  value: T
  label: string
  hint?: string
}

export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  id,
  className,
  quiet = false,
}: {
  value: T
  options: Option<T>[]
  onChange: (value: T) => void
  label: string
  id?: string
  className?: string
  quiet?: boolean
}) {
  return (
    <BaseSelect.Root items={options} value={value} onValueChange={(next) => next !== null && onChange(next as T)}>
      <BaseSelect.Trigger
        id={id}
        data-ui={quiet ? undefined : 'button'}
        data-look="line"
        aria-label={label}
        className={cx(
          'inline-flex h-8 items-center justify-between gap-2 rounded-md px-3 text-sm whitespace-nowrap select-none data-popup-open:bg-raise',
          quiet ? 'text-soft hover:text-ink' : 'border border-edge hover:border-faint hover:bg-raise',
          className,
        )}
      >
        <BaseSelect.Value className="truncate" />
        <BaseSelect.Icon className="text-faint">
          <ChevronDown size={14} />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner align="start" sideOffset={6} alignItemWithTrigger={false} className="z-50 outline-hidden">
          <BaseSelect.Popup
            data-ui="sheet"
            className="max-h-(--available-height) min-w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-lg border border-edge bg-sheet p-1 text-sm shadow-2xl shadow-shade transition-[opacity,scale] duration-100 data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0"
          >
            <BaseSelect.List>
              {options.map((option) => (
                <BaseSelect.Item
                  key={option.value}
                  value={option.value}
                  className="grid cursor-default grid-cols-[1fr_16px] items-center gap-4 rounded-md py-1.5 pr-2 pl-3 outline-hidden select-none data-highlighted:bg-raise"
                >
                  <span className="min-w-0">
                    <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
                    {option.hint && <span className="block text-xs text-faint">{option.hint}</span>}
                  </span>
                  <BaseSelect.ItemIndicator>
                    <Check size={14} strokeWidth={2.5} />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  )
}

export function Segments<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: Option<T>[]
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div role="group" aria-label={label} data-ui="segments" className="inline-flex h-8 items-center rounded-md border border-edge p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cx(
            'h-full rounded-sm px-2.5 text-sm whitespace-nowrap',
            option.value === value ? 'bg-raise text-ink' : 'text-soft hover:text-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

const MOST_SEGMENTS = 3

export function Choice<T extends string>(props: { value: T; options: Option<T>[]; onChange: (value: T) => void; label: string }) {
  return props.options.length > MOST_SEGMENTS ? <Select {...props} /> : <Segments {...props} />
}

export function Options<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: (Option<T> & { disabled?: boolean })[]
  onChange: (value: T) => void
}) {
  const name = useId()
  return (
    <div role="radiogroup" aria-label={label} className="border-t border-line">
      {options.map((option) => {
        const active = option.value === value
        return (
          <label
            key={option.value}
            className={cx(
              'flex items-start gap-3 border-b border-line py-3 text-sm has-focus-visible:outline-2 has-focus-visible:outline-ink',
              option.disabled ? 'opacity-50' : 'cursor-pointer',
            )}
          >
            <input
              type="radio"
              name={name}
              checked={active}
              disabled={option.disabled}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            <span
              className={cx(
                'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
                active ? 'border-bright' : 'border-edge',
              )}
            >
              {active && <span className="size-2 rounded-full bg-bright" />}
            </span>
            <span className="min-w-0">
              <span className={cx('block font-medium', !active && 'text-soft')}>{option.label}</span>
              {option.hint && <span className="block text-xs text-faint">{option.hint}</span>}
            </span>
          </label>
        )
      })}
    </div>
  )
}

export function SearchField({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  className?: string
}) {
  const [draft, setDraft] = useState(value)
  const last = useRef(value)
  useEffect(() => {
    if (value !== last.current) {
      last.current = value
      setDraft(value)
    }
  }, [value])
  useEffect(() => {
    if (draft === last.current) return
    const timer = setTimeout(() => {
      last.current = draft
      onChange(draft)
    }, 250)
    return () => clearTimeout(timer)
  }, [draft, onChange])
  return (
    <div className={cx('relative flex h-8 items-center', className)}>
      <SearchIcon size={14} className="pointer-events-none absolute left-2.5 text-faint" />
      <input
        type="search"
        data-ui="field"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        spellCheck={false}
        className="h-full w-full rounded-md border border-edge bg-transparent pr-8 pl-8 text-sm placeholder:text-faint hover:border-faint focus-visible:outline-offset-0 [&::-webkit-search-cancel-button]:hidden"
      />
      {draft && (
        <button
          type="button"
          aria-label={t`Suche leeren`}
          onClick={() => setDraft('')}
          className="absolute right-1.5 rounded-sm p-1 text-faint hover:text-ink"
        >
          <X size={14} />
        </button>
      )}
    </div>
  )
}

export function Switch({
  checked,
  onChange,
  label,
  id,
  disabled,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  id?: string
  disabled?: boolean
}) {
  return (
    <BaseSwitch.Root
      data-ui="switch"
      id={id}
      checked={checked}
      onCheckedChange={onChange}
      disabled={disabled}
      aria-label={label}
      onClick={(event) => event.stopPropagation()}
      className="inline-flex h-5 w-9 shrink-0 cursor-pointer align-middle items-center rounded-full border border-edge p-0.5 transition-colors duration-150 data-checked:border-bright data-checked:bg-bright data-disabled:opacity-40"
    >
      <BaseSwitch.Thumb className="size-3.5 rounded-full bg-faint transition-[translate,background-color] duration-150 data-checked:translate-x-4 data-checked:bg-onbright" />
    </BaseSwitch.Root>
  )
}

export function Checkbox({
  checked,
  partial = false,
  onChange,
  label,
}: {
  checked: boolean
  partial?: boolean
  onChange: (checked: boolean) => void
  label: string
}) {
  return (
    <BaseCheckbox.Root
      checked={checked}
      indeterminate={partial}
      onCheckedChange={onChange}
      aria-label={label}
      onClick={(event) => event.stopPropagation()}
      className="relative flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm border border-edge text-onbright before:absolute before:-inset-2 hover:border-faint data-checked:border-bright data-checked:bg-bright data-indeterminate:border-bright data-indeterminate:bg-bright"
    >
      <BaseCheckbox.Indicator className="flex data-unchecked:hidden">
        {partial ? <span className="h-0.5 w-2 bg-onbright" /> : <Check size={12} strokeWidth={3} />}
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  )
}

export function Tip({ text, children }: { text: ReactNode; children: ReactElement }) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner sideOffset={6} className="z-60">
          <BaseTooltip.Popup className="max-w-72 rounded-md border border-edge bg-sheet px-2.5 py-1.5 text-xs text-ink shadow-xl shadow-shade transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0">
            {text}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  )
}

export const TipProvider = BaseTooltip.Provider

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: string
  hint?: ReactNode
  error?: string | null
  children: (id: string) => ReactNode
  className?: string
}) {
  const id = useId()
  return (
    <div className={cx('grid content-start gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(id)}
      {error ? <p className="text-xs text-fail">{error}</p> : hint ? <div className="max-w-prose text-xs text-faint">{hint}</div> : null}
    </div>
  )
}

const INPUT =
  'rounded-md border border-edge bg-transparent pl-3 text-sm text-ink placeholder:text-faint hover:border-faint focus-visible:outline-offset-0 disabled:text-faint'

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      spellCheck={false}
      autoComplete="off"
      data-ui="field"
      className={cx(INPUT, 'pr-3', lacks(className, 'h-') && 'h-9', lacks(className, 'w-') && 'w-full', className)}
      {...props}
    />
  )
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      spellCheck={false}
      data-ui="field"
      className={cx(INPUT, 'block w-full resize-y py-2 pr-3 leading-5', lacks(className, 'min-h-') && 'min-h-20', className)}
      {...props}
    />
  )
}

export function SecretInput({ stored, className, ...props }: InputHTMLAttributes<HTMLInputElement> & { stored?: boolean }) {
  const [shown, setShown] = useState(false)
  return (
    <div className="relative">
      <input
        spellCheck={false}
        autoComplete="new-password"
        type={shown ? 'text' : 'password'}
        placeholder={stored ? t`Gespeichert, zum Ändern neu eingeben` : undefined}
        data-ui="field"
        className={cx(INPUT, 'h-9 w-full pr-10', className)}
        {...props}
      />
      <button
        type="button"
        aria-label={shown ? t`Verbergen` : t`Anzeigen`}
        onClick={() => setShown(!shown)}
        className="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-1 text-faint hover:text-ink"
      >
        {shown ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </div>
  )
}

export function CopyButton({ text, label = t`Kopieren`, className }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!done) return
    const timer = setTimeout(() => setDone(false), 1600)
    return () => clearTimeout(timer)
  }, [done])
  return (
    <button
      type="button"
      aria-label={done ? t`Kopiert` : label}
      onClick={(event) => {
        event.stopPropagation()
        navigator.clipboard.writeText(text).then(
          () => setDone(true),
          () => setDone(false),
        )
      }}
      className={cx(
        'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-faint hover:bg-raise hover:text-ink',
        className,
      )}
    >
      {done ? <Check size={14} className="text-ink" /> : <Copy size={14} />}
    </button>
  )
}

export function DropZone({
  onFiles,
  accept,
  multiple = false,
  title,
  hint,
}: {
  onFiles: (files: File[]) => void
  accept?: string
  multiple?: boolean
  title: string
  hint?: string
}) {
  const [over, setOver] = useState(false)
  const id = useId()
  return (
    <label
      htmlFor={id}
      onDragOver={(event) => {
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        const files = [...event.dataTransfer.files]
        if (files.length > 0) onFiles(multiple ? files : files.slice(0, 1))
      }}
      className={cx(
        'flex cursor-pointer items-center gap-3 rounded-md border border-dashed px-4 py-4 text-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink',
        over ? 'border-ink bg-raise' : 'border-edge hover:border-faint',
      )}
    >
      <Upload size={16} className="shrink-0 text-faint" />
      <span className="min-w-0">
        <span className="font-medium">{title}</span>
        {hint && <span className="block text-xs text-faint">{hint}</span>}
      </span>
      <input
        id={id}
        type="file"
        accept={accept}
        multiple={multiple}
        className="sr-only"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])]
          event.target.value = ''
          if (files.length > 0) onFiles(files)
        }}
      />
    </label>
  )
}
