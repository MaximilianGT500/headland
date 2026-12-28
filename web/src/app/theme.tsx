import { Monitor, Moon, Sun } from 'lucide-react'
import { useState, type CSSProperties } from 'react'
import {
  type Look,
  type Mode,
  type OwnTheme,
  paletteOf,
  type Scene,
  type Shade,
  type Size,
  THEME_IDS,
  type Theme,
  themeOf,
} from '@shared/look.ts'
import { send } from '../lib/api.ts'
import { useBrand } from '../lib/brand.ts'
import { say, t } from '../lib/i18n.ts'
import { chooseLook, paintOf, useLook } from '../lib/theme.ts'
import { Segments, Switch, Tip } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Setting } from '../ui/layout.tsx'
import { complain } from '../ui/overlay.tsx'
import { Scene as Backdrop } from '../ui/scene.tsx'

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

export const paletteIn = (own: OwnTheme[], id: Theme) => {
  const mine = own.find((theme) => theme.id === id)
  return (mine ? paletteOf(mine) : {}) as CSSProperties
}

function Sample({
  paint,
  scene,
  title,
  look,
  mark = '',
}: {
  paint: Record<string, string>
  scene: Scene
  title: string
  look: CSSProperties
  mark?: string
}) {
  const [near, setNear] = useState(false)
  return (
    <span
      aria-hidden="true"
      {...paint}
      style={look}
      onPointerEnter={() => setNear(true)}
      onPointerLeave={() => setNear(false)}
      className="relative isolate block aspect-[16/10.5] overflow-hidden rounded-md border border-edge bg-ground text-ink"
    >
      {scene !== 'none' && <Backdrop scene={scene} block={2} moving={near} mark={mark} className="absolute inset-0 -z-10" />}
      <span className="absolute top-0 left-0 flex h-[200%] w-[200%] origin-top-left scale-50 gap-4 p-4">
        <span data-ui="side" className="block w-24 shrink-0 rounded-lg border border-line bg-(--side) p-3">
          <span className="block h-2.5 w-14 rounded-full bg-ink" />
          <span data-ui="nav" data-on className="mt-4 flex h-7 items-center rounded-md bg-raise px-2">
            <span className="block h-1.5 w-10 rounded-full bg-current" />
          </span>
          <span className="mt-3 block h-1.5 w-12 rounded-full bg-soft" />
          <span className="mt-4 block h-1.5 w-9 rounded-full bg-soft" />
          <span className="mt-4 block h-1.5 w-11 rounded-full bg-soft" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-3">
          <span className="flex min-h-14 items-end">
            <span data-title className="block max-w-full truncate">
              {title}
            </span>
          </span>
          <span data-ui="body" className="block min-h-0 flex-1 rounded-lg border border-line bg-(--panel) p-4">
            <span className="flex items-center gap-3">
              <span className="size-3 rounded-full bg-good" />
              <span className="h-2 w-20 rounded-full bg-soft" />
              <span
                data-ui="button"
                data-look="solid"
                className="ml-auto flex h-8 items-center rounded-md bg-bright px-4 text-sm font-medium text-onbright"
              >
                {t`Starten`}
              </span>
            </span>
            <span className="mt-4 flex items-center gap-3">
              <span className="size-3 rounded-full bg-wait" />
              <span className="h-2 w-14 rounded-full bg-faint" />
              <span
                data-ui="button"
                data-look="line"
                className="ml-auto flex h-8 items-center rounded-md border border-edge px-4 text-sm font-medium"
              >
                {t`Stoppen`}
              </span>
            </span>
            <span data-ui="bar" className="mt-5 block h-1 overflow-hidden rounded-full bg-line">
              <span className="block h-full w-2/3 rounded-full bg-good" />
            </span>
          </span>
        </span>
      </span>
    </span>
  )
}

export function ThemeSample({ theme }: { theme: OwnTheme }) {
  return (
    <Sample
      paint={paintOf(theme.id, [theme])}
      scene={theme.scene}
      title={theme.title || t`Mein Theme`}
      look={paletteOf(theme) as CSSProperties}
      mark={`${theme.ground}${theme.accent}${theme.second}`}
    />
  )
}

export function ThemeCards({
  shade,
  value,
  own,
  onChange,
}: {
  shade: Shade
  value: Theme
  own: OwnTheme[]
  onChange: (theme: Theme) => void
}) {
  const ids: Theme[] = [...THEME_IDS, ...own.map(({ id }) => id)]
  const list = ids.map((id) => ({ id, ...themeOf(id, own) })).filter((theme) => theme.shade === shade)
  const special = list.filter(({ form, scene }) => form !== 'plain' || scene !== 'none')
  const plain = list.filter((theme) => !special.includes(theme))
  return (
    <div className="grid grid-cols-1 gap-7">
      {[special, plain].map((group, index) => (
        <ul key={index} className="grid grid-cols-2 gap-x-4 gap-y-5 @3xl:grid-cols-3 @6xl:grid-cols-4">
          {group.map(({ id, title, hint, scene }) => (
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
                <Sample paint={paintOf(id, own)} scene={scene} title={say(title)} look={paletteIn(own, id)} />
                <span className="mt-2 block px-1 text-sm font-medium">{say(title)}</span>
                <span className="block px-1 pb-1 text-xs text-faint">{say(hint)}</span>
              </button>
            </li>
          ))}
        </ul>
      ))}
    </div>
  )
}

const SIZES: { value: Size; label: string }[] = [
  { value: 'small', label: t`Klein` },
  { value: 'normal', label: t`Normal` },
  { value: 'large', label: t`Groß` },
]

export function LookSettings() {
  const { choice, own } = useBrand()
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
      <Setting
        title={t`Bewegter Hintergrund`}
        hint={t`Manche Themes haben einen. Ausgeschaltet steht er still und braucht keine Leistung.`}
      >
        {(id) => <Switch id={id} label={t`Bewegter Hintergrund`} checked={!look.calm} onChange={(on) => change({ calm: !on })} />}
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
                  <ThemeCards shade={shade} own={own} value={look[shade]} onChange={(theme) => change({ [shade]: theme })} />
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
