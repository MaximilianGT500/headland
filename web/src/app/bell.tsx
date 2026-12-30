import { Link } from '@tanstack/react-router'
import {
  Activity,
  ArrowUpCircle,
  Bell as BellIcon,
  CalendarDays,
  ChartColumn,
  Check,
  DatabaseBackup,
  EyeOff,
  HardDrive,
  KeyRound,
  ListChecks,
  ListTodo,
  type LucideIcon,
  MessageSquare,
  Play,
  Server as ServerIcon,
  SlidersHorizontal,
  Skull,
  Square,
  TriangleAlert,
  Trophy,
  User,
  UserPlus,
  X,
} from 'lucide-react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useState, type SubmitEvent, type ReactNode } from 'react'
import { type Bell, type BellWish, type NewsItem, placeOfNews, URGENT } from '@shared/news.ts'
import { may } from '@shared/rights.ts'
import { NOTIFY_GROUPS, type NotifyEvent, type Server } from '@shared/types.ts'
import { get, queries, send, useApi, useSend } from '../lib/api.ts'
import { ago, date, dateTime } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { useLive } from '../lib/live.ts'
import { useGo } from '../lib/search.ts'
import { Button, Switch } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Loaded, Section, Setting } from '../ui/layout.tsx'
import { Face } from '../ui/marks.tsx'
import { complain, Drawer, notify } from '../ui/overlay.tsx'
import { has } from './nav.ts'
import { EventPicks, ServerPicks } from './picks.tsx'
import { PushPart } from './push.tsx'
import { useMe } from './session.tsx'

const AREA = 'account/bell'
const SIGN: Record<NotifyEvent, LucideIcon> = {
  start: Play,
  stop: Square,
  crash: TriangleAlert,
  lag: Activity,
  join: User,
  leave: User,
  newcomer: UserPlus,
  chat: MessageSquare,
  death: Skull,
  feat: Trophy,
  request: UserPlus,
  knock: UserPlus,
  gate: ListChecks,
  date: CalendarDays,
  backup: DatabaseBackup,
  task: ListTodo,
  update: ArrowUpCircle,
  resources: HardDrive,
  node: ServerIcon,
  login: KeyRound,
  weekly: ChartColumn,
}
const TOLD_ELSEWHERE = new Set<NotifyEvent>(['backup'])
const CHOSEN = NOTIFY_GROUPS.flatMap(({ events }) => events).filter((event) => event !== 'chat')
const DOWN = new Set(['crashed', 'stopped'])
const refresh = () => void queries.invalidateQueries({ queryKey: [AREA] })
const pathOf = ({ event, server }: NewsItem) => placeOfNews(event, server?.id ?? null)

export function useBell() {
  const query = useInfiniteQuery({
    queryKey: [AREA],
    queryFn: ({ pageParam, signal }) => get<Bell>(AREA, { before: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.more ? last.items.at(-1)!.id : null),
  })
  const [first] = query.data?.pages ?? []
  return {
    data: first && { ...first, items: query.data!.pages.flatMap(({ items }) => items) },
    unread: first?.unread ?? 0,
    error: query.error,
    isPending: query.isPending,
    refetch: query.refetch,
    loading: query.isFetchingNextPage,
    more: query.hasNextPage ? () => void query.fetchNextPage() : null,
  }
}

export function useWatched() {
  const { data } = useBell()
  const save = useSend((wish: BellWish) => send('PUT', AREA, wish), [AREA])
  return {
    watches: (uuid: string) => data?.people.some((person) => person.uuid === uuid) ?? false,
    turn(uuid: string, name: string) {
      if (!data) return
      const { events, people, servers, toasts } = data
      const known = people.some((person) => person.uuid === uuid)
      const next = known ? people.filter((person) => person.uuid !== uuid) : [...people, { uuid, name }]
      save.mutate(
        { events, servers, toasts, people: next },
        {
          onSuccess: () => notify(known ? t`${name} wird nicht mehr gemeldet` : t`Du bekommst Bescheid, wenn ${name} kommt`),
          onError: complain,
        },
      )
    },
  }
}

export function BellLink() {
  const { data, unread } = useBell()
  const go = useGo()
  useLive<string>('bell', refresh)
  useLive<NewsItem>('news', (items, first) => {
    if (first || items.length === 0) return
    refresh()
    if (!data?.toasts) return
    for (const item of items)
      if (!TOLD_ELSEWHERE.has(item.event))
        notify(item.title, item.text, {
          ...(URGENT.includes(item.event) ? { tone: 'fail' as const } : {}),
          action: { label: t`Ansehen`, run: () => go(pathOf(item)) },
        })
  })
  useEffect(() => {
    if (!('setAppBadge' in navigator)) return
    void (unread > 0 ? navigator.setAppBadge(unread) : navigator.clearAppBadge()).catch(() => undefined)
  }, [unread])
  return null
}

export function BellButton({ unread, onOpen, className }: { unread: number; onOpen: () => void; className?: string }) {
  return (
    <Button
      look="quiet"
      aria-label={unread > 0 ? t`Neuigkeiten, ${unread} ungelesen` : t`Neuigkeiten`}
      icon={
        <span className="relative">
          <BellIcon size={16} />
          {unread > 0 && (
            <span
              aria-hidden="true"
              className="num pointer-events-none absolute -top-2 left-2 h-4 min-w-4 rounded-full bg-bright px-1 text-center text-xs font-medium text-onbright"
            >
              {unread > 40 ? '40+' : unread}
            </span>
          )}
        </span>
      }
      onClick={onOpen}
      {...(className ? { className } : {})}
    />
  )
}

const ANSWERED: Partial<Record<NotifyEvent, Record<'yes' | 'no', string>>> = {
  request: { yes: t`Angenommen`, no: t`Abgelehnt` },
  knock: { yes: t`Zugelassen`, no: t`Ausgeblendet` },
}

function Answers({ item }: { item: NewsItem & { server: { id: string } } }) {
  const { id } = item.server
  const areas = [AREA, `servers/${id}/gate`, `servers/${id}/meeting`]
  const asked = item.event === 'request'
  const answer = useSend((yes: boolean) => {
    if (asked) return send('POST', `servers/${id}/meeting/requests/${item.ref}`, { yes })
    return yes
      ? send('POST', `servers/${id}/gate/guests`, { names: [item.ref], how: 'knock' })
      : send('PUT', `servers/${id}/gate/knocks`, { name: item.ref, quiet: true })
  }, areas)
  return (
    <>
      <Button icon={<Check size={14} />} busy={answer.isPending} onClick={() => answer.mutate(true, { onError: complain })}>
        {asked ? t`Annehmen` : t`Zulassen`}
      </Button>
      <Button
        look="quiet"
        icon={asked ? <X size={14} /> : <EyeOff size={14} />}
        disabled={answer.isPending}
        onClick={() => answer.mutate(false, { onError: complain })}
      >
        {asked ? t`Ablehnen` : t`Ausblenden`}
      </Button>
    </>
  )
}

function StartAgain({ server }: { server: string }) {
  const start = useSend(() => send('POST', `servers/${server}/power`, { action: 'start' }), ['servers'])
  return (
    <Button icon={<Play size={14} />} busy={start.isPending} onClick={() => start.mutate(undefined, { onError: complain })}>
      {t`Wieder starten`}
    </Button>
  )
}

const isOpen = (item: NewsItem, servers: Server[]): item is NewsItem & { server: { id: string } } => {
  if ((item.event !== 'request' && item.event !== 'knock') || item.done !== null || !item.ref || !item.server) return false
  const server = servers.find(({ id }) => id === item.server!.id)
  return server !== undefined && may(server, 'players')
}

function Entry({
  item,
  fresh,
  open,
  down,
  onLeave,
}: {
  item: NewsItem
  fresh: boolean
  open: boolean
  down: boolean
  onLeave: () => void
}) {
  const Sign = SIGN[item.event]
  const urgent = URGENT.includes(item.event)
  const answered = item.done && ANSWERED[item.event]?.[item.done]
  const place = item.server && !`${item.title} ${item.text}`.includes(item.server.name) && item.server.name
  return (
    <li className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3.5 border-b border-line py-3.5 text-sm">
      {item.player ? (
        <Face uuid={item.face ?? ''} name={item.player} size={28} />
      ) : (
        <span className={cx('flex size-7 items-center justify-center', urgent ? 'text-fail' : 'text-soft')}>
          <Sign size={18} aria-hidden="true" />
        </span>
      )}
      <div className="min-w-0">
        <div className="flex items-baseline justify-between gap-4">
          <Link
            to={pathOf(item)}
            onClick={onLeave}
            className={cx('min-w-0 break-words underline-offset-4 hover:underline', fresh || open ? 'font-medium' : 'text-soft')}
          >
            {item.title}
          </Link>
          <time title={dateTime(item.at)} className="num flex shrink-0 items-center gap-2 text-xs text-faint">
            {fresh && <span className="size-1.5 rounded-full bg-bright" aria-label={t`Neu`} role="img" />}
            {ago(item.at)}
          </time>
        </div>
        {item.text && <p className="mt-0.5 line-clamp-4 break-words text-soft">{item.text}</p>}
        {(place || answered) && <p className="mt-0.5 text-xs text-faint">{[place, answered].filter(Boolean).join(', ')}</p>}
        {(open || down) && (
          <div className="mt-2.5 flex gap-2">
            {open ? <Answers item={item as NewsItem & { server: { id: string } }} /> : <StartAgain server={item.server!.id} />}
          </div>
        )}
      </div>
    </li>
  )
}

const dayOf = (at: number) => new Date(at).toDateString()
const titleOf = (at: number) => {
  const now = new Date()
  if (dayOf(at) === dayOf(now.getTime())) return t`Heute`
  now.setDate(now.getDate() - 1)
  return dayOf(at) === dayOf(now.getTime()) ? t`Gestern` : date(at)
}

function NewsList({ onLeave, onChoose }: { onLeave: () => void; onChoose: () => void }) {
  const bell = useBell()
  const servers = useApi<Server[]>('servers').data ?? []
  const [fresh, setFresh] = useState(new Set<number>())
  const { data, unread } = bell
  useEffect(() => {
    if (!data || unread === 0) return
    setFresh((before) => new Set([...before, ...data.items.slice(0, unread).map(({ id }) => id)]))
    const timer = setTimeout(() => void send('POST', `${AREA}/seen`).then(refresh, () => undefined), 800)
    return () => clearTimeout(timer)
  }, [data?.items[0]?.id, unread])
  return (
    <Loaded query={bell}>
      {({ items }) => {
        const asked = new Set<string>()
        const waiting = items.filter((item) => {
          const mark = `${item.event} ${item.server?.id} ${item.ref}`
          if (!isOpen(item, servers) || asked.has(mark)) return false
          asked.add(mark)
          return true
        })
        const rest = items.filter((item) => !isOpen(item, servers))
        const days = Map.groupBy(rest, ({ at }) => titleOf(at))
        const crashed = new Set<string>()
        const isDown = (item: NewsItem) => {
          if (item.event !== 'crash' || !item.server || crashed.has(item.server.id)) return false
          crashed.add(item.server.id)
          const server = servers.find(({ id }) => id === item.server!.id)
          return server !== undefined && DOWN.has(server.state) && may(server, 'power')
        }
        const group = (title: string, entries: NewsItem[], open: boolean) => (
          <section key={title} aria-label={title} className="pt-7">
            <h2 className="pb-2 text-xs font-medium text-faint">{title}</h2>
            <ul className="border-t border-line">
              {entries.map((item) => (
                <Entry key={item.id} item={item} fresh={fresh.has(item.id)} open={open} down={!open && isDown(item)} onLeave={onLeave} />
              ))}
            </ul>
          </section>
        )
        return (
          <>
            <div className="flex justify-end pt-5">
              <Button look="quiet" icon={<SlidersHorizontal size={14} />} className="-mr-3" onClick={onChoose}>
                {t`Benachrichtigungen einstellen`}
              </Button>
            </div>
            {items.length === 0 ? (
              <Empty title={t`Alles ruhig`}>
                {t`Hier steht, was auf deinen Servern passiert: Abstürze, Leute vor der Tür, Updates und was du sonst auswählst.`}
              </Empty>
            ) : (
              <>
                {waiting.length > 0 && group(t`Wartet auf dich`, waiting, true)}
                {[...days].map(([title, entries]) => group(title, entries, false))}
                {bell.more && (
                  <Button look="quiet" className="mt-4 -ml-3" busy={bell.loading} onClick={bell.more}>
                    {t`Ältere laden`}
                  </Button>
                )}
              </>
            )}
          </>
        )
      }}
    </Loaded>
  )
}

function BellForm({ bell, onDone }: { bell: Bell; onDone: () => void }) {
  const [wish, setWish] = useState<BellWish>({
    events: bell.events,
    servers: bell.servers,
    toasts: bell.toasts,
    people: bell.people,
  })
  const save = useSend(() => send('PUT', AREA, wish), [AREA])
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        notify(t`Auswahl gespeichert`)
        onDone()
      },
      onError: complain,
    })
  }
  return (
    <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-6">
      <EventPicks only={CHOSEN} chosen={wish.events} onChange={(events) => setWish({ ...wish, events })} />
      <ServerPicks
        chosen={wish.servers}
        onChange={(servers) => setWish({ ...wish, servers })}
        all={t`Ohne Auswahl gilt es für alle, die du siehst.`}
      />
      {wish.people.length > 0 && (
        <div className="grid gap-2 text-sm">
          <span className="font-medium">{t`Auch wenn diese Leute kommen`}</span>
          <ul className="flex flex-wrap gap-2">
            {wish.people.map(({ uuid, name }) => (
              <li key={uuid} className="flex items-center gap-2 rounded-md border border-line py-1 pr-1 pl-2">
                <Face uuid={uuid} name={name} size={18} />
                {name}
                <button
                  type="button"
                  aria-label={t`${name} nicht mehr melden`}
                  onClick={() => setWish({ ...wish, people: wish.people.filter((person) => person.uuid !== uuid) })}
                  className="rounded-sm p-1 text-faint hover:text-ink"
                >
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="border-y border-line">
        <Setting title={t`Gleich zeigen`} hint={t`Unten rechts, solange du Headland offen hast.`}>
          {(id) => <Switch id={id} label={t`Gleich zeigen`} checked={wish.toasts} onChange={(toasts) => setWish({ ...wish, toasts })} />}
        </Setting>
      </div>
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>
          {t`Speichern`}
        </Button>
      </div>
    </form>
  )
}

function Choosing({ onBack, onLeave }: { onBack: () => void; onLeave: () => void }) {
  const bell = useBell()
  const me = useMe()
  const link = (to: string, text: ReactNode) => (
    <Link to={to} onClick={onLeave} className="text-ink underline underline-offset-4 hover:text-soft">
      {text}
    </Link>
  )
  return (
    <>
      <Section first title={t`In der Glocke`}>
        <Loaded query={bell}>{(data) => <BellForm bell={data} onDone={onBack} />}</Loaded>
      </Section>
      <PushPart />
      {has(me, 'settings') && (
        <Section title={t`Für alle zusammen`}>
          <p className="max-w-prose text-sm text-soft">
            {t`Discord, Telegram, Slack, ntfy und eigene Programme richtest du in der Verwaltung ein.`}{' '}
            {link('/verwaltung/melden', t`Zu den Benachrichtigungen`)}
          </p>
        </Section>
      )}
    </>
  )
}

export function BellDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [choosing, setChoosing] = useState(false)
  const close = () => {
    onClose()
    setChoosing(false)
  }
  return (
    <Drawer open={open} onClose={close} title={choosing ? t`Benachrichtigungen einstellen` : t`Neuigkeiten`}>
      {choosing ? (
        <div className="pt-6">
          <Choosing onBack={() => setChoosing(false)} onLeave={close} />
        </div>
      ) : (
        <NewsList onLeave={close} onChoose={() => setChoosing(true)} />
      )}
    </Drawer>
  )
}
