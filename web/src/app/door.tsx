import { createContext, use, useEffect, useId, useState, type SubmitEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import type { Brand, Scene as SceneName } from '@shared/look.ts'
import type { PublicNotice, PublicServer, Session } from '@shared/types.ts'
import { fieldsOf, queries, send, useApi, useSend } from '../lib/api.ts'
import { brandFile, useBrand } from '../lib/brand.ts'
import { few } from '../lib/format.ts'
import { say, speech, t } from '../lib/i18n.ts'
import { STATE } from '../lib/words.ts'
import { Button, Field, Input } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { StatusMark } from '../ui/marks.tsx'
import { complainOutsideFields } from '../ui/overlay.tsx'
import { usePainted } from '../lib/theme.ts'
import { Scene } from '../ui/scene.tsx'
import { World } from '../ui/world.tsx'
import { BrandMark } from './brand.tsx'
import { OtherWays } from './entries.tsx'
import { LanguageSelect } from './language.tsx'
import { ModeSelect } from './theme.tsx'

const ConsoleContext = createContext(false)

function Backdrop({ brand, scene, className }: { brand: Brand; scene: SceneName; className?: string }) {
  const { back, seed, dim } = brand.door
  const picture = brandFile(brand, 'picture')
  if (back === 'scene' && scene !== 'none')
    return (
      <div aria-hidden="true" className={cx('overflow-hidden', className)}>
        <Scene scene={scene} className="size-full" />
        {dim > 0 && <div className="absolute inset-0 bg-black" style={{ opacity: dim / 100 }} />}
      </div>
    )
  if (back === 'none' || back === 'scene' || (back === 'picture' && !picture))
    return <div aria-hidden="true" className={cx('bg-sheet', className)} />
  return (
    <div aria-hidden="true" className={cx('overflow-hidden bg-raise', className)}>
      {back === 'picture' ? <img src={picture!} alt="" className="size-full object-cover" /> : <World seed={seed} />}
      {dim > 0 && <div className="absolute inset-0 bg-black" style={{ opacity: dim / 100 }} />}
    </div>
  )
}

export function BrandLinks({ brand, className }: { brand: Brand; className?: string }) {
  const credit = brand.credit && brand.name !== 'Headland'
  if (brand.links.length === 0 && !credit) return null
  return (
    <ul className={cx('flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-faint', className)}>
      {brand.links.map(({ label, url }) => (
        <li key={`${label} ${url}`}>
          <a href={url} target={url.startsWith('/') ? undefined : '_blank'} rel="noreferrer" className="hover:text-ink">
            {label}
          </a>
        </li>
      ))}
      {credit && <li>{t`Läuft mit Headland`}</li>}
    </ul>
  )
}

export function NoticeList({ notices }: { notices: PublicNotice[] }) {
  if (notices.length === 0) return null
  return (
    <ul className="grid gap-3 text-sm">
      {notices.map(({ id, tone, title, text }) => (
        <li key={id}>
          <StatusMark tone={tone} title={title} className="font-medium whitespace-normal" />
          {text && <p className="mt-0.5 pl-5 whitespace-pre-line text-soft">{text}</p>}
        </li>
      ))}
    </ul>
  )
}

function LiveList({ servers }: { servers: PublicServer[] }) {
  const running = servers.filter(({ state }) => state === 'running')
  const players = running.reduce((sum, { online }) => sum + online, 0)
  return (
    <>
      <p className="text-lead font-medium tracking-[-0.03em] text-balance">
        {running.length === 0
          ? t`Gerade ist kein Server an.`
          : players === 0
            ? t`Gerade ist niemand online.`
            : speech.plural(players, t`Spieler ist online.`, t`Spieler sind online.`)}
      </p>
      <ul className="mt-8 border-t border-line">
        {servers.slice(0, 6).map((server) => (
          <li key={server.id} className="border-b border-line py-3.5 text-sm">
            <span className="flex items-baseline justify-between gap-4">
              <span className="min-w-0 truncate font-medium">{server.name}</span>
              <StatusMark {...STATE[server.state]} />
            </span>
            <span className="mt-0.5 block text-soft">
              {server.players && server.players.length > 0
                ? few(server.players, 5)
                : server.state === 'running'
                  ? t`${server.online} von ${server.slots}`
                  : server.software}
            </span>
          </li>
        ))}
      </ul>
    </>
  )
}

export function DoorFrame({
  brand,
  title,
  text,
  notices = [],
  servers = [],
  preview = false,
  scene: given,
  children,
}: {
  brand: Brand
  title: string
  text: string
  notices?: PublicNotice[]
  servers?: PublicServer[]
  preview?: boolean
  scene?: SceneName
  children: ReactNode
}) {
  const { design } = brand.door
  const painted = usePainted()
  const scene = given ?? painted.scene
  const ambient = scene !== 'none' && design !== 'card'
  const console = design === 'console'
  const wide = design === 'split' || (design === 'live' && servers.length > 0)
  const inner = (
    <div className={cx('w-full', console ? 'max-w-lg font-mono' : 'max-w-sm', design === 'card' && 'max-w-[26rem]')}>
      <BrandMark brand={brand} className={cx('mb-8', console && 'text-base tracking-normal')} />
      {notices.length > 0 && (
        <div className="mb-7 border-y border-line py-3.5">
          <NoticeList notices={notices} />
        </div>
      )}
      <h1 className={cx('font-medium', console ? 'text-base' : 'text-xl tracking-[-0.015em]')}>{title}</h1>
      {text && <p className={cx('mt-1 whitespace-pre-line text-soft', console && 'text-sm')}>{text}</p>}
      <div className="mt-7">{children}</div>
      <div className="mt-8 flex items-center justify-between gap-4">
        <LanguageSelect quiet className="-ml-3" />
        {brand.choice && <ModeSelect />}
      </div>
      <BrandLinks brand={brand} className="mt-6 font-sans" />
    </div>
  )
  const Frame = preview ? 'div' : 'main'
  return (
    <ConsoleContext value={console}>
      <Frame data-door className={cx('@container/door relative isolate', preview ? 'h-full' : 'min-h-dvh')}>
        {ambient && (
          <Scene
            scene={scene}
            mark={given ? '' : painted.theme}
            moving={!painted.calm}
            className={cx(preview ? 'absolute' : 'fixed', 'inset-0 -z-10')}
          />
        )}
        {design === 'card' ? (
          <>
            <Backdrop brand={brand} scene={scene} className={cx(preview ? 'absolute' : 'fixed', 'inset-0')} />
            <div className={cx('relative flex items-center justify-center p-4', preview ? 'h-full' : 'min-h-dvh')}>
              <div data-ui="body" className="w-full max-w-[30rem] rounded-lg border border-edge bg-ground p-6 @md/door:p-10">
                {inner}
              </div>
            </div>
          </>
        ) : (
          <div className={cx('grid', preview ? 'h-full' : 'min-h-dvh', wide && '@4xl/door:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]')}>
            <div className={cx('flex items-center justify-center py-12', ambient ? 'px-4' : 'px-6')}>
              {ambient ? (
                <div data-ui="body" className="w-full max-w-[30rem] rounded-lg border border-edge bg-ground p-6 @md/door:p-10">
                  {inner}
                </div>
              ) : (
                inner
              )}
            </div>
            {design === 'split' && (
              <div className="relative hidden @4xl/door:block">
                <Backdrop brand={brand} scene={scene} className={cx(preview ? 'absolute h-full' : 'sticky top-0 h-dvh', 'inset-0')} />
              </div>
            )}
            {design === 'live' && servers.length > 0 && (
              <div className="flex items-center border-line bg-sheet px-6 py-12 max-@4xl/door:border-t @4xl/door:border-l @4xl/door:px-16">
                <div className="w-full max-w-lg">
                  <LiveList servers={servers} />
                </div>
              </div>
            )}
          </div>
        )}
      </Frame>
    </ConsoleContext>
  )
}

export function Door({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  const brand = useBrand()
  const notices = useApi<Session>('session').data?.notices ?? []
  const servers = useApi<PublicServer[]>('status', {}, brand.door.design === 'live', 15_000)
  useEffect(() => {
    document.title = `${title} – ${brand.name}`
  }, [title, brand.name])
  return (
    <DoorFrame brand={brand} title={title} text={text} notices={notices} servers={servers.data ?? []}>
      {children}
    </DoorFrame>
  )
}

export function DoorField({
  label,
  hint,
  error,
  className,
  ...input
}: { label: string; hint?: string; error?: string | undefined } & InputHTMLAttributes<HTMLInputElement>) {
  const console = use(ConsoleContext)
  const own = useId()
  if (!console)
    return (
      <Field label={label} {...(hint ? { hint } : {})} error={error}>
        {(id) => <Input id={id} aria-invalid={Boolean(error)} className={className} {...input} />}
      </Field>
    )
  return (
    <div className="text-sm">
      <div className="flex items-baseline gap-3 border-b border-line pb-1.5 focus-within:border-ink">
        <span aria-hidden="true" className="text-good">
          ›
        </span>
        <label htmlFor={own} className="shrink-0 text-soft">
          {label}:
        </label>
        <input
          id={own}
          aria-invalid={Boolean(error)}
          aria-describedby={error || hint ? `${own}-hinweis` : undefined}
          className="min-w-0 flex-1 bg-transparent outline-hidden"
          {...input}
        />
      </div>
      {(error || hint) && (
        <p id={`${own}-hinweis`} className={cx('mt-1.5 pl-5 text-xs', error ? 'text-fail' : 'text-faint')}>
          {error || hint}
        </p>
      )}
    </div>
  )
}

export const DoorButton = ({ children, busy }: { children: ReactNode; busy: boolean }) => (
  <Button type="submit" look="solid" busy={busy} className="h-9">
    {children}
  </Button>
)

const enter = () => queries.invalidateQueries({ queryKey: ['session'] })
const codeInAddress = () => new URLSearchParams(location.search).get('code') ?? ''
const intoPanel = (to = '/') => {
  history.replaceState(null, '', to)
  void enter()
}

export function SetUpPage() {
  const [given] = useState(codeInAddress)
  const [code, setCode] = useState(given)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const setUp = useSend(() => send('POST', 'setup', { code, name, password, language: speech.language }), [])
  const problems = fieldsOf(setUp.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    setUp.mutate(undefined, { onSuccess: () => intoPanel('/start'), onError: complainOutsideFields })
  }
  return (
    <Door title={t`Headland einrichten`} text={t`Leg dein Konto an. Damit verwaltest du später alles, auch weitere Personen.`}>
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
        <DoorField
          label={t`Code zum Einrichten`}
          hint={t`Er steht im Protokoll: docker compose logs headland`}
          error={problems.code}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          autoFocus={given === ''}
          className="font-mono"
        />
        <DoorField
          label={t`Dein Name`}
          error={problems.name}
          value={name}
          autoComplete="username"
          onChange={(event) => setName(event.target.value)}
          autoFocus={given !== ''}
        />
        <DoorField
          label={t`Passwort`}
          hint={t`Mindestens 10 Zeichen.`}
          error={problems.password}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <DoorButton busy={setUp.isPending}>{t`Konto anlegen`}</DoorButton>
      </form>
    </Door>
  )
}

export function InvitePage() {
  const [code] = useState(codeInAddress)
  const invite = useApi<{ valid: boolean }>(`invites/${encodeURIComponent(code || 'leer')}`)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const accept = useSend(() => send('POST', 'invites/accept', { code, name, password }), [])
  const problems = fieldsOf(accept.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    accept.mutate(undefined, { onSuccess: () => intoPanel(), onError: complainOutsideFields })
  }
  if (invite.data && !invite.data.valid)
    return (
      <Door title={t`Diese Einladung gilt nicht mehr`} text={t`Sie ist abgelaufen oder schon benutzt. Bitte um eine neue.`}>
        <Button onClick={() => location.assign('/')}>{t`Zur Anmeldung`}</Button>
      </Door>
    )
  return (
    <Door title={t`Willkommen`} text={t`Such dir einen Namen und ein Passwort aus. Damit meldest du dich künftig an.`}>
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
        <DoorField
          label={t`Dein Name`}
          error={problems.name}
          value={name}
          autoComplete="username"
          onChange={(event) => setName(event.target.value)}
          autoFocus
        />
        <DoorField
          label={t`Passwort`}
          hint={t`Mindestens 10 Zeichen.`}
          error={problems.password}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <DoorButton busy={accept.isPending}>{t`Konto anlegen`}</DoorButton>
      </form>
    </Door>
  )
}

export function ResetPage() {
  const [code] = useState(codeInAddress)
  const reset = useApi<{ name: string | null }>(`resets/${encodeURIComponent(code || 'leer')}`)
  const [password, setPassword] = useState('')
  const save = useSend(() => send('POST', 'resets', { code, password }), [])
  const problems = fieldsOf(save.error)
  if (save.isSuccess || (reset.data && reset.data.name === null))
    return (
      <Door
        title={save.isSuccess ? t`Dein neues Passwort gilt` : t`Dieser Link gilt nicht mehr`}
        text={save.isSuccess ? t`Melde dich jetzt damit an.` : t`Er ist abgelaufen oder schon benutzt. Bitte um einen neuen.`}
      >
        <Button look={save.isSuccess ? 'solid' : 'line'} onClick={() => location.assign('/')}>{t`Zur Anmeldung`}</Button>
      </Door>
    )
  return (
    <Door title={t`Neues Passwort`} text={reset.data?.name ? t`Für das Konto ${reset.data.name}. Überall sonst wirst du abgemeldet.` : ''}>
      <form
        noValidate
        className="grid grid-cols-1 gap-5"
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate(undefined, { onError: complainOutsideFields })
        }}
      >
        <input type="text" autoComplete="username" value={reset.data?.name ?? ''} readOnly hidden />
        <DoorField
          label={t`Neues Passwort`}
          hint={t`Mindestens 10 Zeichen.`}
          error={problems.password}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoFocus
        />
        <DoorButton busy={save.isPending}>{t`Passwort speichern`}</DoorButton>
      </form>
    </Door>
  )
}

export const doorTitle = (brand: Brand) => brand.door.title || t`Anmelden`
export const doorText = (brand: Brand) => brand.door.text || (brand.door.title ? '' : t`Mit deinem Konto auf diesem Server.`)

function TicketPage({ ticket }: { ticket: string }) {
  const [code, setCode] = useState('')
  const finish = useSend(() => send('POST', 'session/ticket', { ticket, code }), [])
  const problems = fieldsOf(finish.error)
  return (
    <Door title={t`Zweiter Faktor`} text={t`Dein Konto braucht noch den Code aus deiner App.`}>
      <form
        noValidate
        className="grid grid-cols-1 gap-5"
        onSubmit={(event) => {
          event.preventDefault()
          finish.mutate(undefined, { onSuccess: () => intoPanel() })
        }}
      >
        <DoorField
          label={t`Code aus deiner App`}
          hint={t`Oder einer deiner Notfallcodes.`}
          error={problems.code}
          value={code}
          autoComplete="one-time-code"
          inputMode="numeric"
          onChange={(event) => setCode(event.target.value)}
          autoFocus
          className="font-mono"
        />
        {finish.error && !problems.code && (
          <p role="alert" className="text-sm text-fail">
            {finish.error.message}
          </p>
        )}
        <DoorButton busy={finish.isPending}>{t`Anmelden`}</DoorButton>
      </form>
      <Button look="quiet" className="mt-3 -ml-3" onClick={() => location.assign('/')}>
        {t`Zur Anmeldung`}
      </Button>
    </Door>
  )
}

export function SignInPage() {
  const [ticket] = useState(() => new URLSearchParams(location.search).get('ticket'))
  return ticket ? <TicketPage ticket={ticket} /> : <PasswordPage />
}

function PasswordPage() {
  const brand = useBrand()
  const session = useApi<Session>('session').data
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const signIn = useSend(() => send('POST', 'session', { name, password, code }), [])
  const problems = fieldsOf(signIn.error)
  const second = 'code' in problems || code !== ''
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    signIn.mutate(undefined, { onSuccess: () => void enter() })
  }
  return (
    <Door title={doorTitle(brand)} text={doorText(brand)}>
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
        <DoorField
          label={t`Name`}
          error={problems.name}
          value={name}
          autoComplete="username"
          onChange={(event) => setName(event.target.value)}
          autoFocus
        />
        <DoorField
          label={t`Passwort`}
          error={problems.password}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {second && (
          <DoorField
            label={t`Code aus deiner App`}
            hint={t`Oder einer deiner Notfallcodes.`}
            error={problems.code}
            value={code}
            autoComplete="one-time-code"
            inputMode="numeric"
            onChange={(event) => setCode(event.target.value)}
            autoFocus
            className="font-mono"
          />
        )}
        {signIn.error && !('code' in problems) && (
          <p role="alert" className="text-sm text-fail">
            {signIn.error.message}
          </p>
        )}
        {!signIn.error && session?.said && (
          <p role="alert" className="text-sm text-fail">
            {say(session.said)}
          </p>
        )}
        <DoorButton busy={signIn.isPending}>{t`Anmelden`}</DoorButton>
      </form>
      <OtherWays entries={session?.entries ?? []} />
    </Door>
  )
}

export function SecondGate({ children }: { children: ReactNode }) {
  return (
    <Door title={t`Richte den zweiten Faktor ein`} text={t`Hier gilt er für dein Konto als Pflicht. Danach kommst du sofort weiter.`}>
      {children}
    </Door>
  )
}
