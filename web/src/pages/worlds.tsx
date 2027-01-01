import { Download, MoreHorizontal, Plus, Upload } from 'lucide-react'
import { useRef, useState, type SubmitEvent } from 'react'
import type { GameRule, GameRules, Hit, Job, NewWorld, ResourcePack, ServerDetail, TrimResult, World } from '@shared/types.ts'
import { has } from '../app/nav.ts'
import { useMe } from '../app/session.tsx'
import { isUp } from '../app/power.tsx'
import { ServerPage } from '../app/server.tsx'
import { useUploads } from '../app/uploads.ts'
import { fieldsOf, keepUpload, saveFile, send, useApi, useSend } from '../lib/api.ts'
import { ago, bytes, count, percent, plural } from '../lib/format.ts'
import { waitForJob } from '../lib/live.ts'
import { useFilters } from '../lib/search.ts'
import { say, t } from '../lib/i18n.ts'
import { Button, CopyButton, DropZone, Field, Input, SearchField, Segments, Select, Switch } from '../ui/controls.tsx'
import { Empty, Facts, Loaded, Notice, Section, Setting, Tabs } from '../ui/layout.tsx'
import { Meter, Progress, StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Menu, notify } from '../ui/overlay.tsx'
import { InstallDialog } from './content.tsx'
import { Market } from './market.tsx'

const TYPES: { value: NewWorld['type']; label: string }[] = [
  { value: 'normal', label: t`Normal` },
  { value: 'flat', label: t`Flach` },
  { value: 'large_biomes', label: t`Große Biome` },
  { value: 'amplified', label: t`Zerklüftet` },
]

function NewWorldDialog({ server, open, onClose }: { server: ServerDetail; open: boolean; onClose: () => void }) {
  const [draft, setDraft] = useState<NewWorld>({ name: '', seed: '', type: 'normal', hardcore: false, structures: true })
  const create = useSend(() => send('POST', `servers/${server.id}/worlds`, draft), [`servers/${server.id}/worlds`])
  const problems = fieldsOf(create.error)
  const change = (patch: Partial<NewWorld>) => setDraft((before) => ({ ...before, ...patch }))
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    create.mutate(undefined, {
      onSuccess: () => {
        onClose()
        notify(t`Neue Welt vorgemerkt`, t`Minecraft erzeugt sie beim nächsten Start.`)
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <Dialog open={open} onClose={onClose} title={t`Neue Welt`}>
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
        <Field label={t`Name`} error={problems.name} hint={t`So heißt auch der Ordner.`}>
          {(id) => (
            <Input
              id={id}
              value={draft.name}
              aria-invalid={Boolean(problems.name)}
              onChange={(event) => change({ name: event.target.value })}
            />
          )}
        </Field>
        <Field label={t`Seed`} hint={t`Leer lässt Minecraft würfeln.`}>
          {(id) => <Input id={id} value={draft.seed} className="font-mono" onChange={(event) => change({ seed: event.target.value })} />}
        </Field>
        <Field label={t`Art der Welt`}>
          {(id) => (
            <Select
              id={id}
              label={t`Art der Welt`}
              value={draft.type}
              options={TYPES}
              onChange={(type) => change({ type })}
              className="h-9"
            />
          )}
        </Field>
        <div className="grid gap-3 text-sm">
          <div className="flex items-center justify-between gap-4">
            {t`Dörfer und Bauwerke`}
            <Switch label={t`Dörfer und Bauwerke`} checked={draft.structures} onChange={(structures) => change({ structures })} />
          </div>
          <div className="flex items-center justify-between gap-4">
            {t`Hardcore`}
            <Switch label={t`Hardcore`} checked={draft.hardcore} onChange={(hardcore) => change({ hardcore })} />
          </div>
        </div>
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={create.isPending}>
            {t`Welt anlegen`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function ImportDialog({ server, open, onClose }: { server: ServerDetail; open: boolean; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [name, setName] = useState('')
  const [share, setShare] = useState<number | null>(null)
  const start = useSend(async () => {
    const upload = await keepUpload(`servers/${server.id}/uploads`, file!, setShare)
    return send<{ job: Job }>('POST', `servers/${server.id}/worlds/import`, { name, upload })
  }, [])
  const problems = fieldsOf(start.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    start.mutate(undefined, {
      onSuccess: () => {
        setFile(null)
        setName('')
        onClose()
      },
      onError: complainOutsideFields,
      onSettled: () => setShare(null),
    })
  }
  return (
    <Dialog open={open} onClose={onClose} title={t`Welt importieren`}>
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
        {file ? (
          <div className="flex items-center gap-3 text-sm">
            <span className="min-w-0 truncate font-medium">{file.name}</span>
            <span className="text-faint">{bytes(file.size)}</span>
          </div>
        ) : (
          <DropZone
            accept=".zip,.tar,.gz,.tgz,.zst"
            title={t`Archiv mit der Welt`}
            hint={t`ZIP oder TAR. Der Ordner darin darf beliebig heißen.`}
            onFiles={([first]) => {
              setFile(first ?? null)
              setName(
                (before) =>
                  before ||
                  (first?.name
                    .replace(/\.(?:zip|tar|tar\.gz|tgz|tar\.zst)$/i, '')
                    .replace(/[^\p{L}\p{N} ._-]/gu, '')
                    .slice(0, 40) ??
                    ''),
              )
            }}
          />
        )}
        <Field label={t`Name`} error={problems.name}>
          {(id) => <Input id={id} value={name} aria-invalid={Boolean(problems.name)} onChange={(event) => setName(event.target.value)} />}
        </Field>
        {share !== null && <Progress share={share} label={t`Hochladen`} />}
        <div className="flex items-center justify-end gap-4">
          {!file && <span className="text-sm text-faint">{t`Es fehlt noch das Archiv.`}</span>}
          <Button type="submit" look="solid" busy={start.isPending} disabled={!file}>
            {t`Importieren`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function TrimDialog({ server, world, onClose }: { server: ServerDetail; world: World | null; onClose: () => void }) {
  const [minutes, setMinutes] = useState('2')
  const [result, setResult] = useState<TrimResult | null>(null)
  const [busy, setBusy] = useState(false)
  const round = useRef(0)
  const run = async (really: boolean) => {
    const own = ++round.current
    setBusy(true)
    try {
      const { job } = await send<{ job: Job }>('POST', `servers/${server.id}/worlds/${encodeURIComponent(world!.name)}/trim`, {
        minutes: Number(minutes),
        really,
      })
      const done = await waitForJob(job.id)
      if (done.state === 'failed') throw new Error(say(done.error) || t`Das ist gescheitert`)
      if (really) {
        const saved = done.result as TrimResult
        notify(t`Welt verkleinert`, t`${bytes(saved.before - saved.after)} sind frei geworden.`)
        if (own === round.current) close()
      } else if (own === round.current) setResult(done.result as TrimResult)
    } catch (error) {
      complain(error as Error)
    } finally {
      if (own === round.current) setBusy(false)
    }
  }
  const close = () => {
    round.current++
    setBusy(false)
    setResult(null)
    onClose()
  }
  return (
    <Dialog open={world !== null} onClose={close} title={t`Welt verkleinern`}>
      <div className="grid grid-cols-1 gap-5">
        <p className="text-sm text-soft">
          {t`Wer weit fliegt, lässt tausende Chunks zurück, in denen nie jemand etwas gemacht hat. Sie verschwinden und entstehen beim nächsten Besuch neu, genau wie vorher.`}
        </p>
        <Field
          label={t`Chunks löschen, in denen Spieler kürzer waren als`}
          hint={t`Gezählt wird die ganze Zeit, die jemand in der Nähe war.`}
        >
          {(id) => (
            <span className="flex items-center gap-2.5 text-sm">
              <Input
                id={id}
                inputMode="numeric"
                value={minutes}
                onChange={(event) => {
                  setMinutes(event.target.value.replace(/\D/g, ''))
                  setResult(null)
                }}
                className="num w-20 text-right"
              />
              {t`Minuten`}
            </span>
          )}
        </Field>
        {result && (
          <>
            <Facts
              items={[
                [t`Untersucht`, plural(result.chunks, t`Chunk`, t`Chunks`)],
                [t`Davon unbenutzt`, t`${count(result.dropped)}, das sind ${percent(result.dropped / Math.max(1, result.chunks))}`],
                [t`Größe`, t`${bytes(result.before)}, danach ${bytes(result.after)}`],
              ]}
            />
            <Meter label={t`Bleibt übrig`} share={result.after / Math.max(1, result.before)} />
          </>
        )}
        {isUp(server) && result && <p className="text-sm text-wait">{t`Zum Verkleinern muss der Server aus sein.`}</p>}
        <div className="flex justify-end gap-2">
          <Button busy={busy && !result} onClick={() => void run(false)} disabled={busy || !minutes}>
            {t`Untersuchen`}
          </Button>
          {result && result.dropped > 0 && (
            <Button look="solid" busy={busy} disabled={isUp(server)} onClick={() => void run(true)}>
              {t`Verkleinern`}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  )
}

function DatapackList({ server, world }: { server: ServerDetail; world: World }) {
  const area = `servers/${server.id}/worlds`
  const base = `${area}/${encodeURIComponent(world.name)}/datapacks`
  const pack = useSend((input: { file: string; on: boolean }) => send('PUT', base, input), [area])
  const drop = useSend((file: string) => send('DELETE', `${base}/${encodeURIComponent(file)}`), [area])
  return (
    <ul>
      {world.datapacks.map((datapack) => (
        <li key={datapack.file} className="flex items-center gap-4 border-t border-line py-2.5 text-sm">
          <span className="min-w-0 flex-1">
            <span className="block truncate">{datapack.file}</span>
            {datapack.text && <span className="block truncate text-xs text-faint">{datapack.text}</span>}
          </span>
          <span className="num text-soft">{bytes(datapack.size)}</span>
          <Switch
            label={datapack.file}
            checked={datapack.enabled}
            disabled={!world.active || server.state !== 'running'}
            onChange={(on) => pack.mutate({ file: datapack.file, on }, { onError: complain })}
          />
          <Confirm
            trigger={<Button look="quiet">{t`Löschen`}</Button>}
            title={t`${datapack.file} löschen?`}
            text={t`Was das Paket in der Welt verändert hat, bleibt bestehen.`}
            action={t`Löschen`}
            onConfirm={() => drop.mutateAsync(datapack.file).then(() => undefined, complain)}
          />
        </li>
      ))}
    </ul>
  )
}

function PlayedDatapacks({ server }: { server: ServerDetail }) {
  const played = useApi<World[]>(`servers/${server.id}/worlds`).data?.find(({ active }) => active)
  if (!played || played.datapacks.length === 0) return null
  return (
    <div className="mb-8 border-b border-line">
      <DatapackList server={server} world={played} />
    </div>
  )
}

function WorldSection({ server, world, first, onTrim }: { server: ServerDetail; world: World; first: boolean; onTrim: () => void }) {
  const area = `servers/${server.id}/worlds`
  const base = `${area}/${encodeURIComponent(world.name)}`
  const [asked, setAsked] = useState<'remove' | string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(world.name)
  const use = useSend(() => send('POST', `${base}/use`), [area])
  const rename = useSend(() => send('PUT', base, { name }), [area])
  const remove = useSend(() => send<{ job: Job }>('DELETE', base), [])
  const clear = useSend((dimension: string) => send<{ job: Job }>('DELETE', `${base}/dimensions/${encodeURIComponent(dimension)}`), [])
  const made = world.version !== null || world.dimensions.length > 0
  const resettable = world.dimensions.filter(({ id }) => id !== 'minecraft:overworld')
  return (
    <Section
      first={first}
      title={world.name}
      note={world.active ? <StatusMark tone="ok" title={t`Wird gespielt`} /> : undefined}
      actions={
        <>
          {!world.active && (
            <Button
              busy={use.isPending}
              onClick={() =>
                use.mutate(undefined, {
                  onSuccess: () => notify(t`Welt gewechselt`, t`${world.name} lädt beim nächsten Start.`),
                  onError: complain,
                })
              }
            >
              {t`Diese spielen`}
            </Button>
          )}
          {made && (
            <Menu
              label={t`Aktionen für ${world.name}`}
              trigger={<Button look="quiet" icon={<MoreHorizontal size={16} />} />}
              items={[
                { label: t`Herunterladen`, icon: <Download size={14} />, onPick: () => saveFile(`${base}/export`) },
                { label: t`Umbenennen`, onPick: () => setRenaming(true), off: isUp(server) },
                { label: t`Verkleinern`, onPick: onTrim },
                ...(resettable.length > 0 ? [null] : []),
                ...resettable.map(({ id, title }) => ({ label: t`${title} zurücksetzen`, onPick: () => setAsked(id), off: isUp(server) })),
                null,
                { label: t`Löschen`, danger: true, onPick: () => setAsked('remove'), off: world.active && isUp(server) },
              ]}
            />
          )}
        </>
      }
    >
      {made ? (
        <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
          <Facts
            items={[
              [t`Größe`, bytes(world.size)],
              ...(world.version ? [['Minecraft', world.version] as [string, string]] : []),
              ...(world.playedAt ? [[t`Zuletzt gespielt`, ago(world.playedAt)] as [string, string]] : []),
              ...(world.days !== null ? [[t`Alter`, plural(world.days, t`Spieltag`, t`Spieltage`)] as [string, string]] : []),
              ...(world.seed
                ? [
                    [
                      t`Seed`,
                      <span key="seed" className="flex items-center gap-1">
                        <span className="font-mono text-xs break-all">{world.seed}</span>
                        <CopyButton text={world.seed} label={t`Seed kopieren`} className="size-6" />
                      </span>,
                    ] as [string, React.ReactNode],
                  ]
                : []),
              ...(world.hardcore ? [[t`Hardcore`, t`An`] as [string, string]] : []),
            ]}
          />
          <ul className="grid content-start gap-3 text-sm">
            {world.dimensions.map((dimension) => (
              <li key={dimension.id}>
                <div className="flex justify-between gap-4">
                  <span className="min-w-0 truncate">{say(dimension.title)}</span>
                  <span className="num text-soft">{bytes(dimension.size)}</span>
                </div>
                <Meter label={say(dimension.title)} share={dimension.size / Math.max(1, world.size)} className="mt-1.5" />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-soft">
          {world.seed
            ? t`Diese Welt entsteht beim nächsten Start mit dem Seed ${world.seed}.`
            : t`Diese Welt entsteht beim nächsten Start.`}
        </p>
      )}
      {world.datapacks.length > 0 && (
        <div className="pt-6">
          <h3 className="pb-2 text-sm font-medium">{t`Datenpakete`}</h3>
          <DatapackList server={server} world={world} />
        </div>
      )}
      <Confirm
        asked={asked !== null}
        onClose={() => setAsked(null)}
        title={
          asked === 'remove'
            ? t`${world.name} löschen?`
            : t`${world.dimensions.find(({ id }) => id === asked)?.title ?? t`Dimension`} zurücksetzen?`
        }
        text={
          asked === 'remove'
            ? t`Die Welt verschwindet mit allem, was darin gebaut wurde. In deinen Backups bleibt sie.`
            : t`Alles, was dort gebaut wurde, verschwindet, und Minecraft erzeugt sie neu. Vorher entsteht ein Backup.`
        }
        action={asked === 'remove' ? t`Löschen` : t`Zurücksetzen`}
        onConfirm={() => (asked === 'remove' ? remove.mutateAsync() : clear.mutateAsync(asked!)).then(() => undefined, complain)}
      />
      <Dialog open={renaming} onClose={() => setRenaming(false)} title={t`Welt umbenennen`}>
        <form
          className="grid grid-cols-1 gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            rename.mutate(undefined, { onSuccess: () => setRenaming(false), onError: complain })
          }}
        >
          <Field label={t`Name`}>{(id) => <Input id={id} value={name} onChange={(event) => setName(event.target.value)} />}</Field>
          <div className="flex justify-end">
            <Button type="submit" look="solid" busy={rename.isPending}>
              {t`Umbenennen`}
            </Button>
          </div>
        </form>
      </Dialog>
    </Section>
  )
}

const RULES: Record<string, string> = {
  keep_inventory: t`Inventar nach dem Tod behalten`,
  advance_time: t`Tag und Nacht wechseln`,
  do_daylight_cycle: t`Tag und Nacht wechseln`,
  advance_weather: t`Wetter ändert sich`,
  do_weather_cycle: t`Wetter ändert sich`,
  mob_griefing: t`Kreaturen dürfen Blöcke verändern`,
  spawn_mobs: t`Kreaturen erscheinen`,
  do_mob_spawning: t`Kreaturen erscheinen`,
  spawn_monsters: t`Monster erscheinen`,
  spawn_phantoms: t`Phantome erscheinen`,
  do_insomnia: t`Phantome erscheinen`,
  natural_health_regeneration: t`Leben erholt sich von selbst`,
  natural_regeneration: t`Leben erholt sich von selbst`,
  fall_damage: t`Fallschaden`,
  fire_damage: t`Feuerschaden`,
  drowning_damage: t`Ertrinken`,
  pvp: t`Spieler gegen Spieler`,
  show_death_messages: t`Tode im Chat melden`,
  show_advancement_messages: t`Fortschritte im Chat melden`,
  announce_advancements: t`Fortschritte im Chat melden`,
  players_sleeping_percentage: t`So viel Prozent müssen schlafen`,
  random_tick_speed: t`Tempo, mit dem Pflanzen wachsen`,
  immediate_respawn: t`Ohne Bildschirm wieder einsteigen`,
  do_immediate_respawn: t`Ohne Bildschirm wieder einsteigen`,
  send_command_feedback: t`Antworten auf Befehle zeigen`,
  command_blocks_work: t`Befehlsblöcke arbeiten`,
}
const UNKNOWN = [
  { value: 'true', label: t`An` },
  { value: 'false', label: t`Aus` },
]
const snake = (name: string) =>
  name
    .replace(/^minecraft:/, '')
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()

function RuleRow({ server, rule }: { server: ServerDetail; rule: GameRule }) {
  const [draft, setDraft] = useState<string | null>(null)
  const change = useSend(
    (value: string) => send('PUT', `servers/${server.id}/rules`, { name: rule.name, value }),
    [`servers/${server.id}/rules`],
  )
  const title = RULES[snake(rule.name)]
  const plain = rule.name.replace(/^minecraft:/, '')
  const off = server.state !== 'running'
  const save = (value: string) => change.mutate(value, { onSuccess: () => setDraft(null), onError: complain })
  return (
    <Setting title={title ?? plain} hint={title ? <span className="font-mono">{plain}</span> : undefined}>
      {(id) =>
        rule.kind === 'bool' && rule.value === null ? (
          <Segments label={title ?? rule.name} value="" options={UNKNOWN} onChange={(value) => !off && save(value)} />
        ) : rule.kind === 'bool' ? (
          <Switch
            label={title ?? rule.name}
            checked={rule.value === 'true'}
            disabled={off || change.isPending}
            onChange={(on) => save(String(on))}
          />
        ) : (
          <span className="flex items-center gap-2">
            {draft !== null && draft !== rule.value && (
              <Button busy={change.isPending} onClick={() => save(draft)}>
                {t`Setzen`}
              </Button>
            )}
            <Input
              id={id}
              inputMode="numeric"
              disabled={off}
              value={draft ?? rule.value ?? ''}
              placeholder="?"
              onChange={(event) => setDraft(event.target.value)}
              className="num w-24 text-right"
            />
          </span>
        )
      }
    </Setting>
  )
}

function Rules({ server }: { server: ServerDetail }) {
  const [text, setText] = useState('')
  const rules = useApi<GameRules>(`servers/${server.id}/rules`)
  return (
    <Loaded query={rules}>
      {(data) => {
        const wanted = text.toLowerCase()
        const rows = data.rules.filter(({ name }) => `${name} ${RULES[snake(name)] ?? ''}`.toLowerCase().includes(wanted))
        const sorted = [...rows.filter(({ name }) => RULES[snake(name)]), ...rows.filter(({ name }) => !RULES[snake(name)])]
        if (data.rules.length === 0)
          return <Empty title={t`Noch keine Spielregeln`}>{t`Sie stehen in der Welt, und die entsteht beim ersten Start.`}</Empty>
        return (
          <>
            {server.state !== 'running' && (
              <Notice tone="off" title={t`Zum Ändern muss der Server laufen`}>
                {t`Minecraft nimmt Spielregeln nur als Befehl entgegen.`}
              </Notice>
            )}
            <SearchField value={text} onChange={setText} placeholder={t`Spielregel suchen`} className="mb-3 w-full sm:w-72" />
            <div className="grid gap-x-12 xl:grid-cols-2">
              {sorted.map((rule) => (
                <RuleRow key={rule.name} server={server} rule={rule} />
              ))}
            </div>
          </>
        )
      }}
    </Loaded>
  )
}

function Resources({ server }: { server: ServerDetail }) {
  const area = `servers/${server.id}/resourcepack`
  const pack = useApi<ResourcePack | null>(area)
  const uploads = useUploads(
    () => `${area}/upload?base=${encodeURIComponent(location.origin)}`,
    () => void pack.refetch(),
  )
  const remove = useSend(() => send('DELETE', area), [area])
  return (
    <Section
      first
      title={t`Ressourcenpaket`}
      note={t`Texturen und Klänge, die Spieler beim Beitreten laden`}
      actions={
        pack.data && (
          <Button busy={remove.isPending} onClick={() => remove.mutate(undefined, { onError: complain })}>
            {t`Entfernen`}
          </Button>
        )
      }
    >
      {uploads.state ? (
        <Progress share={uploads.state.share} label={t`Hochladen`} />
      ) : pack.data ? (
        <>
          <Facts
            items={[
              [t`Größe`, bytes(pack.data.size)],
              [
                t`Adresse`,
                <span key="url" className="flex items-center gap-1">
                  <span className="font-mono text-xs break-all">{pack.data.url}</span>
                  <CopyButton text={pack.data.url} />
                </span>,
              ],
            ]}
          />
          <p className="max-w-prose pt-4 text-xs text-faint">
            {t`Deine Spieler laden es von dieser Adresse. Sie muss auch von außen erreichbar sein. Es gilt nach einem Neustart.`}
          </p>
        </>
      ) : (
        <DropZone
          title={t`Ressourcenpaket hochladen`}
          hint={t`Zieh ein ZIP hierher. Headland stellt es bereit und trägt es beim Server ein.`}
          accept=".zip"
          onFiles={(files) => void uploads.start(files.slice(0, 1))}
        />
      )}
    </Section>
  )
}

export function WorldsPage() {
  const me = useMe()
  const [search, setFilters] = useFilters()
  const [open, setOpen] = useState<'new' | 'import' | null>(null)
  const [trim, setTrim] = useState<World | null>(null)
  const [hit, setHit] = useState<Hit | null>(null)
  const view = search.view ?? 'liste'
  return (
    <ServerPage
      area="worlds"
      title={t`Welten`}
      actions={(server) => (
        <>
          {isUp(server) && <span className="text-sm text-faint">{t`Für eine neue Welt muss der Server aus sein.`}</span>}
          <Button icon={<Upload size={14} />} onClick={() => setOpen('import')}>
            {t`Importieren`}
          </Button>
          <Button look="solid" icon={<Plus size={14} />} onClick={() => setOpen('new')} disabled={isUp(server)}>
            {t`Neue Welt`}
          </Button>
        </>
      )}
    >
      {(server) => (
        <>
          <Tabs
            value={view}
            onChange={(next) => setFilters({ view: next === 'liste' ? '' : next, q: '', page: '' })}
            tabs={[
              { value: 'liste', label: t`Welten` },
              { value: 'regeln', label: t`Spielregeln` },
              { value: 'pakete', label: t`Pakete` },
            ]}
          />
          <div className="pt-6">
            {view === 'regeln' ? (
              <Rules server={server} />
            ) : view === 'pakete' ? (
              <>
                <Resources server={server} />
                <Section title={t`Datenpakete`}>
                  <PlayedDatapacks server={server} />
                  <Market
                    kind="datapack"
                    admin={has(me, 'settings')}
                    software={null}
                    version={server.version}
                    action={(found) => <Button onClick={() => setHit(found)}>{t`Installieren`}</Button>}
                  />
                </Section>
              </>
            ) : (
              <WorldList server={server} onTrim={setTrim} />
            )}
          </div>
          <NewWorldDialog server={server} open={open === 'new'} onClose={() => setOpen(null)} />
          <ImportDialog server={server} open={open === 'import'} onClose={() => setOpen(null)} />
          <TrimDialog server={server} world={trim} onClose={() => setTrim(null)} />
          <InstallDialog hit={hit} server={server} target="datapacks" onClose={() => setHit(null)} />
        </>
      )}
    </ServerPage>
  )
}

function WorldList({ server, onTrim }: { server: ServerDetail; onTrim: (world: World) => void }) {
  const worlds = useApi<World[]>(`servers/${server.id}/worlds`)
  return (
    <Loaded query={worlds}>
      {(list) => (
        <div>
          {list.map((world, index) => (
            <WorldSection key={world.name} first={index === 0} server={server} world={world} onTrim={() => onTrim(world)} />
          ))}
        </div>
      )}
    </Loaded>
  )
}
