import { Tabs as BaseTabs } from '@base-ui/react/tabs'
import { Link } from '@tanstack/react-router'
import { ChevronLeft } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { count } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { Button, Spinner } from './controls.tsx'
import { cx } from './cx.ts'
import { StatusMark, type Tone } from './marks.tsx'

export function Page({
  title,
  actions,
  children,
  intro,
  back,
  mark,
}: {
  title: string
  actions?: ReactNode
  children: ReactNode
  intro?: ReactNode
  back?: { to: string; label: string }
  mark?: ReactNode
}) {
  return (
    <>
      <header data-ui="head" className="flex flex-wrap items-center gap-x-4 gap-y-3 pt-6 pb-6 lg:pt-9">
        <div className="mr-auto min-w-0">
          {back && (
            <Link to={back.to} data-ui="plate" className="mb-1.5 flex w-fit items-center gap-1 rounded-sm text-sm text-soft hover:text-ink">
              <ChevronLeft size={14} className="-ml-1" />
              {back.label}
            </Link>
          )}
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="min-w-0 text-xl font-medium tracking-[-0.015em] break-words">{title}</h1>
            {mark && (
              <div data-ui="plate" className="text-sm">
                {mark}
              </div>
            )}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        {intro && (
          <div className="basis-full">
            <p data-ui="plate" className="max-w-prose text-soft">
              {intro}
            </p>
          </div>
        )}
      </header>
      <div data-ui="body">{children}</div>
    </>
  )
}

export function Section({
  title,
  note,
  actions,
  children,
  className,
  first = false,
}: {
  title?: string
  note?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  first?: boolean
}) {
  const id = useId()
  return (
    <section
      data-ui="section"
      aria-labelledby={title ? id : undefined}
      className={cx('min-w-0 pb-10', !first && 'border-t border-line pt-5', className)}
    >
      {(title || actions) && (
        <div className="mb-4 flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2">
          {title && (
            <h2 id={id} className="min-w-0 text-base font-medium">
              {title}
            </h2>
          )}
          {note && <div className="min-w-0 text-sm text-faint">{note}</div>}
          {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

export function Columns({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('grid grid-cols-1 gap-x-12 xl:grid-cols-2', className)}>{children}</div>
}

export function Tabs({
  value,
  onChange,
  tabs,
}: {
  value: string
  onChange: (value: string) => void
  tabs: { value: string; label: string; count?: number | null }[]
}) {
  return (
    <BaseTabs.Root value={value} onValueChange={(next) => onChange(String(next))}>
      <BaseTabs.List data-ui="tabs" className="no-bar relative flex gap-6 overflow-x-auto border-b border-line">
        {tabs.map((tab) => (
          <BaseTabs.Tab
            key={tab.value}
            value={tab.value}
            className="flex h-10 items-center gap-2 text-sm whitespace-nowrap text-soft hover:text-ink focus-visible:-outline-offset-2 data-active:text-ink"
          >
            {tab.label}
            {tab.count ? <span className="num text-faint">{count(tab.count)}</span> : null}
          </BaseTabs.Tab>
        ))}
        <BaseTabs.Indicator className="absolute bottom-0 left-0 h-px w-(--active-tab-width) translate-x-(--active-tab-left) bg-bright transition-[translate,width] duration-200 ease-out" />
      </BaseTabs.List>
    </BaseTabs.Root>
  )
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="max-w-prose py-8">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-soft">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function Loading() {
  return (
    <div className="flex items-center gap-3 py-16 text-sm text-faint" role="status">
      <Spinner />
      {t`Wird geladen`}
    </div>
  )
}

export function Problem({ error, retry }: { error: Error; retry?: () => void }) {
  return (
    <div role="alert" className="max-w-prose py-10">
      <p className="font-medium text-fail">{t`Die Daten konnten nicht geladen werden.`}</p>
      <p className="mt-1 text-soft">{error.message}</p>
      {retry && (
        <Button className="mt-4" onClick={retry}>
          {t`Erneut laden`}
        </Button>
      )}
    </div>
  )
}

interface Loadable<T> {
  data: T | undefined
  error: Error | null
  isPending: boolean
  isPlaceholderData?: boolean
  refetch: () => unknown
}

export function Loaded<T>({ query, children }: { query: Loadable<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined)
    return <div className={cx('transition-opacity duration-150', query.isPlaceholderData && 'opacity-50')}>{children(query.data)}</div>
  if (query.error) return <Problem error={query.error} retry={() => void query.refetch()} />
  return <Loading />
}

export function Notice({ tone, title, children, action }: { tone: Tone; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div role={tone === 'fail' ? 'alert' : 'status'} className="flex flex-wrap items-start gap-x-6 gap-y-3 border-t border-line py-4">
      <div className="min-w-0 flex-1 basis-72">
        <StatusMark tone={tone} title={title} className="font-medium whitespace-normal" />
        {children && <div className="mt-1 max-w-prose pl-5 text-sm break-words text-soft">{children}</div>}
      </div>
      {action && <div className="flex flex-wrap gap-2 max-sm:pl-5">{action}</div>}
    </div>
  )
}

export function Notices({ children }: { children: ReactNode }) {
  return <div className="mb-5 border-b border-line empty:hidden [&>:first-child]:border-t-0 [&>:first-child]:pt-0">{children}</div>
}

export function Setting({
  title,
  hint,
  error,
  children,
  wide = false,
}: {
  title: ReactNode
  hint?: ReactNode
  error?: string | undefined
  children: (id: string) => ReactNode
  wide?: boolean
}) {
  const id = useId()
  return (
    <div
      className={cx(
        'grid items-center gap-x-8 gap-y-2.5 border-b border-line py-3.5 last:border-b-0',
        wide ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]' : 'grid-cols-[minmax(0,1fr)_auto]',
      )}
    >
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium">
          {title}
        </label>
        {hint && <div className="max-w-prose text-xs text-faint">{hint}</div>}
        {error && <p className="text-xs text-fail">{error}</p>}
      </div>
      <div className="min-w-0">{children(id)}</div>
    </div>
  )
}

export function SaveBar({
  open,
  busy,
  onSave,
  onReset,
  children,
}: {
  open: boolean
  busy: boolean
  onSave: () => void
  onReset: () => void
  children?: ReactNode
}) {
  if (!open) return null
  return (
    <div
      role="region"
      data-ui="save"
      aria-label={t`Ungespeicherte Änderungen`}
      className="sticky bottom-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-edge bg-ground py-3"
    >
      <StatusMark tone="wait" title={t`Noch nicht gespeichert`} className="mr-auto text-sm" />
      {children}
      <Button look="quiet" onClick={onReset} disabled={busy}>
        {t`Verwerfen`}
      </Button>
      <Button look="solid" onClick={onSave} busy={busy}>
        {t`Speichern`}
      </Button>
    </div>
  )
}

export function Facts({ items, className }: { items: [label: string, value: ReactNode][]; className?: string }) {
  return (
    <dl className={cx('grid grid-cols-[minmax(110px,auto)_1fr] gap-x-6 gap-y-2 text-sm', className)}>
      {items.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-faint">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Figure({
  label,
  value,
  note,
  tone,
}: {
  label: string
  value: ReactNode
  note?: ReactNode
  tone?: 'wait' | 'fail' | undefined
}) {
  return (
    <div data-ui="figure" className="min-w-0">
      <div className="text-sm text-soft">{label}</div>
      <div
        className={cx(
          'mt-1 text-[26px] leading-8 font-medium tracking-[-0.02em]',
          tone === 'fail' && 'text-fail',
          tone === 'wait' && 'text-wait',
        )}
      >
        {value}
      </div>
      {note && <div className="mt-0.5 text-xs text-faint">{note}</div>}
    </div>
  )
}

export function Figures({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]', className)}>
      {children}
    </div>
  )
}

export function Raw({ children, className }: { children: ReactNode; className?: string }) {
  return <pre className={cx('font-mono text-xs leading-5 break-words whitespace-pre-wrap text-soft', className)}>{children}</pre>
}
