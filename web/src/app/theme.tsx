import { Monitor, Moon, Sun } from 'lucide-react'
import { type Look, type Mode, type Shade, type Size, THEME_IDS, THEMES, type Theme } from '@shared/look.ts'
import { send } from '../lib/api.ts'
import { useBrand } from '../lib/brand.ts'
import { say, t } from '../lib/i18n.ts'
import { chooseLook, useLook } from '../lib/theme.ts'
import { Segments, Tip } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Setting } from '../ui/layout.tsx'
import { complain } from '../ui/overlay.tsx'

const MODES: { value: Mode; label: string; Icon: typeof Sun }[] = [
  { value: 'dark', label: t`Dunkel`, Icon: Moon },
  { value: 'light', label: t`Hell`, Icon: Sun },
  { value: 'system', label: t`Wie das Gerät`, Icon: Monitor },
]

export function ModeSelect() {
  const { mode } = useLook()
  return (
    <div role="group" aria-label={t`Darstellung`} className="inline-flex w-fit rounded-md border border-edge p-0.5">
      {MODES.map(({ value, label, Icon }) => (
        <Tip key={value} text={label}>
          <button
            type="button"
            aria-pressed={mode === value}
            aria-label={label}
            onClick={() => chooseLook({ mode: value })}
            className={cx(
              'flex size-7 items-center justify-center rounded-sm',
              mode === value ? 'bg-raise text-ink' : 'text-soft hover:text-ink',
            )}
          >
            <Icon size={14} />
          </button>
        </Tip>
      ))}
    </div>
  )
}

function Swatch({ theme }: { theme: Theme }) {
  return (
    <span
      aria-hidden="true"
      data-theme={theme}
      data-shade={THEMES[theme].shade}
      className="block overflow-hidden rounded-md border border-line bg-ground p-3"
    >
      <span className="flex items-center gap-2">
        <span className="h-1.5 w-10 rounded-full bg-ink" />
        <span className="ml-auto h-3 w-7 rounded-sm bg-bright" />
      </span>
      <span className="mt-3 block border-t border-line pt-2.5">
        <span className="flex items-center gap-2">
          <span className="size-1.5 rounded-full bg-good" />
          <span className="h-1 w-14 rounded-full bg-soft" />
        </span>
        <span className="mt-2 flex items-center gap-2">
          <span className="size-1.5 rounded-full bg-wait" />
          <span className="h-1 w-9 rounded-full bg-faint" />
          <span className="ml-auto h-2.5 w-8 rounded-sm bg-raise" />
        </span>
      </span>
    </span>
  )
}

export function ThemeCards({ shade, value, onChange }: { shade: Shade; value: Theme; onChange: (theme: Theme) => void }) {
  return (
    <ul className="grid grid-cols-2 gap-x-4 gap-y-5 @lg:grid-cols-3 @3xl:grid-cols-4 @5xl:grid-cols-5">
      {THEME_IDS.filter((id) => THEMES[id].shade === shade).map((id) => (
        <li key={id}>
          <button
            type="button"
            aria-pressed={value === id}
            onClick={() => onChange(id)}
            className={cx(
              'block w-full rounded-lg p-1 text-left outline outline-offset-0',
              value === id ? 'outline-2 outline-ink' : 'outline-transparent hover:outline-edge',
            )}
          >
            <Swatch theme={id} />
            <span className="mt-2 block px-1 text-sm font-medium">{say(THEMES[id].title)}</span>
            <span className="block px-1 pb-1 text-xs text-faint">{say(THEMES[id].hint)}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

const SIZES: { value: Size; label: string }[] = [
  { value: 'small', label: t`Klein` },
  { value: 'normal', label: t`Normal` },
  { value: 'large', label: t`Groß` },
]

export function LookSettings() {
  const { choice } = useBrand()
  const look = useLook()
  const change = (patch: Partial<Look>) => {
    chooseLook(patch)
    send('PUT', 'account/look', { ...look, ...patch }).catch(complain)
  }
  return (
    <>
      <Setting title={t`Schriftgröße`} hint={t`Gilt für die ganze Oberfläche.`}>
        {() => <Segments label={t`Schriftgröße`} value={look.size} options={SIZES} onChange={(size) => change({ size })} />}
      </Setting>
      {choice ? (
        <>
          <Setting title={t`Hell oder dunkel`} hint={t`Mit „Wie das Gerät“ wechselt Headland zwischen deinen beiden Themes.`}>
            {() => (
              <Segments
                label={t`Hell oder dunkel`}
                value={look.mode}
                options={MODES.map(({ value, label }) => ({ value, label }))}
                onChange={(mode) => change({ mode })}
              />
            )}
          </Setting>
          {(['dark', 'light'] as const).map(
            (shade) =>
              (look.mode === shade || look.mode === 'system') && (
                <div key={shade} className="@container pt-5 pb-3">
                  <h3 className="mb-3 text-sm font-medium">{shade === 'dark' ? t`Dunkles Theme` : t`Helles Theme`}</h3>
                  <ThemeCards shade={shade} value={look[shade]} onChange={(theme) => change({ [shade]: theme })} />
                </div>
              ),
          )}
        </>
      ) : (
        <p className="pt-4 text-sm text-soft">{t`Das Theme gibt die Verwaltung vor.`}</p>
      )}
    </>
  )
}
