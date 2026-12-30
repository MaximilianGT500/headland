import { useNavigate } from '@tanstack/react-router'
import { useEffect, useState, type SubmitEvent, type ReactNode } from 'react'
import { SOFTWARE, SOFTWARE_INFO, type Software } from '@shared/software.ts'
import type { Quota } from '@shared/rights.ts'
import type { GameVersion, Host, LoaderVersion, NewServer, PackPreview, Source, Template } from '@shared/types.ts'
import { has } from '../app/nav.ts'
import { Homeless } from '../app/machines.tsx'
import { MAIN, placeOptions, useHomeless, useMain, useNodes } from '../app/nodes.ts'
import { Creators, useMe } from '../app/session.tsx'
import { fieldsOf, keepUpload, send, useApi, useAsk, useSend } from '../lib/api.ts'
import { bytes, count, gigabytes, plural } from '../lib/format.ts'
import { useFilters } from '../lib/search.ts'
import { rich, say, t } from '../lib/i18n.ts'
import { SOFTWARE_NAME } from '../lib/words.ts'
import { Button, Checkbox, DropZone, Field, Input, Select, Switch } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Facts, Loaded, Page, Section, Setting, Tabs } from '../ui/layout.tsx'
import { Progress } from '../ui/marks.tsx'
import { complainOutsideFields } from '../ui/overlay.tsx'
import { BlockedMods } from './modpacks.tsx'
import { holds } from './templates.tsx'

type Way = 'neu' | 'vorlage' | 'pack' | 'import'

const WAYS: { value: Way; label: string }[] = [
  { value: 'neu', label: t`Neuer Server` },
  { value: 'vorlage', label: t`Vorlage` },
  { value: 'pack', label: t`Modpack` },
  { value: 'import', label: t`Importieren` },
]
const SIZES = [2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64]

const AUTO = 'auto'

export const memoryOptions = (host: Host | undefined, chosen: number) => {
  const most = host ? host.memory / 1024 ** 3 : 64
  const sizes = [...new Set([...SIZES.filter((size) => size <= most), chosen / 1024])].sort((a, b) => a - b)
  return sizes.map((size) => ({ value: String(size * 1024), label: gigabytes(size * 1024) }))
}

export function SoftwarePicker({
  value,
  onChange,
  options = SOFTWARE,
}: {
  value: Software
  onChange: (software: Software) => void
  options?: readonly Software[]
}) {
  return (
    <div role="radiogroup" aria-label={t`Software`} className="grid gap-x-10 sm:grid-cols-2 xl:grid-cols-3">
      {options.map((software) => {
        const { title, hint } = SOFTWARE_INFO[software]
        const active = software === value
        return (
          <label
            key={software}
            className="flex cursor-pointer items-center gap-3 border-b border-line py-3 text-sm has-focus-visible:outline-2 has-focus-visible:outline-ink"
          >
            <input type="radio" name="software" checked={active} onChange={() => onChange(software)} className="sr-only" />
            <span
              className={cx(
                'flex size-4 shrink-0 items-center justify-center rounded-full border',
                active ? 'border-bright' : 'border-edge',
              )}
            >
              {active && <span className="size-2 rounded-full bg-bright" />}
            </span>
            <span className={cx('font-medium', !active && 'text-soft')}>{say(title)}</span>
            <span className="ml-auto text-right text-xs text-faint">{say(hint)}</span>
          </label>
        )
      })}
    </div>
  )
}

export function VersionFields({
  software,
  version,
  loader,
  onVersion,
  onLoader,
}: {
  software: Software
  version: string
  loader: string
  onVersion: (version: string) => void
  onLoader: (loader: string) => void
}) {
  const [early, setEarly] = useState(false)
  const info = SOFTWARE_INFO[software]
  const versions = useApi<GameVersion[]>(`catalog/${software}/versions`, {}, software !== 'custom')
  const loaders = useApi<LoaderVersion[]>(`catalog/${software}/loaders`, { version }, info.hasLoader && version !== '')
  const shown = (versions.data ?? []).filter(({ id, stable }) => stable || early || id === version)
  const newest = shown[0]?.id
  const known = versions.data?.some(({ id }) => id === version)
  useEffect(() => {
    if (newest && !versions.isPlaceholderData && !known) onVersion(newest)
  }, [newest, known, versions.isPlaceholderData, onVersion])
  if (software === 'custom') return null
  return (
    <Loaded query={versions}>
      {(list) => (
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <Field label={info.proxy ? t`Version` : 'Minecraft'}>
            {(id) => (
              <Select
                id={id}
                label={t`Version`}
                value={version}
                options={shown.map(({ id }, index) => ({ value: id, label: index === 0 && !early ? t`${id}, neueste` : id }))}
                onChange={onVersion}
                className="h-9 min-w-44"
              />
            )}
          </Field>
          {info.hasLoader && (
            <Field label={SOFTWARE_NAME[software]}>
              {(id) => (
                <Select
                  id={id}
                  label={SOFTWARE_NAME[software]}
                  value={loader}
                  options={[
                    { value: '', label: t`Automatisch` },
                    ...(loaders.data ?? [])
                      .filter(({ stable }) => stable || early)
                      .slice(0, 60)
                      .map(({ id, note }) => ({ value: id, label: note ? `${id}, ${say(note).toLowerCase()}` : id })),
                  ]}
                  onChange={onLoader}
                  className="h-9 min-w-44"
                />
              )}
            </Field>
          )}
          {list.some(({ stable }) => !stable) && (
            <div className="flex h-9 items-center gap-2.5 text-sm text-soft">
              <Switch label={t`Vorabversionen zeigen`} checked={early} onChange={setEarly} />
              {t`Vorabversionen zeigen`}
            </div>
          )}
        </div>
      )}
    </Loaded>
  )
}

function PackPart({
  source,
  project,
  release,
  onReady,
}: {
  source: Source
  project: string
  release: string
  onReady: (pack: PackPreview) => void
}) {
  const preview = useAsk<PackPreview>('packs/preview', { source, project, release })
  const { data } = preview
  useEffect(() => {
    if (data) onReady(data)
  }, [data, onReady])
  return (
    <Loaded query={preview}>
      {(pack) => (
        <>
          <Facts
            items={[
              [t`Modpack`, `${pack.title} ${pack.number}`],
              ['Minecraft', pack.version],
              [t`Loader`, `${SOFTWARE_NAME[pack.software]} ${pack.loader ?? ''}`],
              [t`Mods`, t`${count(pack.mods)}, zusammen ${bytes(pack.size)}`],
              [t`Weggelassen`, pack.skipped > 0 ? plural(pack.skipped, t`Mod nur für den Client`, t`Mods nur für den Client`) : t`Nichts`],
            ]}
          />
          <div className="mt-4">
            <BlockedMods blocked={pack.blocked} />
          </div>
        </>
      )}
    </Loaded>
  )
}

function TemplatePicker({ list, value, onPick }: { list: Template[]; value: string; onPick: (template: Template) => void }) {
  const picked = list.find(({ id }) => id === value)
  if (list.length === 0)
    return (
      <Empty
        title={t`Noch keine Vorlage`}
      >{t`Öffne einen Server und nimm im Menü „Als Vorlage speichern“. Welten und Spielerdaten bleiben dabei außen vor.`}</Empty>
    )
  return (
    <>
      <div role="radiogroup" aria-label={t`Vorlage`} className="grid gap-x-10 lg:grid-cols-2">
        {list.map((template) => {
          const active = template.id === value
          return (
            <label
              key={template.id}
              className="flex cursor-pointer items-center gap-3 border-b border-line py-3 text-sm has-focus-visible:outline-2 has-focus-visible:outline-ink"
            >
              <input type="radio" name="vorlage" checked={active} onChange={() => onPick(template)} className="sr-only" />
              <span
                className={cx(
                  'flex size-4 shrink-0 items-center justify-center rounded-full border',
                  active ? 'border-bright' : 'border-edge',
                )}
              >
                {active && <span className="size-2 rounded-full bg-bright" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cx('block truncate font-medium', !active && 'text-soft')}>{template.name}</span>
                {template.text && <span className="block truncate text-xs text-faint">{template.text}</span>}
              </span>
              <span className="shrink-0 text-right text-xs text-faint">{SOFTWARE_NAME[template.software]}</span>
            </label>
          )
        })}
      </div>
      {picked && <Facts items={holds(picked).slice(1)} className="mt-6" />}
    </>
  )
}

function Upload({
  accept,
  title,
  hint,
  file,
  onFile,
}: {
  accept: string
  title: string
  hint: string
  file: File | null
  onFile: (file: File | null) => void
}) {
  if (!file) return <DropZone accept={accept} title={title} hint={hint} onFiles={([first]) => onFile(first ?? null)} />
  return (
    <div className="flex items-center gap-4 text-sm">
      <span className="min-w-0 truncate font-medium">{file.name}</span>
      <span className="text-faint">{bytes(file.size)}</span>
      <Button look="quiet" onClick={() => onFile(null)}>
        {t`Andere Datei`}
      </Button>
    </div>
  )
}

function Create() {
  const navigate = useNavigate()
  const [search, setFilters] = useFilters()
  const way = (search.view ?? 'neu') as Way
  const nodes = useNodes()
  const free = has(useMe(), 'create')
  const main = useMain()
  const homeless = useHomeless()
  const [picked, setNode] = useState<string | null>(null)
  const node = picked ?? (free && !main.data?.alone ? MAIN : AUTO)
  const auto = node === AUTO
  const [memory, setMemory] = useState(free ? 4096 : 2048)
  const place = useApi<{ node: string | null }>('place', { memory }, auto && !homeless)
  const at = auto ? (place.data?.node ?? '') : node === MAIN ? '' : node
  const host = useApi<Host & { port: number | null }>('host', { node: at })
  const quota = useApi<{ quota: Quota | null; used: Quota }>('quota', {}, !free).data
  const spare = quota?.quota ? Math.max(0, quota.quota.memory - quota.used.memory) : null
  const [name, setName] = useState('')
  const [software, setSoftware] = useState<Software>('paper')
  const [version, setVersion] = useState('')
  const [loader, setLoader] = useState('')
  const [port, setPort] = useState('')
  const [seed, setSeed] = useState('')
  const [whitelist, setWhitelist] = useState(false)
  const [start, setStart] = useState(true)
  const [eula, setEula] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [share, setShare] = useState<number | null>(null)
  const [pack, setPack] = useState<PackPreview | null>(null)
  const [takePack] = useState(() => (found: PackPreview) => {
    setPack(found)
    setName((before) => before || found.title.slice(0, 60))
    setMemory((before) => Math.max(before, found.mods > 150 ? 8192 : found.mods > 60 ? 6144 : 4096))
  })
  const [pickVersion] = useState(() => (next: string) => {
    setVersion(next)
    setLoader('')
  })
  const chosen =
    way === 'pack' && search.source && search.pack && search.release
      ? { source: search.source as Source, project: search.pack, release: search.release }
      : null
  const info = SOFTWARE_INFO[software]
  const isNew = way === 'neu' || way === 'vorlage'
  const templates = useApi<Template[]>('templates')
  const template = way === 'vorlage' ? templates.data?.find(({ id }) => id === search.template) : undefined
  const [pickTemplate] = useState(() => (next: Template) => {
    setSoftware(next.software)
    setVersion(next.version ?? '')
    setLoader('')
    setMemory(next.memory)
    setName((before) => before || next.name)
  })
  useEffect(() => {
    if (template) pickTemplate(template)
  }, [template, pickTemplate])

  const create = useSend(async () => {
    const upload =
      file && (!isNew || software === 'custom') ? await keepUpload(at ? `uploads?node=${at}` : 'uploads', file, setShare) : undefined
    setShare(null)
    const wish: NewServer = {
      node: auto && !upload ? AUTO : at || null,
      name,
      software: way === 'pack' ? (pack?.software ?? 'fabric') : way === 'import' ? 'custom' : software,
      version: isNew ? version : (pack?.version ?? ''),
      memory,
      port: Number(port || host.data?.port || 25565),
      eula: eula || (isNew && info.proxy),
      start,
      whitelist: isNew && info.proxy ? false : whitelist,
      ...(isNew && loader ? { loader } : {}),
      ...(isNew && seed ? { seed } : {}),
      ...(template ? { template: template.id } : {}),
      ...(chosen ? { pack: chosen } : {}),
      ...(upload ? { upload } : {}),
      ...(way === 'import' ? { import: true } : {}),
    }
    return send<{ id: string }>('POST', 'servers', wish)
  }, ['servers', 'overview', 'host'])
  const problems = fieldsOf(create.error)
  const lacksFile =
    (way === 'vorlage' && !template) ||
    (way === 'import' && !file) ||
    (way === 'pack' && !chosen && !file) ||
    (isNew && software === 'custom' && !file)

  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    create.mutate(undefined, {
      onSuccess: ({ id }) => void navigate({ to: `/server/${id}` }),
      onError: (error) => {
        setShare(null)
        complainOutsideFields(error)
      },
    })
  }
  const left = host.data ? host.data.memory - host.data.reserved : null
  const row = (title: string, hint: ReactNode, control: (id: string) => ReactNode, error?: string) => (
    <Setting title={title} hint={hint} error={error}>
      {control}
    </Setting>
  )

  if (homeless)
    return (
      <Page title={t`Server anlegen`} back={{ to: '/server', label: t`Server¦mehrere` }}>
        <Homeless />
      </Page>
    )
  return (
    <Page title={t`Server anlegen`} back={{ to: '/server', label: t`Server¦mehrere` }}>
      <form onSubmit={submit} noValidate>
        <Tabs
          value={way}
          tabs={WAYS}
          onChange={(view) => {
            setFilters({ view: view === 'neu' ? '' : view, template: '' })
            setFile(null)
            if (view === 'neu') {
              setSoftware('paper')
              setVersion('')
            }
          }}
        />
        <div className="pt-8">
          {way === 'neu' && (
            <>
              <Section title={t`Software`} first>
                <SoftwarePicker
                  value={software}
                  onChange={(next) => {
                    setSoftware(next)
                    setLoader('')
                  }}
                />
              </Section>
              <Section title={software === 'custom' ? t`Datei` : t`Version`}>
                {software === 'custom' ? (
                  <Upload
                    accept=".jar"
                    title={t`Deine server.jar`}
                    hint={t`Headland liest daraus die Version und das nötige Java.`}
                    file={file}
                    onFile={setFile}
                  />
                ) : (
                  <VersionFields software={software} version={version} loader={loader} onVersion={pickVersion} onLoader={setLoader} />
                )}
              </Section>
            </>
          )}
          {way === 'vorlage' && (
            <>
              <Section title={t`Vorlage`} first>
                <Loaded query={templates}>
                  {(list) => <TemplatePicker list={list} value={template?.id ?? ''} onPick={({ id }) => setFilters({ template: id })} />}
                </Loaded>
              </Section>
              {template && (
                <Section title={t`Version`}>
                  <VersionFields software={software} version={version} loader={loader} onVersion={pickVersion} onLoader={setLoader} />
                </Section>
              )}
            </>
          )}
          {way === 'pack' && (
            <Section
              title={t`Modpack`}
              first
              actions={chosen && <Button onClick={() => void navigate({ to: '/modpacks' })}>{t`Anderes aussuchen`}</Button>}
            >
              {chosen ? (
                <PackPart {...chosen} onReady={takePack} />
              ) : (
                <div className="grid gap-4">
                  <div>
                    <Button onClick={() => void navigate({ to: '/modpacks' })}>{t`Im Katalog aussuchen`}</Button>
                  </div>
                  <Upload
                    accept=".mrpack,.zip"
                    title={t`Oder eine Datei hochladen`}
                    hint=".mrpack von Modrinth oder die ZIP-Datei von CurseForge"
                    file={file}
                    onFile={setFile}
                  />
                </div>
              )}
            </Section>
          )}
          {way === 'import' && (
            <Section title={t`Archiv`} first>
              <Upload
                accept=".zip,.tar,.gz,.tgz,.zst"
                title={t`Der ganze Serverordner als Archiv`}
                hint={t`ZIP oder TAR, auch ein Backup aus Pterodactyl. Software und Version erkennt Headland selbst.`}
                file={file}
                onFile={setFile}
              />
            </Section>
          )}
          <Section title={t`Server`}>
            {(nodes.data ?? []).length > 0 &&
              row(
                t`Node`,
                auto
                  ? t`Headland nimmt den Rechner, auf dem am meisten Arbeitsspeicher frei ist.`
                  : t`Auf diesem Rechner läuft der Server. Umziehen kann er später jederzeit.`,
                () => (
                  <Select
                    label={t`Node`}
                    value={node}
                    options={[{ value: AUTO, label: t`Automatisch` }, ...placeOptions(nodes.data!, main.data)]}
                    onChange={setNode}
                    className="h-9"
                  />
                ),
              )}
            {row(
              t`Name`,
              undefined,
              (id) => (
                <Input
                  id={id}
                  value={name}
                  aria-invalid={Boolean(problems.name)}
                  onChange={(event) => setName(event.target.value)}
                  className="w-44 sm:w-72"
                />
              ),
              problems.name,
            )}
            {row(
              t`Arbeitsspeicher`,
              spare !== null
                ? t`Von deinem Kontingent sind noch ${gigabytes(spare)} frei.`
                : left === null
                  ? t`So viel darf der Server höchstens belegen.`
                  : t`Mehr belegt der Server nie. Frei zu vergeben sind noch ${bytes(Math.max(0, left))} von ${bytes(host.data!.memory)}.`,
              () => (
                <Select
                  label={t`Arbeitsspeicher`}
                  value={String(memory)}
                  options={memoryOptions(host.data, memory).filter(({ value }) => spare === null || Number(value) <= Math.max(spare, 1024))}
                  onChange={(next) => setMemory(Number(next))}
                  className="h-9 min-w-28"
                />
              ),
              problems.memory,
            )}
            {!auto &&
              row(
                t`Port`,
                t`Mit 25565 brauchen Spieler nur die Adresse, sonst hängen sie den Port an.`,
                (id) => (
                  <Input
                    id={id}
                    inputMode="numeric"
                    value={port}
                    placeholder={String(host.data?.port ?? 25565)}
                    aria-invalid={Boolean(problems.port)}
                    onChange={(event) => setPort(event.target.value)}
                    className="num w-28 text-right"
                  />
                ),
                problems.port,
              )}
            {!(isNew && info.proxy) &&
              way !== 'import' &&
              row(t`Whitelist`, t`Nur wen du einträgst, kommt rein.`, () => (
                <Switch label={t`Whitelist`} checked={whitelist} onChange={setWhitelist} />
              ))}
            {isNew &&
              !info.proxy &&
              row(t`Seed`, t`Leer lässt Minecraft würfeln.`, (id) => (
                <Input id={id} value={seed} onChange={(event) => setSeed(event.target.value)} className="w-44 font-mono sm:w-72" />
              ))}
            {row(t`Danach starten`, undefined, () => (
              <Switch label={t`Danach starten`} checked={start} onChange={setStart} />
            ))}
          </Section>
          <div className="flex flex-wrap items-center gap-x-8 gap-y-4 border-t border-line pt-5">
            {!(isNew && info.proxy) && (
              <div className="flex min-w-0 flex-1 basis-72 items-start gap-3 text-sm">
                <span className="mt-0.5">
                  <Checkbox label={t`EULA bestätigen`} checked={eula} onChange={setEula} />
                </span>
                <span>
                  {rich(t`Ich habe die <0>EULA von Minecraft</0> gelesen und bin einverstanden.`, [
                    <a href="https://aka.ms/MinecraftEULA" target="_blank" rel="noreferrer" className="underline underline-offset-4" />,
                  ])}
                  {problems.eula && <span className="block text-xs text-fail">{problems.eula}</span>}
                </span>
              </div>
            )}
            <div className="ml-auto flex items-center gap-4">
              {share !== null && (
                <span className="w-32">
                  <Progress share={share} label={t`Hochladen`} />
                </span>
              )}
              {lacksFile && (
                <span className="text-sm text-faint">
                  {way === 'vorlage' ? t`Wähl erst eine Vorlage` : way === 'pack' ? t`Wähl erst ein Modpack` : t`Es fehlt noch die Datei`}
                </span>
              )}
              <Button type="submit" look="solid" busy={create.isPending} disabled={lacksFile}>
                {t`Server anlegen`}
              </Button>
            </div>
          </div>
        </div>
      </form>
    </Page>
  )
}

export const CreatePage = () => (
  <Creators title={t`Server anlegen`}>
    <Create />
  </Creators>
)
