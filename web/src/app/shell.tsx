import { Dialog } from '@base-ui/react/dialog'
import { Link, Outlet, useLocation, useRouterState } from '@tanstack/react-router'
import { Menu, Search, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { STOPPED, type Job, type Server } from '@shared/types.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { useBrand } from '../lib/brand.ts'
import { onJobEnd, subscribe, takeChanges, takeJobs, takeServer, useConnected, useJobs, useLive } from '../lib/live.ts'
import { say, t } from '../lib/i18n.ts'
import { STATE } from '../lib/words.ts'
import { Button } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Progress, StatusMark } from '../ui/marks.tsx'
import { complain, notify } from '../ui/overlay.tsx'
import { Ambient } from './ambient.tsx'
import { BellButton, BellDrawer, BellLink, useBell } from './bell.tsx'
import { BrandMark } from './brand.tsx'
import { ADMIN, adminPages, inAdmin, lowerPages, mainPages, serverIdIn, serverPages, titleFor, type NavPage } from './nav.ts'
import { NoticeBar } from './notices.tsx'
import { Palette } from './palette.tsx'
import { PowerIcon } from './power.tsx'
import { SignedIn, useMe } from './session.tsx'

const Brand = ({ className }: { className?: string }) => (
  <Link to="/" className={cx('w-fit max-w-full rounded-sm', className)}>
    <BrandMark brand={useBrand()} />
  </Link>
)

function PageLinks({ pages, onPick }: { pages: NavPage[]; onPick?: (() => void) | undefined }) {
  const { pathname } = useLocation()
  return (
    <ul className="grid">
      {pages.map((page) => {
        const active = page.to === pathname || (page.to === `${ADMIN}/nodes` && pathname.startsWith(`${page.to}/`))
        return (
          <li key={page.to}>
            <Link
              to={page.to}
              onClick={onPick}
              aria-current={active ? 'page' : undefined}
              activeOptions={{ exact: true }}
              data-ui="nav"
              data-on={active || undefined}
              className={cx(
                '-mx-2.5 flex h-8 items-center rounded-md px-2.5 text-sm max-lg:h-10 max-lg:text-base',
                active ? 'bg-raise font-medium text-ink' : 'text-soft hover:text-ink',
              )}
            >
              {page.title}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

function NavList({ server, onPick }: { server: Server | undefined; onPick?: () => void }) {
  const me = useMe()
  const { pathname } = useLocation()
  return (
    <nav aria-label={t`Hauptnavigation`} className="grid grid-cols-1 gap-4">
      <PageLinks pages={mainPages(me)} onPick={onPick} />
      {server && (
        <div className="border-y border-line py-4">
          <div className="mb-2 flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{server.name}</div>
              <StatusMark {...STATE[server.state]} className="text-xs" />
            </div>
            <PowerIcon server={server} />
          </div>
          <PageLinks pages={serverPages(server)} onPick={onPick} />
        </div>
      )}
      {inAdmin(pathname) && (
        <div className="border-y border-line py-4">
          <div className="mb-2 text-sm font-medium">{t`Verwaltung`}</div>
          <PageLinks pages={adminPages(me)} onPick={onPick} />
        </div>
      )}
      <PageLinks pages={lowerPages(me).filter(({ to }) => to !== ADMIN || !inAdmin(pathname))} onPick={onPick} />
    </nav>
  )
}

function JobList() {
  const jobs = useJobs().filter((job) => job.state === 'running')
  const cancel = useSend((job: Job) => send('DELETE', `jobs/${job.id}`), [])
  if (jobs.length === 0) return null
  return (
    <ul
      aria-label={t`Laufende Vorgänge`}
      data-ui="jobs"
      className="sticky bottom-0 mt-auto -mb-5 grid gap-3 border-t border-line bg-ground pt-4 pb-5"
    >
      {jobs.slice(0, 4).map((job) => (
        <li key={job.id} className="min-w-0 text-xs">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-medium">{say(job.title)}</span>
            <button
              type="button"
              aria-label={t`„${say(job.title)}“ abbrechen`}
              onClick={() => cancel.mutate(job, { onError: complain })}
              className="-m-1 rounded-sm p-1 text-faint hover:text-ink"
            >
              <X size={12} />
            </button>
          </div>
          <div className="mt-0.5 mb-1.5 truncate text-faint">{say(job.step) || t`Startet`}</div>
          <Progress share={job.progress} label={say(job.title)} />
        </li>
      ))}
    </ul>
  )
}

function tellJob(job: Job, servers: Server[]) {
  const name = servers.find(({ id }) => id === job.server)?.name
  const title = say(job.title)
  if (job.state === 'failed' && job.error !== STOPPED)
    notify(name ? t`Gescheitert: ${title}, ${name}` : t`Gescheitert: ${title}`, say(job.error), { tone: 'fail' })
  else if (job.state === 'done' && !job.quiet) notify(t`Fertig: ${title}`, name)
}

function LiveLink({ servers }: { servers: Server[] }) {
  useLive<Job>('jobs', takeJobs)
  useLive<string>('changed', takeChanges)
  useEffect(() => onJobEnd((job) => tellJob(job, servers)), [servers])
  const ids = servers.map(({ id }) => id).join(' ')
  useEffect(() => {
    const stops = ids
      .split(' ')
      .filter(Boolean)
      .map((id) => subscribe(`server:${id}`, (items) => (items as Server[]).forEach(takeServer)))
    return () => stops.forEach((stop) => stop())
  }, [ids])
  return null
}

function Offline() {
  const connected = useConnected()
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (connected) return setLate(false)
    const timer = setTimeout(() => setLate(true), 4000)
    return () => clearTimeout(timer)
  }, [connected])
  return late ? (
    <div role="status" className="border-b border-line py-2.5 text-sm">
      <StatusMark tone="wait" title={t`Die Verbindung ist unterbrochen. Headland versucht es weiter.`} className="whitespace-normal" />
    </div>
  ) : null
}

function Frame() {
  const { pathname } = useLocation()
  const [menu, setMenu] = useState(false)
  const [search, setSearch] = useState(false)
  const [bell, setBell] = useState(false)
  const { unread } = useBell()
  const servers = useApi<Server[]>('servers')
  const server = servers.data?.find(({ id }) => id === serverIdIn(pathname))
  const me = useMe()
  const { name } = useBrand()
  const title = titleFor(pathname, me, server)

  useEffect(() => {
    document.title = `${unread > 0 ? `(${unread}) ` : ''}${title ? `${title} – ${name}` : name}`
  }, [title, name, unread])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey)) return
      event.preventDefault()
      setSearch(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div data-frame className="relative lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
      <Ambient />
      <LiveLink servers={servers.data ?? []} />
      <BellLink />
      <a
        href="#inhalt"
        className="sr-only z-50 rounded-md bg-bright px-3 py-2 text-onbright focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        {t`Zum Inhalt springen`}
      </a>
      <aside
        data-ui="side"
        className="no-bar sticky top-0 hidden h-dvh flex-col gap-6 overflow-y-auto border-r border-line px-6 pt-7 pb-5 *:shrink-0 lg:flex"
      >
        <div className="flex items-center justify-between gap-3">
          <Brand />
          <BellButton unread={unread} onOpen={() => setBell(true)} className="-mr-2" />
        </div>
        <button
          type="button"
          onClick={() => setSearch(true)}
          className="-mx-2.5 flex h-8 items-center gap-2 rounded-md border border-line px-2.5 text-sm text-faint hover:border-edge hover:text-soft"
        >
          <Search size={14} />
          {t`Springen zu`}
          <kbd className="ml-auto font-sans text-xs">{t`Strg K`}</kbd>
        </button>
        <NavList server={server} />
        <JobList />
      </aside>
      <header className="sticky top-0 z-30 flex h-14 items-center border-b border-line bg-ground px-4 lg:hidden">
        <Brand className="mr-auto" />
        <BellButton unread={unread} onOpen={() => setBell(true)} className="size-10" />
        <Button look="quiet" aria-label={t`Suchen`} onClick={() => setSearch(true)} icon={<Search size={18} />} className="size-10" />
        <Button look="quiet" aria-label={t`Menü öffnen`} onClick={() => setMenu(true)} icon={<Menu size={18} />} className="size-10" />
      </header>
      <Dialog.Root open={menu} onOpenChange={setMenu}>
        <Dialog.Portal>
          <Dialog.Popup className="fixed inset-0 z-40 flex flex-col bg-ground outline-hidden lg:hidden">
            <div className="flex h-14 shrink-0 items-center border-b border-line px-4">
              <Dialog.Title className="mr-auto text-lg font-medium">{t`Menü`}</Dialog.Title>
              <Dialog.Close render={<Button look="quiet" aria-label={t`Menü schließen`} icon={<X size={18} />} className="size-10" />} />
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 py-5">
              <NavList server={server} onPick={() => setMenu(false)} />
              <JobList />
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      <main id="inhalt" className="min-w-0 px-4 pb-20 sm:px-6 lg:px-10">
        <div className="mx-auto max-w-[1480px]">
          <Offline />
          <NoticeBar />
          <Outlet />
        </div>
      </main>
      <BellDrawer open={bell} onClose={() => setBell(false)} />
      <Palette open={search} onClose={() => setSearch(false)} servers={servers.data ?? []} />
    </div>
  )
}

const OUTSIDE = new Set<string>(['/status', '/s/$slug', '/k', '/k/$code'])

export function Shell() {
  const open = useRouterState({ select: ({ matches }) => matches.some(({ routeId }) => OUTSIDE.has(routeId)) })
  return open ? <Outlet /> : <Inside />
}

const Inside = () => (
  <SignedIn>
    <Frame />
  </SignedIn>
)
