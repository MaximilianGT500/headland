import { CloudLightning, CloudRain, Moon, MoonStar, Plus, Sun, SunDim, Sunrise, Sunset, Trash2 } from 'lucide-react'
import { useMemo, useState, type SubmitEvent, type ReactNode } from 'react'
import { type Gift, type Kit, SCORE_IDS, SCORES, type ScoreKind, type Scores } from '@shared/gifts.ts'
import { may } from '@shared/rights.ts'
import type { ServerDetail } from '@shared/types.ts'
import { ContestView } from '../app/contests.tsx'
import { FRESH_GIFT, GiftList, GiftRow, sortedNames, summaryOf } from '../app/gifts.tsx'
import { ServerPage } from '../app/server.tsx'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { count } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { useNames } from '../lib/names.ts'
import { useFilters } from '../lib/search.ts'
import { settingsOf, useSettings } from '../lib/settings.ts'
import { Button, Checkbox, Field, Input, Select, Switch } from '../ui/controls.tsx'
import { Combo } from '../ui/combo.tsx'
import { Empty, SaveBar, Section, Setting, Tabs } from '../ui/layout.tsx'
import { complain, complainOutsideFields, notify } from '../ui/overlay.tsx'
import { Scene } from '../ui/scene.tsx'

const ALL = '@a'
const freshId = () => Math.random().toString(36).slice(2, 12).padEnd(10, '0')

const TIMES: [value: string, label: string, icon: ReactNode][] = [
  ['sunrise', t`Sonnenaufgang`, <Sunrise size={14} />],
  ['day', t`Morgen¦Tageszeit`, <SunDim size={14} />],
  ['noon', t`Mittag`, <Sun size={14} />],
  ['evening', t`Abend`, <Sunset size={14} />],
  ['night', t`Nacht`, <Moon size={14} />],
  ['midnight', t`Mitternacht`, <MoonStar size={14} />],
]
const WEATHER: [value: string, label: string, icon: ReactNode][] = [
  ['clear', t`Klar¦Wetter`, <Sun size={14} />],
  ['rain', t`Regen`, <CloudRain size={14} />],
  ['thunder', t`Gewitter`, <CloudLightning size={14} />],
]
const DIFFICULTY: [value: string, label: string, icon: ReactNode][] = [
  ['peaceful', t`Friedlich`, null],
  ['easy', t`Einfach`, null],
  ['normal', t`Normal`, null],
  ['hard', t`Schwer`, null],
]

function Whom({ server, value, onChange }: { server: ServerDetail; value: string; onChange: (to: string) => void }) {
  return (
    <Select
      label={t`An wen`}
      value={value}
      options={[
        { value: ALL, label: t`An alle (${count(server.online.length)})` },
        ...server.online.map((name) => ({ value: name, label: name })),
      ]}
      onChange={onChange}
      className="h-9 min-w-36"
    />
  )
}

const present = (server: ServerDetail, to: string) => (to === ALL || server.online.includes(to) ? to : ALL)

function Sky({ server }: { server: ServerDetail }) {
  const change = useSend((wish: Record<string, string>) => send('POST', `servers/${server.id}/master/sky`, wish), [])
  const running = server.state === 'running'
  const row = (title: string, key: string, entries: typeof TIMES) => (
    <div className="flex flex-wrap items-center gap-2 border-b border-line py-3 last:border-b-0">
      <span className="w-28 text-sm text-soft max-sm:w-full">{title}</span>
      {entries.map(([value, label, icon]) => (
        <Button
          key={value}
          icon={icon ?? undefined}
          disabled={!running || change.isPending}
          onClick={() => change.mutate({ [key]: value }, { onSuccess: () => notify(title, label), onError: complain })}
        >
          {label}
        </Button>
      ))}
    </div>
  )
  return (
    <Section first title={t`Welt¦Spielleitung`} note={running ? undefined : t`Der Server ist aus.`}>
      {row(t`Tageszeit`, 'time', TIMES)}
      {row(t`Wetter`, 'weather', WEATHER)}
      {may(server, 'settings') && row(t`Schwierigkeit`, 'difficulty', DIFFICULTY)}
    </Section>
  )
}

function Give({ server }: { server: ServerDetail }) {
  const [gifts, setGifts] = useState<Gift[]>([FRESH_GIFT])
  const [to, setTo] = useState(ALL)
  const { nameOf } = useNames(server.id)
  const whom = present(server, to)
  const give = useSend(() => send('POST', `servers/${server.id}/master/give`, { to: whom, gifts }), [])
  const problems = fieldsOf(give.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    give.mutate(undefined, { onSuccess: () => notify(t`Gegeben`, summaryOf(gifts, nameOf)), onError: complainOutsideFields })
  }
  return (
    <form noValidate onSubmit={submit}>
      <Section title={t`Geben`}>
        <GiftList server={server.id} gifts={gifts} problems={(index, key) => problems[`gifts.${index}.${key}`]} onChange={setGifts} />
        <div className="flex flex-wrap items-center justify-end gap-3 pt-5">
          {server.online.length === 0 && <p className="mr-auto text-sm text-faint">{t`Gerade spielt niemand.`}</p>}
          <Whom server={server} value={whom} onChange={setTo} />
          <Button type="submit" look="solid" className="h-9" busy={give.isPending} disabled={server.online.length === 0}>
            {t`Geben`}
          </Button>
        </div>
      </Section>
    </form>
  )
}

const LENGTHS = [
  { value: '30', label: t`30 Sekunden` },
  { value: '120', label: t`2 Minuten` },
  { value: '600', label: t`10 Minuten` },
  { value: '3600', label: t`1 Stunde` },
  { value: '', label: t`Ohne Ende` },
]
const POWERS = ['I', 'II', 'III', 'IV', 'V', 'X'].map((label) => ({
  value: String({ I: 1, II: 2, III: 3, IV: 4, V: 5, X: 10 }[label]),
  label: t`Stufe ${label}`,
}))

function Effects({ server }: { server: ServerDetail }) {
  const [effect, setEffect] = useState('speed')
  const [seconds, setSeconds] = useState('120')
  const [level, setLevel] = useState('1')
  const [hidden, setHidden] = useState(false)
  const [to, setTo] = useState(ALL)
  const { words, nameOf } = useNames(server.id)
  const options = useMemo(() => {
    const found = sortedNames(words?.effect)
    return found.some(({ value }) => value === effect) ? found : [{ value: effect, label: nameOf('effect', effect) }, ...found]
  }, [words, effect])
  const whom = present(server, to)
  const put = useSend(
    (wanted: string | null) =>
      send('POST', `servers/${server.id}/master/effect`, {
        to: whom,
        effect: wanted,
        seconds: seconds ? Number(seconds) : null,
        level: Number(level),
        hidden,
      }),
    [],
  )
  const empty = server.online.length === 0
  return (
    <Section title={t`Effekte`}>
      <div className="flex flex-wrap items-center gap-3">
        <Combo value={effect} options={options} onChange={setEffect} className="w-56 max-sm:w-full" />
        <Select label={t`Stärke`} value={level} options={POWERS} onChange={setLevel} className="h-9 min-w-28" />
        <Select label={t`Dauer`} value={seconds} options={LENGTHS} onChange={setSeconds} className="h-9 min-w-32" />
        <span className="flex items-center gap-2 text-sm text-soft">
          <Switch label={t`Ohne Partikel`} checked={hidden} onChange={setHidden} />
          {t`Ohne Partikel`}
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3 pt-5">
        <Whom server={server} value={whom} onChange={setTo} />
        <Button
          className="h-9"
          disabled={empty || put.isPending}
          onClick={() => put.mutate(null, { onSuccess: () => notify(t`Effekte entfernt`), onError: complain })}
        >
          {t`Alle Effekte entfernen`}
        </Button>
        <Button
          className="h-9"
          busy={put.isPending}
          disabled={empty}
          onClick={() => put.mutate(effect, { onSuccess: () => notify(t`Effekt gegeben`, nameOf('effect', effect)), onError: complain })}
        >
          {t`Effekt geben`}
        </Button>
      </div>
    </Section>
  )
}

const WAITS = [
  { value: '0', label: t`Nur einmal` },
  { value: '1', label: t`Jede Stunde` },
  { value: '24', label: t`Jeden Tag` },
  { value: '168', label: t`Jede Woche` },
]
const freshKit = (kits: Kit[]): Kit => ({
  id: freshId(),
  name: kits.length === 0 ? t`Start¦Kit` : `Kit${kits.length + 1}`,
  items: [
    { item: 'stone_sword', count: 1, name: '', charms: [] },
    { item: 'stone_pickaxe', count: 1, name: '', charms: [] },
    { item: 'bread', count: 16, name: '', charms: [] },
    { item: 'torch', count: 32, name: '', charms: [] },
  ],
  open: true,
  first: kits.length === 0,
  wait: 0,
})

function HandOut({ server, kit }: { server: ServerDetail; kit: Kit }) {
  const [to, setTo] = useState(ALL)
  const whom = present(server, to)
  const give = useSend(() => send('POST', `servers/${server.id}/master/kits/${kit.id}`, { to: whom }), [])
  const empty = server.online.length === 0
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Whom server={server} value={whom} onChange={setTo} />
      <Button
        className="h-9"
        busy={give.isPending}
        disabled={empty}
        onClick={() => give.mutate(undefined, { onSuccess: () => notify(t`Kit gegeben`, kit.name), onError: complain })}
      >
        {t`Geben`}
      </Button>
    </span>
  )
}

function Kits({ server }: { server: ServerDetail }) {
  const stored = settingsOf(server).kits
  const [draft, setDraft] = useState<Kit[] | null>(null)
  const save = useSettings(server)
  const { nameOf } = useNames(server.id)
  const problems = fieldsOf(save.error)
  const list = draft ?? stored
  const manage = may(server, 'settings')
  const set = (index: number, patch: Partial<Kit>) => setDraft(list.with(index, { ...list[index]!, ...patch }))
  if (!manage)
    return stored.length === 0 ? (
      <Empty title={t`Noch gibt es keine Kits`} />
    ) : (
      <ul className="border-t border-line">
        {stored.map((kit) => (
          <li key={kit.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-4 text-sm">
            <span className="grid min-w-0 gap-1.5">
              <span className="font-medium">{kit.name}</span>
              <GiftRow server={server.id} gifts={kit.items} nameOf={nameOf} />
            </span>
            <HandOut server={server} kit={kit} />
          </li>
        ))}
      </ul>
    )
  return (
    <>
      <p className="max-w-prose pb-5 text-sm text-soft">
        {t`Ein Kit ist ein Bündel aus Gegenständen. Du gibst es selbst, oder Spieler holen es sich im Chat ab, zum Beispiel mit !kit ${list[0]?.name ?? t`Start¦Kit`}.`}
      </p>
      <ul className={list.length > 0 ? 'border-t border-line' : undefined}>
        {list.map((kit, index) => {
          const area = `kits.${index}`
          return (
            <li key={kit.id} className="grid grid-cols-1 gap-5 border-b border-line py-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <Field label={t`Name`} error={problems[`${area}.name`] ?? null}>
                  {(id) => (
                    <Input
                      id={id}
                      value={kit.name}
                      maxLength={20}
                      onChange={(event) => set(index, { name: event.target.value })}
                      className="w-48"
                    />
                  )}
                </Field>
                <span className="flex flex-wrap items-center gap-2">
                  {stored.some(({ id }) => id === kit.id) && server.state === 'running' && <HandOut server={server} kit={kit} />}
                  <Button
                    look="quiet"
                    aria-label={t`Kit ${kit.name} löschen`}
                    icon={<Trash2 size={14} />}
                    onClick={() => setDraft(list.toSpliced(index, 1))}
                  />
                </span>
              </div>
              <GiftList
                server={server.id}
                gifts={kit.items}
                problems={(item, key) => problems[`${area}.items.${item}.${key}`]}
                onChange={(items) => set(index, { items })}
              />
              <div className="flex flex-wrap items-center gap-x-8 gap-y-3 text-sm">
                <label className="flex items-center gap-2.5">
                  <Switch label={t`Im Chat abholen`} checked={kit.open} onChange={(open) => set(index, { open })} />
                  {t`Im Chat abholen`}
                </label>
                {kit.open && (
                  <Select
                    label={t`Wie oft`}
                    value={String(kit.wait)}
                    options={
                      WAITS.some(({ value }) => value === String(kit.wait))
                        ? WAITS
                        : [...WAITS, { value: String(kit.wait), label: t`Alle ${kit.wait} Stunden` }]
                    }
                    onChange={(wait) => set(index, { wait: Number(wait) })}
                  />
                )}
                <label className="flex items-center gap-2.5">
                  <Switch label={t`Zum ersten Besuch schenken`} checked={kit.first} onChange={(first) => set(index, { first })} />
                  {t`Zum ersten Besuch schenken`}
                </label>
              </div>
            </li>
          )
        })}
      </ul>
      <Button className="mt-4" icon={<Plus size={14} />} onClick={() => setDraft([...list, freshKit(list)])}>
        {t`Kit hinzufügen`}
      </Button>
      <SaveBar
        open={draft !== null && JSON.stringify(draft) !== JSON.stringify(stored)}
        busy={save.isPending}
        onReset={() => {
          setDraft(null)
          save.reset()
        }}
        onSave={() =>
          save.mutate(
            { kits: list },
            {
              onSuccess: () => {
                setDraft((now) => (now === draft ? null : now))
                notify(t`Gespeichert`, t`Die Kits gelten sofort.`)
              },
              onError: complainOutsideFields,
            },
          )
        }
      />
    </>
  )
}

const TURNS = [
  { value: '10', label: t`10 Sekunden` },
  { value: '30', label: t`30 Sekunden` },
  { value: '60', label: t`1 Minute` },
  { value: '300', label: t`5 Minuten` },
]
const NOTHING = ''

function Preview({ server, scores }: { server: ServerDetail; scores: Scores }) {
  const tops = useApi<Record<ScoreKind, [name: string, value: number][]>>(`servers/${server.id}/master/scores`)
  const kind = scores.side[0]
  const rows = kind ? (tops.data?.[kind] ?? []) : []
  return (
    <div
      aria-label={t`So sehen es die Spieler`}
      className="game relative isolate h-72 overflow-hidden rounded-md border border-edge bg-black text-sm text-mc-f select-none"
    >
      <span aria-hidden="true" data-theme="blocks" data-shade="dark" className="absolute inset-0 -z-10">
        <Scene scene="night" block={3} moving={false} className="size-full" />
      </span>
      {scores.under && (
        <span className="absolute top-1/3 left-1/4 grid -translate-x-1/2 justify-items-center gap-0.5">
          <span className="bg-black/40 px-1.5">Emi</span>
          <span className="bg-black/40 px-1.5">
            {scores.under === 'health' ? (
              <>
                20 <span className="text-mc-c">♥</span>
              </>
            ) : (
              `7 ${say(SCORES.deaths.title)}`
            )}
          </span>
        </span>
      )}
      {kind && (
        <span className="absolute top-1/2 right-1 grid w-52 -translate-y-1/2 bg-black/45 px-1.5 pb-1">
          <span className="py-0.5 text-center font-bold text-mc-6">
            {say(scores.under === kind ? SCORES[kind].title : SCORES[kind].short)}
          </span>
          {rows.length > 0 ? (
            rows.slice(0, 10).map(([name, value]) => (
              <span key={name} className="flex justify-between gap-3">
                <span className="truncate">{name}</span>
                <span className="text-mc-c">{value}</span>
              </span>
            ))
          ) : (
            <span className="text-center text-mc-7">{t`Noch leer`}</span>
          )}
        </span>
      )}
    </div>
  )
}

function Board({ server }: { server: ServerDetail }) {
  const stored = settingsOf(server).scores
  const [draft, setDraft] = useState<Scores | null>(null)
  const save = useSettings(server)
  const scores = draft ?? stored
  const set = (patch: Partial<Scores>) => setDraft({ ...scores, ...patch })
  return (
    <>
      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-2">
        <div>
          <p className="pb-4 text-sm text-soft">
            {t`Zeigt Bestenlisten direkt im Spiel. Die Zahlen kommen aus der Statistik von Minecraft, die sich beim Speichern der Welt ändert.`}
          </p>
          <ul aria-label={t`Rechts im Bild`} className="border-t border-line">
            {SCORE_IDS.map((kind) => (
              <li key={kind} className="border-b border-line">
                <label className="flex cursor-pointer items-center gap-3 py-2.5 text-sm">
                  <Checkbox
                    label={say(SCORES[kind].title)}
                    checked={scores.side.includes(kind)}
                    onChange={(on) => set({ side: on ? [...scores.side, kind] : scores.side.filter((entry) => entry !== kind) })}
                  />
                  {say(SCORES[kind].title)}
                </label>
              </li>
            ))}
          </ul>
          <Setting
            title={t`Wechseln nach`}
            hint={t`Wenn du mehrere Listen gewählt hast. Wer Op ist, sieht dann bei jedem Wechsel eine graue Zeile im Chat.`}
          >
            {(id) => (
              <Select
                id={id}
                label={t`Wechseln nach`}
                value={String(scores.seconds)}
                options={TURNS}
                onChange={(seconds) => set({ seconds: Number(seconds) })}
              />
            )}
          </Setting>
          <Setting title={t`In der Liste mit Tab`} hint={t`Steht dort neben jedem Namen`}>
            {(id) => (
              <Select
                id={id}
                label={t`In der Liste mit Tab`}
                value={scores.tab ?? NOTHING}
                options={[
                  { value: NOTHING, label: t`Nichts` },
                  { value: 'health', label: t`Leben` },
                  ...SCORE_IDS.map((kind) => ({ value: kind, label: say(SCORES[kind].title) })),
                ]}
                onChange={(tab) => set({ tab: (tab || null) as Scores['tab'] })}
              />
            )}
          </Setting>
          <Setting title={t`Über dem Kopf`} hint={t`Steht unter dem Namen der Spieler`}>
            {(id) => (
              <Select
                id={id}
                label={t`Über dem Kopf`}
                value={scores.under ?? NOTHING}
                options={[
                  { value: NOTHING, label: t`Nichts` },
                  { value: 'health', label: t`Leben` },
                  { value: 'deaths', label: say(SCORES.deaths.title) },
                ]}
                onChange={(under) => set({ under: (under || null) as Scores['under'] })}
              />
            )}
          </Setting>
        </div>
        <Preview server={server} scores={scores} />
      </div>
      <SaveBar
        open={draft !== null && JSON.stringify(draft) !== JSON.stringify(stored)}
        busy={save.isPending}
        onReset={() => setDraft(null)}
        onSave={() =>
          save.mutate(
            { scores },
            {
              onSuccess: () => {
                setDraft((now) => (now === draft ? null : now))
                notify(t`Gespeichert`, t`Im Spiel erscheint es nach ein paar Sekunden.`)
              },
              onError: complain,
            },
          )
        }
      />
    </>
  )
}

export function MasterPage() {
  const [search, setFilters] = useFilters()
  const view = search.view ?? 'jetzt'
  return (
    <ServerPage title={t`Spielleitung`} area="players">
      {(server) => (
        <>
          <Tabs
            value={view}
            onChange={(next) => setFilters({ view: next === 'jetzt' ? '' : next })}
            tabs={[
              { value: 'jetzt', label: t`Jetzt¦Spielleitung` },
              { value: 'wettbewerbe', label: t`Wettbewerbe` },
              { value: 'kits', label: t`Kits`, count: settingsOf(server).kits.length },
              ...(may(server, 'settings') ? [{ value: 'tafel', label: t`Anzeigetafel` }] : []),
            ]}
          />
          <div className="pt-6">
            {view === 'wettbewerbe' ? (
              <ContestView server={server} />
            ) : view === 'kits' ? (
              <Kits server={server} />
            ) : view === 'tafel' && may(server, 'settings') ? (
              <Board server={server} />
            ) : (
              <>
                <Sky server={server} />
                {may(server, 'console') && (
                  <>
                    <Give server={server} />
                    <Effects server={server} />
                  </>
                )}
              </>
            )}
          </div>
        </>
      )}
    </ServerPage>
  )
}
