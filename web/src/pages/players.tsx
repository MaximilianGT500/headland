import { Link } from '@tanstack/react-router'
import { MoreHorizontal, RefreshCw } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import type { Item } from '@shared/items.ts'
import { may } from '@shared/rights.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { Player, PlayerAction, PlayerProfile, PlayersState, Ranking, Server, ServerDetail, Version } from '@shared/types.ts'
import { useWatched } from '../app/bell.tsx'
import { dimensionOf } from '../app/dimensions.ts'
import { FeatsList } from '../app/feats.tsx'
import { Remarks } from '../app/remarks.tsx'
import { ServerPage } from '../app/server.tsx'
import { StockList } from '../app/stock.tsx'
import { CHEST, ItemCard, Pack, Slots, Thing, titleOf } from '../app/things.tsx'
import { send, useApi, useSend } from '../lib/api.ts'
import { ago, count, date, dateTime, decimal, duration, few, plural } from '../lib/format.ts'
import { useFilters, useGo } from '../lib/search.ts'
import { say, t } from '../lib/i18n.ts'
import { type Names, useNames } from '../lib/names.ts'
import { Button, Choice, Field, Input, SearchField, Segments, Select, Switch } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Facts, Loaded, Section, Setting, Tabs } from '../ui/layout.tsx'
import { Face, Meter, StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Drawer, Menu, type MenuItem, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'
import { EventList } from './events.tsx'
import { Rewards, Times } from './rhythm.tsx'

type Filter = '' | 'online' | 'ops' | 'whitelist' | 'banned'
const FILTERS: { value: Filter; label: string }[] = [
  { value: '', label: t`Alle` },
  { value: 'online', label: t`Online` },
  { value: 'ops', label: t`Operatoren` },
  { value: 'whitelist', label: t`Whitelist` },
  { value: 'banned', label: t`Gesperrt` },
]
const FITS: Record<Filter, (player: Player) => boolean> = {
  '': () => true,
  online: ({ online }) => online,
  ops: ({ op }) => op,
  whitelist: ({ whitelisted }) => whitelisted,
  banned: ({ banned }) => banned !== null,
}

const DONE: Record<PlayerAction, string> = {
  kick: t`Rausgeworfen`,
  ban: t`Gesperrt`,
  unban: t`Entsperrt`,
  op: t`Ist jetzt Operator`,
  deop: t`Ist kein Operator mehr`,
  allow: t`Steht auf der Whitelist`,
  disallow: t`Steht nicht mehr auf der Whitelist`,
  banIp: t`IP-Adresse gesperrt`,
  unbanIp: t`IP-Adresse entsperrt`,
}

function useAct(server: string) {
  const act = useSend(
    ({ everywhere, ...input }: { action: PlayerAction; name: string; reason: string; until: number | null; everywhere: boolean }) =>
      send<{ failed?: string[] }>('POST', everywhere ? 'players' : `servers/${server}/players`, input),
    [`servers/${server}/players`],
  )
  return (action: PlayerAction, name: string, reason = '', everywhere = false, until: number | null = null) =>
    act.mutateAsync({ action, name, reason, until, everywhere }).then(
      ({ failed = [] }) =>
        failed.length > 0 ? notify(DONE[action], t`${name}, nur nicht auf ${few(failed, 5)}`) : notify(DONE[action], name),
      (error: Error) => {
        complainOutsideFields(error)
        throw error
      },
    )
}

function Marks({ player }: { player: Player }) {
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1">
      {player.banned !== null ? (
        <StatusMark tone="fail" title={t`Gesperrt`} />
      ) : player.online ? (
        <StatusMark tone="ok" title={t`Online`} />
      ) : (
        <StatusMark tone="off" title={t`Offline`} />
      )}
      {player.op && <span className="text-soft">{t`Operator`}</span>}
      {player.whitelisted && <span className="text-faint">{t`Whitelist`}</span>}
    </span>
  )
}

const useSeveral = () => (useApi<Server[]>('servers').data ?? []).filter((server) => may(server, 'players')).length > 1

function Everywhere({ on, onChange, hint }: { on: boolean; onChange: (on: boolean) => void; hint: string }) {
  return (
    <Setting title={t`Auf allen Servern`} hint={hint}>
      {(id) => <Switch id={id} label={t`Auf allen Servern`} checked={on} onChange={onChange} />}
    </Setting>
  )
}

const HOURS = 3_600_000
const SPANS = [
  { value: '', label: t`Für immer` },
  { value: '1', label: t`1 Stunde` },
  { value: '24', label: t`1 Tag` },
  { value: '72', label: t`3 Tage` },
  { value: '168', label: t`1 Woche` },
  { value: '720', label: t`30 Tage` },
]

function ReasonDialog({
  wish,
  onClose,
  onDone,
}: {
  wish: { action: 'kick' | 'ban'; name: string } | null
  onClose: () => void
  onDone: (reason: string, everywhere: boolean, until: number | null) => void
}) {
  const [reason, setReason] = useState('')
  const [span, setSpan] = useState('')
  const [everywhere, setEverywhere] = useState(false)
  const several = useSeveral()
  const kick = wish?.action === 'kick'
  const close = () => {
    setReason('')
    setSpan('')
    setEverywhere(false)
    onClose()
  }
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    onDone(reason, everywhere && !kick, span && !kick ? Date.now() + Number(span) * HOURS : null)
    close()
  }
  return (
    <Dialog open={wish !== null} onClose={close} title={kick ? t`${wish.name} rauswerfen` : t`${wish?.name ?? ''} sperren`}>
      <form onSubmit={submit} className="grid grid-cols-1 gap-5">
        <Field
          label={t`Grund`}
          hint={
            kick
              ? t`Er steht auf dem Bildschirm. Danach darf die Person wieder beitreten.`
              : t`Er steht bei jedem Versuch, beizutreten, auf dem Bildschirm.`
          }
        >
          {(id) => <Input id={id} value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t`Muss nicht sein`} />}
        </Field>
        {!kick && (
          <Field label={t`Wie lange`} hint={span ? t`Danach entsperrt Headland die Person von selbst.` : undefined}>
            {(id) => <Select id={id} label={t`Wie lange`} value={span} options={SPANS} onChange={setSpan} className="h-9 w-full" />}
          </Field>
        )}
        {!kick && several && <Everywhere on={everywhere} onChange={setEverywhere} hint={t`Auch dort, wo die Person noch nie war.`} />}
        <div className="flex justify-end">
          <Button type="submit" look="danger">
            {kick ? t`Rauswerfen` : t`Sperren`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function ItemDialog({
  server,
  profile,
  item,
  chest,
  names,
  online,
  onClose,
}: {
  server: string
  profile: PlayerProfile
  item: Item
  chest: boolean
  names: Names
  online: boolean
  onClose: () => void
}) {
  const go = useGo()
  const area = `servers/${server}/players/${profile.uuid}`
  const title = item.count > 1 ? `${item.count} × ${titleOf(names, item)}` : titleOf(names, item)
  const take = useSend(() => send('POST', `${area}/take`, { slot: item.slot, chest, id: item.id, count: item.count }), [area])
  return (
    <Dialog open onClose={onClose} title={title}>
      <div className="grid grid-cols-1 gap-5 text-sm">
        <ItemCard server={server} item={item} names={names} />
        <p className="text-soft">
          {online
            ? t`Wegnehmen leert dieses Fach. Zurück bekommt ${profile.name} den Gegenstand nur aus einem Backup.`
            : t`Wegnehmen geht nur, solange ${profile.name} spielt.`}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={() => go(`/server/${server}/spieler`, { view: 'gegenstaende', item: item.id })}>{t`Wo liegt noch mehr?`}</Button>
          <Button
            look="danger"
            disabled={!online}
            busy={take.isPending}
            onClick={() =>
              take.mutate(undefined, {
                onSuccess: () => {
                  notify(t`Weggenommen`, title)
                  onClose()
                },
                onError: complain,
              })
            }
          >
            {t`Wegnehmen`}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

function Profile({ server, profile, online }: { server: string; profile: PlayerProfile; online: boolean }) {
  const names = useNames(server)
  const [view, setView] = useState('inventory')
  const [picked, setPicked] = useState<Item | null>(null)
  const area = `servers/${server}/players/${profile.uuid}`
  const refresh = useSend(() => send('POST', `${area}/refresh`), [area])
  return (
    <>
      <Section
        title={t`Angaben`}
        note={profile.savedAt ? t`Stand ${ago(profile.savedAt)}` : undefined}
        actions={
          online && (
            <Button
              look="quiet"
              icon={<RefreshCw size={14} />}
              busy={refresh.isPending}
              onClick={() => refresh.mutate(undefined, { onError: complain })}
            >
              {t`Neu lesen`}
            </Button>
          )
        }
      >
        <Facts
          items={[
            ...(profile.mode ? [[t`Spielmodus`, say(profile.mode)] as [string, string]] : []),
            ...(profile.health !== null ? [[t`Leben`, t`${decimal(profile.health / 2)} von 10 Herzen`] as [string, string]] : []),
            ...(profile.food !== null ? [[t`Hunger`, t`${decimal(profile.food / 2)} von 10`] as [string, string]] : []),
            ...(profile.xp !== null ? [[t`Erfahrung`, t`Stufe ${count(profile.xp)}`] as [string, string]] : []),
            ...(profile.place
              ? [
                  [
                    t`Ort`,
                    `${Math.round(profile.place.x)} / ${Math.round(profile.place.y)} / ${Math.round(profile.place.z)}, ${dimensionOf(profile.place.dimension)}`,
                  ] as [string, string],
                ]
              : []),
            ...(profile.ip
              ? [
                  [
                    t`IP-Adresse`,
                    <span key="ip" className="font-mono text-xs">
                      {profile.ip}
                    </span>,
                  ] as [string, React.ReactNode],
                ]
              : []),
            [
              'UUID',
              <span key="uuid" className="font-mono text-xs break-all">
                {profile.uuid}
              </span>,
            ],
          ]}
        />
      </Section>
      {profile.stats.length > 0 && (
        <Section title={t`Statistik`}>
          <Facts items={profile.stats.map(({ label, value }) => [say(label), say(value)])} />
        </Section>
      )}
      {profile.mined.length > 0 && (
        <Section title={t`Abbau`} note={t`Erz je 1.000 abgebaute Blöcke`}>
          <ul className="grid gap-3 text-sm">
            {profile.mined.map((entry) => (
              <li key={say(entry.ore)}>
                <div className="flex justify-between gap-4">
                  <span className="flex items-center gap-2">
                    <Thing server={server} item={{ id: entry.id }} size={20} />
                    {say(entry.ore)} <span className="text-faint">{plural(entry.count, t`Stück`, t`Stück¦mehrere`)}</span>
                  </span>
                  <span className={cx('num font-medium', entry.odd && 'text-wait')}>{decimal(entry.per)}</span>
                </div>
                <Meter label={say(entry.ore)} share={entry.per / (entry.limit * 2)} tone={entry.odd ? 'wait' : 'ok'} className="mt-1.5" />
              </li>
            ))}
          </ul>
          <p className="mt-3 max-w-prose text-xs text-faint">
            {t`Headland markiert Werte ab 20. Das ist ein Hinweis auf Röntgenblick, kein Beweis: Wer Höhlen erkundet, findet ebenfalls viel.`}
          </p>
        </Section>
      )}
      {(profile.inventory.length > 0 || profile.chest.length > 0) && (
        <Section title={t`Besitz`}>
          <Segments
            label={t`Besitz`}
            value={view}
            options={[
              { value: 'inventory', label: t`Inventar` },
              { value: 'chest', label: t`Endertruhe` },
            ]}
            onChange={setView}
          />
          <div className="mt-4 grid max-w-md gap-3">
            {view === 'inventory' ? (
              <Pack server={server} items={profile.inventory} names={names} onPick={setPicked} />
            ) : (
              <Slots server={server} items={profile.chest} slots={CHEST} names={names} label={t`Endertruhe`} onPick={setPicked} />
            )}
          </div>
          {picked && (
            <ItemDialog
              server={server}
              profile={profile}
              item={picked}
              chest={view === 'chest'}
              names={names}
              online={online}
              onClose={() => setPicked(null)}
            />
          )}
        </Section>
      )}
      <Section title={t`Besuche`}>
        {profile.visits.length > 0 ? (
          <Table
            label={t`Besuche`}
            dense
            rows={profile.visits}
            id={(row) => String(row.joinedAt)}
            columns={[
              { key: 'from', title: t`Gekommen`, render: (row) => dateTime(row.joinedAt) },
              {
                key: 'time',
                title: t`Dauer`,
                align: 'right',
                render: (row) => (row.leftAt ? duration((row.leftAt - row.joinedAt) / 1000) : t`Noch da`),
              },
            ]}
          />
        ) : (
          <p className="text-sm text-soft">{t`War noch nicht hier, seit Headland mitschreibt.`}</p>
        )}
      </Section>
    </>
  )
}

function PastState({ server, player }: { server: ServerDetail; player: Player }) {
  const names = useNames(server.id)
  const versions = useApi<Version[]>(`servers/${server.id}/players/${player.uuid}/versions`)
  const [picked, setPicked] = useState('')
  const [asked, setAsked] = useState(false)
  const past = useApi<PlayerProfile>(`servers/${server.id}/players/${player.uuid}`, { backup: picked }, picked !== '')
  const bring = useSend(
    () => send('POST', `servers/${server.id}/players/${player.uuid}/versions`, { backup: picked }),
    [`servers/${server.id}/players`],
  )
  if (!versions.data || versions.data.length === 0) return null
  return (
    <>
      <Section
        title={t`Früherer Stand`}
        note={t`Aus deinen Backups`}
        actions={
          picked && (
            <Button disabled={player.online} onClick={() => setAsked(true)}>
              {t`Zurückholen`}
            </Button>
          )
        }
      >
        <Select
          label={t`Früherer Stand`}
          value={picked}
          options={[
            { value: '', label: t`Nichts ausgewählt` },
            ...versions.data.map(({ backup, changedAt }) => ({ value: backup, label: dateTime(changedAt) })),
          ]}
          onChange={setPicked}
          className="h-9 w-full max-w-md"
        />
        {picked && player.online && (
          <p className="pt-3 text-sm text-wait">{t`Zurückholen geht erst, wenn ${player.name} nicht mehr spielt.`}</p>
        )}
        {picked && past.data && (
          <div className="mt-5 grid max-w-md gap-3">
            <Pack server={server.id} items={past.data.inventory} names={names} />
            <p className="text-xs text-faint">{t`Stufe ${past.data.xp ?? 0}, ${past.data.chest.length} Stapel in der Endertruhe`}</p>
          </div>
        )}
      </Section>
      <Confirm
        asked={asked}
        onClose={() => setAsked(false)}
        title={t`Stand von ${player.name} zurückholen?`}
        text={t`Inventar, Endertruhe, Erfahrung und Ort sind danach wie damals. Der jetzige Stand geht verloren.`}
        action={t`Zurückholen`}
        onConfirm={() =>
          bring.mutateAsync().then(() => {
            setPicked('')
            notify(t`Stand zurückgeholt`, player.name)
          }, complain)
        }
      />
    </>
  )
}

function useMenu(server: ServerDetail, ask: (wish: { action: 'kick' | 'ban'; name: string }) => void) {
  const act = useAct(server.id)
  const press = useSend((input: { label: string; player: string }) => send('POST', `servers/${server.id}/players/button`, input), [])
  const run = (action: PlayerAction, name: string) => () => void act(action, name).catch(() => undefined)
  const { watches, turn } = useWatched()
  return (player: Player): (MenuItem | null)[] => [
    {
      label: watches(player.uuid) ? t`Nicht mehr melden, wenn ${player.name} kommt` : t`Bescheid geben, wenn ${player.name} kommt`,
      onPick: () => turn(player.uuid, player.name),
    },
    ...(player.online ? [{ label: t`Rauswerfen`, onPick: () => ask({ action: 'kick', name: player.name }) }] : []),
    player.whitelisted
      ? { label: t`Von der Whitelist nehmen`, onPick: run('disallow', player.name) }
      : { label: t`Auf die Whitelist setzen`, onPick: run('allow', player.name) },
    ...(may(server, 'console')
      ? [
          player.op
            ? { label: t`Operatorrechte entziehen`, onPick: run('deop', player.name) }
            : { label: t`Zum Operator machen`, onPick: run('op', player.name) },
        ]
      : []),
    ...(server.settings.buttons.length > 0 ? [null] : []),
    ...server.settings.buttons.map(({ label }) => ({
      label,
      off: server.state !== 'running',
      onPick: () => press.mutate({ label, player: player.name }, { onSuccess: () => notify(label, player.name), onError: complain }),
    })),
    null,
    player.banned !== null
      ? { label: t`Entsperren`, onPick: run('unban', player.name) }
      : { label: t`Sperren`, danger: true, onPick: () => ask({ action: 'ban', name: player.name }) },
  ]
}

function PlayerList({ server }: { server: ServerDetail }) {
  const [search, setFilters] = useFilters()
  const players = useApi<PlayersState>(`servers/${server.id}/players`)
  const profile = useApi<PlayerProfile>(`servers/${server.id}/players/${search.open}`, {}, Boolean(search.open) && may(server, 'players'))
  const [asked, setAsked] = useState<{ action: 'kick' | 'ban'; name: string } | null>(null)
  const act = useAct(server.id)
  const menu = useMenu(server, setAsked)
  const filter = (search.status ?? '') as Filter
  const wanted = (search.q ?? '').toLowerCase()
  const moderate = may(server, 'players')
  const proxy = SOFTWARE_INFO[server.software].proxy

  const columns: Column<Player>[] = [
    {
      key: 'name',
      title: t`Name`,
      sort: (row) => row.name,
      render: (row) => (
        <span className="flex items-center gap-3">
          <Face uuid={row.uuid} name={row.name} />
          <span className="min-w-0 truncate font-medium">{row.name}</span>
          {row.bedrock && <span className="text-xs text-faint">{t`Bedrock`}</span>}
        </span>
      ),
    },
    { key: 'state', title: t`Zustand`, render: (row) => <Marks player={row} /> },
    {
      key: 'time',
      title: t`Spielzeit`,
      align: 'right',
      sort: (row) => row.seconds,
      render: (row) => (row.seconds > 0 ? duration(row.seconds) : '–'),
      className: '@max-[44rem]:hidden',
    },
    {
      key: 'last',
      title: t`Zuletzt da`,
      align: 'right',
      sort: (row) => row.lastAt,
      render: (row) => (row.online ? t`Jetzt` : row.lastAt ? ago(row.lastAt) : '–'),
      cell: 'text-soft',
      className: '@max-[36rem]:hidden',
    },
    {
      key: 'first',
      title: t`Zuerst da`,
      align: 'right',
      sort: (row) => row.firstAt,
      render: (row) => (row.firstAt ? date(row.firstAt) : '–'),
      cell: 'text-soft',
      className: '@max-[60rem]:hidden',
    },
    ...(moderate
      ? [
          {
            key: 'menu',
            title: '',
            align: 'right' as const,
            cell: 'w-10',
            render: (row: Player) => (
              <Menu
                label={t`Aktionen für ${row.name}`}
                trigger={<Button look="quiet" icon={<MoreHorizontal size={16} />} />}
                items={menu(row)}
              />
            ),
          },
        ]
      : []),
  ]

  return (
    <Loaded query={players}>
      {(data) => {
        const rows = data.players.filter((player) => FITS[filter](player) && player.name.toLowerCase().includes(wanted))
        return (
          <>
            <div className="flex flex-wrap items-center gap-2 pb-5">
              <SearchField value={search.q ?? ''} onChange={(q) => setFilters({ q })} placeholder={t`Name`} className="w-full sm:w-60" />
              <Choice label={t`Auswahl`} value={filter} options={FILTERS} onChange={(status) => setFilters({ status })} />
              {moderate && !proxy && (
                <Link
                  to="/server/$id/whitelist"
                  params={{ id: server.id }}
                  className="ml-auto text-sm text-soft underline-offset-4 hover:text-ink hover:underline"
                >
                  {data.whitelist ? t`Whitelist ist an` : t`Whitelist ist aus`}
                </Link>
              )}
            </div>
            {rows.length > 0 ? (
              <Table
                label={t`Spieler`}
                rows={rows}
                columns={columns}
                id={(row) => row.uuid}
                active={search.open ?? null}
                {...(moderate ? { onOpen: (row: Player) => setFilters({ open: row.uuid }) } : {})}
              />
            ) : data.players.length > 0 ? (
              <Empty
                title={t`Dazu gibt es niemanden`}
                action={<Button onClick={() => setFilters({ q: '', status: '' })}>{t`Filter leeren`}</Button>}
              />
            ) : (
              <Empty title={t`Noch war niemand hier`}>{t`Sobald jemand beitritt, stehen hier Spielzeit, Statistik und Inventar.`}</Empty>
            )}
            {data.bannedIps.length > 0 && filter === 'banned' && (
              <Section title={t`Gesperrte IP-Adressen`} className="mt-10">
                <Table
                  label={t`Gesperrte IP-Adressen`}
                  rows={data.bannedIps}
                  id={(row) => row.ip}
                  columns={[
                    { key: 'ip', title: t`Adresse`, render: (row) => <span className="font-mono text-xs">{row.ip}</span> },
                    { key: 'reason', title: t`Grund`, render: (row) => say(row.reason), cell: 'text-soft' },
                    {
                      key: 'free',
                      title: '',
                      align: 'right',
                      render: (row) => <Button onClick={() => void act('unbanIp', row.ip).catch(() => undefined)}>{t`Entsperren`}</Button>,
                    },
                  ]}
                />
              </Section>
            )}
            <Drawer open={Boolean(search.open) && moderate} onClose={() => setFilters({ open: '' })} title={t`Spieler`}>
              <Loaded query={profile}>
                {(person) => {
                  const player = data.players.find(({ uuid }) => uuid === person.uuid)
                  return (
                    <>
                      <div className="flex flex-wrap items-center gap-4 pt-8 pb-6">
                        <Face uuid={person.uuid} name={person.name} size={44} />
                        <div className="mr-auto min-w-0">
                          <h2 className="text-xl font-medium tracking-[-0.015em]">{person.name}</h2>
                          {player && <div className="text-sm">{<Marks player={player} />}</div>}
                        </div>
                        {player && <Menu label={t`Aktionen`} trigger={<Button>{t`Aktionen`}</Button>} items={menu(player)} />}
                      </div>
                      <Remarks server={server} uuid={person.uuid} name={person.name} />
                      <Profile server={server.id} profile={person} online={player?.online ?? false} />
                      {may(server, 'backups') && player && <PastState key={player.uuid} server={server} player={player} />}
                    </>
                  )
                }}
              </Loaded>
            </Drawer>
            <ReasonDialog
              wish={asked}
              onClose={() => setAsked(null)}
              onDone={(reason, everywhere, until) =>
                asked && void act(asked.action, asked.name, reason, everywhere, until).catch(() => undefined)
              }
            />
          </>
        )
      }}
    </Loaded>
  )
}

function Ranks({ server }: { server: string }) {
  const ranks = useApi<Ranking[]>(`servers/${server}/ranks`)
  return (
    <Loaded query={ranks}>
      {(lists) =>
        lists.length === 0 ? (
          <Empty
            title={t`Noch keine Bestenlisten`}
          >{t`Minecraft schreibt die Statistik beim Speichern der Welt. Nach der ersten Runde steht hier etwas.`}</Empty>
        ) : (
          <div className="grid gap-x-10 gap-y-8 pt-2 md:grid-cols-2 xl:grid-cols-3">
            {lists.map(({ title, rows }) => (
              <section key={say(title)} aria-label={say(title)}>
                <h2 className="pb-2 text-sm font-medium">{say(title)}</h2>
                <ol>
                  {rows.map(({ uuid, name, value }, index) => (
                    <li key={uuid} className="flex items-center gap-3 border-t border-line py-2 text-sm">
                      <span className="num w-5 text-right text-faint">{index + 1}</span>
                      <Face uuid={uuid} name={name} size={20} />
                      <span className="mr-auto min-w-0 truncate">{name}</span>
                      <span className="num text-soft">{say(value)}</span>
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        )
      }
    </Loaded>
  )
}

export function PlayersPage() {
  const [search, setFilters] = useFilters()
  const view = search.view ?? 'liste'
  return (
    <ServerPage title={t`Spieler`}>
      {(server) => (
        <>
          <Tabs
            value={view}
            onChange={(next) => setFilters({ view: next === 'liste' ? '' : next, open: '', kind: '', player: '', item: '', q: '' })}
            tabs={[
              { value: 'liste', label: t`Alle Spieler` },
              { value: 'verlauf', label: t`Verlauf` },
              ...(SOFTWARE_INFO[server.software].proxy
                ? []
                : [
                    { value: 'besten', label: t`Bestenlisten` },
                    { value: 'fortschritte', label: t`Fortschritte` },
                    { value: 'zeiten', label: t`Zeiten` },
                    ...(may(server, 'players') ? [{ value: 'gegenstaende', label: t`Gegenstände` }] : []),
                    ...(may(server, 'settings') ? [{ value: 'belohnungen', label: t`Belohnungen` }] : []),
                  ]),
            ]}
          />
          <div className="pt-6">
            {view === 'verlauf' ? (
              <EventList server={server.id} />
            ) : view === 'besten' ? (
              <Ranks server={server.id} />
            ) : view === 'fortschritte' ? (
              <FeatsList server={server} />
            ) : view === 'zeiten' ? (
              <Times server={server.id} />
            ) : view === 'gegenstaende' ? (
              <StockList server={server} />
            ) : view === 'belohnungen' ? (
              <Rewards server={server} />
            ) : (
              <PlayerList server={server} />
            )}
          </div>
        </>
      )}
    </ServerPage>
  )
}
