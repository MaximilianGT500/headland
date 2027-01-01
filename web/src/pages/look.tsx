import { Copy, Dices, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  type Back,
  type Brand,
  type BrandFile,
  type Corners,
  cornersOf,
  DOOR_DESIGNS,
  DOOR_IDS,
  FACE_IDS,
  FACES,
  FORM_IDS,
  FORMS,
  accentOn,
  isBuilt,
  type Mode,
  type Own,
  type OwnTheme,
  SCENE_IDS,
  SCENES,
  FIRST_OWN,
  SEEDS,
  type Shade,
  themeOf,
} from '@shared/look.ts'
import type { PublicServer, Session } from '@shared/types.ts'
import { doorText, doorTitle, DoorField, DoorFrame } from '../app/door.tsx'
import { OtherWays } from '../app/entries.tsx'
import { Only } from '../app/session.tsx'
import { paletteIn, ThemeCards, ThemeSample } from '../app/theme.tsx'
import { ACCENTS } from '../charts/tones.ts'
import { fieldsOf, send, upload, useApi, useSend } from '../lib/api.ts'
import { leftOf } from '../lib/drafts.ts'
import { brandFile } from '../lib/brand.ts'
import { percent } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { useFilters } from '../lib/search.ts'
import { paintOf, useLook } from '../lib/theme.ts'
import { Button, Field, Input, Segments, Select, Switch, Textarea } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Loaded, Page, SaveBar, Section, Setting, Tabs } from '../ui/layout.tsx'
import { complain, complainOutsideFields, Dialog, notify } from '../ui/overlay.tsx'

interface Look {
  brand: Brand
  css: string
}
type Change = (patch: Partial<Brand>) => void
interface PartProps {
  brand: Brand
  problems: Record<string, string>
  change: Change
}

const WIDE = 1120
const HIGH = 700

function Scaled({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.5)
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setScale(entry!.contentRect.width / WIDE))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  return (
    <div ref={box} className="relative overflow-hidden rounded-lg border border-edge" style={{ height: HIGH * scale }}>
      <div className="absolute top-0 left-0 origin-top-left" style={{ width: WIDE, height: HIGH, transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  )
}

function DoorPreview({ brand }: { brand: Brand }) {
  const own = useLook()
  const shade = own.mode === 'system' ? (brand.mode === 'light' ? 'light' : 'dark') : brand.mode === 'system' ? own.mode : brand.mode
  const theme = brand[shade]
  const servers = useApi<PublicServer[]>('status', {}, brand.door.design === 'live')
  const facts = themeOf(theme, brand.own, shade)
  const tinted = brand.accent && isBuilt(theme) && !SEEDS[theme] ? accentOn(brand.accent, facts) : null
  const style = {
    ...(facts.form === 'plain' ? cornersOf(brand.corners) : {}),
    ...(tinted ? { '--color-bright': tinted.bright, '--color-onbright': tinted.onbright } : {}),
    ...paletteIn(brand.own, theme),
  } as CSSProperties
  const session = useApi<Session>('session')
  return (
    <figure className="max-w-3xl">
      <Scaled>
        <div inert {...paintOf(theme, brand.own, shade)} className="relative isolate h-full bg-ground text-ink" style={style}>
          <DoorFrame preview scene={facts.scene} brand={brand} title={doorTitle(brand)} text={doorText(brand)} servers={servers.data ?? []}>
            <div className="grid grid-cols-1 gap-5">
              <DoorField label={t`Name`} defaultValue="Emi" />
              <DoorField label={t`Passwort`} type="password" defaultValue="geheim-genug" />
              <Button look="solid" className="h-9">
                {t`Anmelden`}
              </Button>
            </div>
            <OtherWays entries={session.data?.entries ?? []} preview />
          </DoorFrame>
        </div>
      </Scaled>
      <figcaption className="mt-2 text-xs text-faint">{t`Vorschau mit deinen ungespeicherten Änderungen`}</figcaption>
    </figure>
  )
}

function FilePick({ brand, kind, accept, most }: { brand: Brand; kind: BrandFile; accept: string; most: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const src = brandFile(brand, kind)
  const drop = useSend(() => send('DELETE', `brand/${kind}`), ['brand', 'session'])
  const pick = (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    upload('PUT', `brand/${kind}/upload`, file, () => undefined)
      .then(() => notify(t`Bild gespeichert`, file.name), complain)
      .finally(() => {
        setBusy(false)
        if (input.current) input.current.value = ''
      })
  }
  return (
    <div className="flex items-center justify-end gap-3">
      {src && (
        <img
          src={src}
          alt=""
          className={cx('rounded-sm object-contain', kind === 'picture' ? 'h-14 w-24 border border-line object-cover' : 'h-8 max-w-28')}
        />
      )}
      <input ref={input} type="file" accept={accept} hidden onChange={(event) => pick(event.target.files?.[0])} />
      <Button busy={busy} onClick={() => input.current?.click()} title={most}>
        {src ? t`Ersetzen` : t`Hochladen`}
      </Button>
      {src && (
        <Button
          look="quiet"
          aria-label={t`Bild entfernen`}
          icon={<Trash2 size={14} />}
          onClick={() => drop.mutate(undefined, { onError: complain })}
        />
      )}
    </div>
  )
}

const CORNERS: { value: Corners; label: string }[] = [
  { value: 'sharp', label: t`Eckig` },
  { value: 'soft', label: t`Leicht rund` },
  { value: 'round', label: t`Rund` },
]
const MODES: { value: Mode; label: string }[] = [
  { value: 'dark', label: t`Dunkel` },
  { value: 'light', label: t`Hell` },
  { value: 'system', label: t`Wie das Gerät` },
]

function BrandPart({ brand, problems, change }: PartProps) {
  return (
    <>
      <Section title={t`Name und Logo`} first>
        <Setting
          wide
          title={t`Name`}
          hint={t`Steht oben links, im Titel des Browsers und in der App für den zweiten Faktor.`}
          error={problems['brand.name']}
        >
          {(id) => (
            <Input
              id={id}
              value={brand.name}
              aria-invalid={Boolean(problems['brand.name'])}
              onChange={(event) => change({ name: event.target.value })}
            />
          )}
        </Setting>
        <Setting title={t`Logo`} hint={t`SVG, PNG oder WebP bis 512 KB. Nimm eines, das auf hellem und dunklem Grund zu sehen ist.`}>
          {() => <FilePick brand={brand} kind="logo" accept=".svg,.png,.webp,.jpg,.jpeg" most={t`Höchstens 512 KB`} />}
        </Setting>
        <Setting title={t`Oben links steht`}>
          {() => (
            <Segments
              label={t`Oben links steht`}
              value={brand.show}
              options={[
                { value: 'both', label: t`Beides` },
                { value: 'logo', label: t`Nur Logo` },
                { value: 'name', label: t`Nur Name` },
              ]}
              onChange={(show) => change({ show })}
            />
          )}
        </Setting>
        <Setting title={t`Symbol im Browser`} hint={t`Quadratisch, SVG oder PNG. Ohne eigenes nimmt Headland dein Logo.`}>
          {() => <FilePick brand={brand} kind="icon" accept=".svg,.png,.webp" most={t`Höchstens 256 KB`} />}
        </Setting>
      </Section>
      <Section title={t`Farbe und Form`}>
        <Setting
          title={t`Akzentfarbe`}
          hint={t`Für den wichtigsten Knopf, Schalter und Reiter. Ist sie in einem Theme zu schwach zu sehen, passt Headland die Helligkeit an.`}
          error={problems['brand.accent']}
        >
          {() => (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {ACCENTS.map((accent) => (
                <button
                  key={accent ?? 'ohne'}
                  type="button"
                  aria-label={accent ?? t`Ohne Farbe`}
                  aria-pressed={brand.accent === accent}
                  onClick={() => change({ accent })}
                  className={cx(
                    'size-6 rounded-full border border-edge outline-offset-2',
                    brand.accent === accent && 'outline-2 outline-ink',
                  )}
                  style={{ background: accent ?? 'linear-gradient(135deg, var(--color-ink) 50%, var(--color-ground) 50%)' }}
                />
              ))}
              <input
                type="color"
                aria-label={t`Eigene Farbe`}
                value={brand.accent ?? ACCENTS[1]}
                onChange={(event) => change({ accent: event.target.value })}
                className="ml-2 h-8 w-12 cursor-pointer rounded-md border border-edge bg-transparent p-0.5"
              />
            </div>
          )}
        </Setting>
        <Setting title={t`Ecken`}>
          {() => <Segments label={t`Ecken`} value={brand.corners} options={CORNERS} onChange={(corners) => change({ corners })} />}
        </Setting>
      </Section>
      <Section
        title={t`Links`}
        note={t`Unter der Anmeldung und auf der Statusseite`}
        actions={
          brand.links.length < 8 && (
            <Button icon={<Plus size={14} />} onClick={() => change({ links: [...brand.links, { label: '', url: '' }] })}>
              {t`Link hinzufügen`}
            </Button>
          )
        }
      >
        {brand.links.length > 0 ? (
          <ul className="grid gap-3">
            {brand.links.map((link, index) => {
              const set = (patch: Partial<typeof link>) =>
                change({ links: brand.links.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)) })
              const problem = problems[`brand.links.${index}.label`] ?? problems[`brand.links.${index}.url`]
              return (
                <li key={index} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] gap-2">
                  <Input
                    aria-label={t`Beschriftung`}
                    value={link.label}
                    placeholder={t`Impressum`}
                    onChange={(event) => set({ label: event.target.value })}
                  />
                  <Input
                    aria-label={t`Adresse`}
                    value={link.url}
                    placeholder="https://example.com/impressum"
                    onChange={(event) => set({ url: event.target.value })}
                    className="font-mono text-xs"
                  />
                  <Button
                    look="quiet"
                    aria-label={t`Link entfernen`}
                    icon={<Trash2 size={14} />}
                    onClick={() => change({ links: brand.links.filter((_, at) => at !== index) })}
                    className="h-9"
                  />
                  {problem && <p className="col-span-full text-xs text-fail">{problem}</p>}
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="text-sm text-soft">{t`Zum Beispiel Impressum, Datenschutz oder euer Discord.`}</p>
        )}
        <div className="mt-4 border-t border-line">
          <Setting title={t`„Läuft mit Headland“ zeigen`}>
            {(id) => (
              <Switch id={id} label={t`„Läuft mit Headland“ zeigen`} checked={brand.credit} onChange={(credit) => change({ credit })} />
            )}
          </Setting>
        </div>
      </Section>
    </>
  )
}

const SHADES: { value: Shade; label: string }[] = [
  { value: 'dark', label: t`Dunkel` },
  { value: 'light', label: t`Hell` },
]
const MOST_OWN = 24
const freshId = (): Own => `own-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (value) => (value % 36).toString(36)).join('')}`
const freshTheme = (shade: Shade): OwnTheme => ({
  id: freshId(),
  title: '',
  shade,
  ...FIRST_OWN[shade],
  form: 'glass',
  face: 'round',
})

function ThemeDialog({ theme, onClose, onKeep }: { theme: OwnTheme; onClose: () => void; onKeep: (theme: OwnTheme) => void }) {
  const [draft, setDraft] = useState(theme)
  const [tried, setTried] = useState(false)
  const set = (patch: Partial<OwnTheme>) => setDraft((before) => ({ ...before, ...patch }))
  const color = (key: 'ground' | 'accent' | 'second', label: string) => (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      <input
        type="color"
        value={draft[key]}
        onChange={(event) => set({ [key]: event.target.value })}
        className="h-9 w-full cursor-pointer rounded-md border border-edge bg-transparent p-1"
      />
    </label>
  )
  const missing = tried && !draft.title.trim()
  return (
    <Dialog open onClose={onClose} title={t`Eigenes Theme`} width="max-w-4xl">
      <form
        noValidate
        className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]"
        onSubmit={(event) => {
          event.preventDefault()
          setTried(true)
          if (draft.title.trim()) onKeep({ ...draft, title: draft.title.trim() })
        }}
      >
        <div className="grid content-start gap-4">
          <Field label={t`Name`} error={missing ? t`Trag einen Namen ein` : null}>
            {(id) => (
              <Input
                id={id}
                maxLength={40}
                value={draft.title}
                aria-invalid={missing}
                onChange={(event) => set({ title: event.target.value })}
              />
            )}
          </Field>
          <div>
            <Segments
              label={t`Hell oder dunkel`}
              value={draft.shade}
              options={SHADES}
              onChange={(shade) => set({ shade, ground: freshTheme(shade).ground })}
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            {color('ground', t`Grund¦Farbe`)}
            {color('accent', t`Akzent`)}
            {color('second', t`Zweite Farbe`)}
          </div>
          <Field label={t`Form`} hint={say(FORMS[draft.form].hint)}>
            {(id) => (
              <Select
                id={id}
                label={t`Form`}
                value={draft.form}
                options={FORM_IDS.map((value) => ({ value, label: say(FORMS[value].title) }))}
                onChange={(form) => set({ form })}
                className="h-9 w-full"
              />
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t`Schrift`}>
              {(id) => (
                <Select
                  id={id}
                  label={t`Schrift`}
                  value={draft.face}
                  options={FACE_IDS.map((value) => ({ value, label: FACES[value] }))}
                  onChange={(face) => set({ face })}
                  className="h-9 w-full"
                />
              )}
            </Field>
            <Field label={t`Hintergrund`}>
              {(id) => (
                <Select
                  id={id}
                  label={t`Hintergrund`}
                  value={draft.scene}
                  options={SCENE_IDS.map((value) => ({ value, label: say(SCENES[value]) }))}
                  onChange={(scene) => set({ scene })}
                  className="h-9 w-full"
                />
              )}
            </Field>
          </div>
        </div>
        <div className="grid content-start gap-4">
          <ThemeSample theme={draft} />
          <p className="text-xs text-faint">{t`Text und Linien mischt Headland aus Grund und Akzent, so dass alles lesbar bleibt.`}</p>
          <div className="flex justify-end">
            <Button type="submit" look="solid">
              {t`Übernehmen`}
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  )
}

function OwnThemes({ brand, change }: Pick<PartProps, 'brand' | 'change'>) {
  const [open, setOpen] = useState<OwnTheme | null>(null)
  const { own } = brand
  const keep = (theme: OwnTheme) => {
    change({ own: own.some(({ id }) => id === theme.id) ? own.map((entry) => (entry.id === theme.id ? theme : entry)) : [...own, theme] })
    setOpen(null)
  }
  const drop = ({ id }: OwnTheme) =>
    change({
      own: own.filter((entry) => entry.id !== id),
      ...(brand.dark === id ? { dark: 'dark' } : {}),
      ...(brand.light === id ? { light: 'light' } : {}),
    })
  return (
    <Section
      title={t`Eigene Themes`}
      className="@container"
      actions={
        own.length < MOST_OWN && (
          <Button icon={<Plus size={14} />} onClick={() => setOpen(freshTheme('dark'))}>
            {t`Theme bauen`}
          </Button>
        )
      }
    >
      {own.length === 0 ? (
        <p className="max-w-prose text-sm text-soft">
          {t`Farben, Form, Schrift und Hintergrund frei mischen. Danach stehen sie bei allen zur Wahl.`}
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-5 @3xl:grid-cols-3 @6xl:grid-cols-4">
          {own.map((theme) => (
            <li key={theme.id}>
              <ThemeSample theme={theme} />
              <div className="mt-2 flex items-center gap-1">
                <span className="mr-auto min-w-0 truncate text-sm font-medium">{theme.title}</span>
                <Button look="quiet" aria-label={t`„${theme.title}“ ändern`} icon={<Pencil size={14} />} onClick={() => setOpen(theme)} />
                <Button
                  look="quiet"
                  aria-label={t`„${theme.title}“ kopieren`}
                  icon={<Copy size={14} />}
                  disabled={own.length >= MOST_OWN}
                  onClick={() => setOpen({ ...theme, id: freshId() })}
                />
                <Button look="quiet" aria-label={t`„${theme.title}“ entfernen`} icon={<Trash2 size={14} />} onClick={() => drop(theme)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {open && <ThemeDialog key={open.id} theme={open} onClose={() => setOpen(null)} onKeep={keep} />}
    </Section>
  )
}

function ThemePart({ brand, change }: PartProps) {
  return (
    <>
      <Section title={t`Für alle`} first>
        <Setting title={t`Hell oder dunkel`} hint={t`Gilt für alle, die selbst noch nichts gewählt haben, und für die Anmeldung.`}>
          {() => <Segments label={t`Hell oder dunkel`} value={brand.mode} options={MODES} onChange={(mode) => change({ mode })} />}
        </Setting>
        <Setting title={t`Eigene Wahl erlauben`} hint={t`Sonst sehen alle dieselben Themes. Die Schriftgröße bleibt frei.`}>
          {(id) => <Switch id={id} label={t`Eigene Wahl erlauben`} checked={brand.choice} onChange={(choice) => change({ choice })} />}
        </Setting>
      </Section>
      <Section title={t`Dunkles Theme`} className="@container">
        <ThemeCards shade="dark" own={brand.own} value={brand.dark} onChange={(dark) => change({ dark })} />
      </Section>
      <Section title={t`Helles Theme`} className="@container">
        <ThemeCards shade="light" own={brand.own} value={brand.light} onChange={(light) => change({ light })} />
      </Section>
      <OwnThemes brand={brand} change={change} />
    </>
  )
}

const BACKS: { value: Back; label: string }[] = [
  { value: 'world', label: t`Welt` },
  { value: 'picture', label: t`Bild` },
  { value: 'scene', label: t`Wie das Theme` },
  { value: 'none', label: t`Keiner` },
]
const DIMS = [0, 20, 40, 60, 80]
const WORDS = [t`Mühle`, t`Hafen`, t`Kupfer`, t`Laterne`, t`Gletscher`, t`Bernstein`, t`Moor`, t`Leuchtturm`]
const newSeed = () => `${WORDS[Math.floor(Math.random() * WORDS.length)]} ${Math.floor(Math.random() * 900) + 100}`

function DoorPart({ brand, problems, change }: PartProps) {
  const { door } = brand
  const set = (patch: Partial<Brand['door']>) => change({ door: { ...door, ...patch } })
  const backdrop = door.design === 'split' || door.design === 'card'
  return (
    <>
      <div className="pb-8">
        <DoorPreview brand={brand} />
      </div>
      <Section title={t`Design`}>
        <ul className="grid gap-x-6 sm:grid-cols-2">
          {DOOR_IDS.map((id) => (
            <li key={id} className="border-b border-line">
              <label className="flex cursor-pointer items-start gap-3 py-3 text-sm has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ink">
                <input
                  type="radio"
                  name="design"
                  checked={door.design === id}
                  onChange={() => set({ design: id })}
                  className="mt-1 size-3 shrink-0 appearance-none rounded-full border border-edge outline-hidden checked:border-4 checked:border-ink"
                />
                <span>
                  <span className="font-medium">{say(DOOR_DESIGNS[id].title)}</span>
                  <span className="block text-xs text-faint">{say(DOOR_DESIGNS[id].hint)}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        {door.design === 'live' && (
          <p className="mt-4 max-w-prose text-sm text-soft">
            {t`Zu sehen sind nur Server, die in ihren Einstellungen für die Statusseite freigegeben sind.`}
          </p>
        )}
      </Section>
      {backdrop && (
        <Section title={t`Hintergrund`}>
          <Setting title={t`Hintergrund`} hint={t`Die Welt zeichnet dein Browser aus dem Seed, wie eine Karte in Minecraft.`}>
            {() => (
              <Select
                label={t`Hintergrund`}
                value={door.back}
                options={BACKS}
                onChange={(back) => set({ back })}
                className="h-9 min-w-36"
              />
            )}
          </Setting>
          {door.back === 'world' && (
            <Setting wide title="Seed" error={problems['brand.door.seed']}>
              {(id) => (
                <span className="flex gap-2">
                  <Input id={id} value={door.seed} onChange={(event) => set({ seed: event.target.value })} className="font-mono text-xs" />
                  <Button icon={<Dices size={14} />} onClick={() => set({ seed: newSeed() })} className="h-9">
                    {t`Würfeln`}
                  </Button>
                </span>
              )}
            </Setting>
          )}
          {door.back === 'picture' && (
            <Setting title={t`Bild`} hint={t`JPEG, WebP oder PNG bis 4 MB, am besten im Querformat.`}>
              {() => <FilePick brand={brand} kind="picture" accept=".jpg,.jpeg,.webp,.png" most={t`Höchstens 4 MB`} />}
            </Setting>
          )}
          {door.back !== 'none' && (
            <Setting title={t`Abdunkeln`}>
              {() => (
                <Select
                  label={t`Abdunkeln`}
                  value={String(door.dim)}
                  options={DIMS.map((dim) => ({ value: String(dim), label: dim === 0 ? t`Gar nicht` : percent(dim / 100) }))}
                  onChange={(dim) => set({ dim: Number(dim) })}
                  className="h-9 min-w-28"
                />
              )}
            </Setting>
          )}
        </Section>
      )}
      <Section title={t`Texte`}>
        <Setting wide title={t`Überschrift`} error={problems['brand.door.title']}>
          {(id) => <Input id={id} value={door.title} placeholder={t`Anmelden`} onChange={(event) => set({ title: event.target.value })} />}
        </Setting>
        <Setting wide title={t`Text darunter`} error={problems['brand.door.text']}>
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              value={door.text}
              placeholder={t`Mit deinem Konto auf diesem Server.`}
              onChange={(event) => set({ text: event.target.value })}
            />
          )}
        </Setting>
      </Section>
    </>
  )
}

function StatusPart({ brand, problems, change }: PartProps) {
  const { status } = brand
  const set = (patch: Partial<Brand['status']>) => change({ status: { ...status, ...patch } })
  return (
    <Section
      title={t`Statusseite`}
      first
      actions={
        <a href="/status" target="_blank" rel="noreferrer" className="text-sm text-soft underline underline-offset-4 hover:text-ink">
          {t`Seite öffnen`}
        </a>
      }
    >
      <p className="max-w-prose pb-3 text-sm text-soft">
        {t`Unter /status steht ohne Anmeldung, welche Server laufen. Welche das sind, entscheidest du bei jedem Server unter Einstellungen.`}
      </p>
      <Setting
        wide
        title={t`Überschrift`}
        hint={t`Leer steht dort, wie viele Server laufen und wer spielt.`}
        error={problems['brand.status.title']}
      >
        {(id) => <Input id={id} value={status.title} onChange={(event) => set({ title: event.target.value })} />}
      </Setting>
      <Setting wide title={t`Text`} error={problems['brand.status.text']}>
        {(id) => <Textarea id={id} rows={3} value={status.text} onChange={(event) => set({ text: event.target.value })} />}
      </Setting>
    </Section>
  )
}

function CssPart({ css, onChange, problem }: { css: string; onChange: (css: string) => void; problem: string | undefined }) {
  return (
    <Section title={t`Eigenes CSS`} first>
      <p className="max-w-prose pb-4 text-sm text-soft">
        {t`Gilt für alle Seiten. Die Farben sind Variablen wie --color-ground und --color-bright. Geht etwas schief, öffne Headland mit ?schlicht am Ende der Adresse, dann bleibt dein CSS weg.`}
      </p>
      <Textarea
        aria-label={t`Eigenes CSS`}
        rows={18}
        value={css}
        placeholder={"[data-theme='dark'] {\n  --color-ground: …;\n}"}
        onChange={(event) => onChange(event.target.value)}
        className="font-mono text-xs"
      />
      {problem && <p className="mt-2 text-xs text-fail">{problem}</p>}
    </Section>
  )
}

const VIEWS = [
  { value: 'marke', label: t`Marke` },
  { value: 'themes', label: t`Themes` },
  { value: 'anmeldung', label: t`Anmeldung` },
  { value: 'status', label: t`Statusseite` },
  { value: 'css', label: t`Eigenes CSS` },
]

function LookForm({ look }: { look: Look }) {
  const [search, setFilters] = useFilters()
  const view = search.view ?? 'marke'
  const [draft, setDraft] = useState<Partial<Brand>>({})
  const [css, setCss] = useState<string | null>(null)
  const brand = { ...look.brand, ...draft }
  const change: Change = (patch) => setDraft((before) => ({ ...before, ...patch }))
  const save = useSend(() => send('PUT', 'brand', { brand, css: css ?? look.css }), ['brand', 'session'])
  const problems = fieldsOf(save.error)
  const reset = () => {
    setDraft({})
    setCss(null)
    save.reset()
  }
  const styled = css !== null && css !== look.css
  const props = { brand, problems, change }
  return (
    <>
      <Tabs value={view} onChange={(next) => setFilters({ view: next === 'marke' ? '' : next })} tabs={VIEWS} />
      <div className="pt-6">
        {view === 'themes' ? (
          <ThemePart {...props} />
        ) : view === 'anmeldung' ? (
          <DoorPart {...props} />
        ) : view === 'status' ? (
          <StatusPart {...props} />
        ) : view === 'css' ? (
          <CssPart css={css ?? look.css} onChange={setCss} problem={problems.css} />
        ) : (
          <BrandPart {...props} />
        )}
      </div>
      <SaveBar
        open={
          styled ||
          Object.keys(draft).some((key) => JSON.stringify(draft[key as keyof Brand]) !== JSON.stringify(look.brand[key as keyof Brand]))
        }
        busy={save.isPending}
        onReset={reset}
        onSave={() =>
          save.mutate(undefined, {
            onSuccess: () => {
              setDraft((now) => leftOf(now, draft))
              setCss((now) => (now === css ? null : now))
              notify(t`Aussehen gespeichert`, t`Wer angemeldet ist, sieht es sofort.`)
              if (styled) setTimeout(() => location.reload(), 600)
            },
            onError: complainOutsideFields,
          })
        }
      />
    </>
  )
}

function LookView() {
  const look = useApi<Look>('brand')
  return (
    <Page title={t`Aussehen`}>
      <Loaded query={look}>{(data) => <LookForm look={data} />}</Loaded>
    </Page>
  )
}

export const LookPage = () => (
  <Only right="look" title={t`Aussehen`}>
    <LookView />
  </Only>
)
