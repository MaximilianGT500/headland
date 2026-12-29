import { ExternalLink, FileUp, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { may } from '@shared/rights.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import {
  SOURCE_TITLE,
  type ConfigFile,
  type ContentFile,
  type ContentState,
  type Hit,
  type InstallPreview,
  type Job,
  type PackUpdate,
  type Release,
  type Server,
  type ServerDetail,
} from '@shared/types.ts'
import { has } from '../app/nav.ts'
import { useMe } from '../app/session.tsx'
import { ServerPage, useServerJob } from '../app/server.tsx'
import { isUp } from '../app/power.tsx'
import { useUploads } from '../app/uploads.ts'
import { canSearch, SearchCause, VerdictNotice } from '../app/verdict.tsx'
import { VoiceView } from '../app/voice.tsx'
import { pictureOf, saveFile, send, useApi, useAsk, useSend } from '../lib/api.ts'
import { ago, bytes, count, date, few, listed, plural } from '../lib/format.ts'
import { useFilters, useGo } from '../lib/search.ts'
import { say, speech, t } from '../lib/i18n.ts'
import { SIDE } from '../lib/words.ts'
import { Button, Choice, DropZone, Field, Input, SearchField, Switch } from '../ui/controls.tsx'
import { Empty, Facts, Loaded, Loading, Notice, Notices, Problem, Section, Setting, Tabs } from '../ui/layout.tsx'
import { Picture, Progress, StatusMark } from '../ui/marks.tsx'
import { complain, Confirm, Dialog, Drawer, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'
import { Market } from './market.tsx'

const MODS = { one: t`Mod`, many: t`Mods`, some: speech.small(t`Mods`), kind: 'mod' as const }
const PLUGINS = { one: t`Plugin`, many: t`Plugins`, some: speech.small(t`Plugins`), kind: 'plugin' as const }
const words = (server: Server) => (SOFTWARE_INFO[server.software].content === 'mod' ? MODS : PLUGINS)

type Filter = '' | 'updates' | 'off' | 'client'

function Installed({ server }: { server: ServerDetail }) {
  const [search, setFilters] = useFilters()
  const [chosen, setChosen] = useState(new Set<string>())
  const word = words(server)
  const area = `servers/${server.id}/content`
  const { folder } = SOFTWARE_INFO[server.software]
  const content = useApi<ContentState>(area)
  const job = useServerJob(server.id)
  const check = useSend(() => send<{ count: number }>('POST', `${area}/check`), [area])
  const [updating, setUpdating] = useState(false)
  const toggle = useSend((input: { paths: string[]; on: boolean }) => send('POST', `${area}/toggle`, input), [area])
  const remove = useSend((paths: string[]) => send('POST', `${area}/remove`, { paths }), [area])
  const uploads = useUploads(
    (file) => `servers/${server.id}/files/upload?path=${encodeURIComponent(`${folder}/${file.name}`)}`,
    () => void content.refetch(),
  )
  const filter = (search.status ?? '') as Filter
  const wanted = (search.q ?? '').toLowerCase()

  const columns: Column<ContentFile>[] = [
    {
      key: 'name',
      title: t`Name`,
      sort: (row) => row.name.toLowerCase(),
      render: (row) => (
        <span className="flex items-center gap-3">
          <Picture src={row.icon ? pictureOf(`icons/${row.source}/${row.project}`) : null} name={row.name} size={32} />
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className={`truncate font-medium ${row.enabled ? '' : 'text-soft'}`}>{row.name}</span>
              {row.page && (
                <a
                  href={row.page}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={t`${row.name} öffnen`}
                  className="text-faint hover:text-ink"
                >
                  <ExternalLink size={12} />
                </a>
              )}
            </span>
            <span className="line-clamp-1 max-w-prose text-xs text-faint">{row.text ?? row.file}</span>
          </span>
        </span>
      ),
    },
    {
      key: 'version',
      title: t`Version`,
      render: (row) => (
        <span className="grid">
          <span className="truncate">{row.version ?? '–'}</span>
          {row.update && <span className="truncate text-xs text-wait">{t`Neu: ${row.update.number}`}</span>}
        </span>
      ),
      cell: 'max-w-40',
      className: '@max-[40rem]:hidden',
    },
    {
      key: 'side',
      title: t`Läuft auf`,
      sort: (row) => row.side,
      render: (row) => <span className={row.side === 'client' ? 'text-wait' : 'text-soft'}>{SIDE[row.side]}</span>,
      className: word.kind === 'mod' ? '@max-[60rem]:hidden' : 'hidden',
    },
    {
      key: 'source',
      title: t`Quelle`,
      render: (row) => (row.source ? SOURCE_TITLE[row.source] : t`Datei`),
      cell: 'text-soft',
      className: '@max-[68rem]:hidden',
    },
    {
      key: 'size',
      title: t`Größe`,
      align: 'right',
      sort: (row) => row.size,
      render: (row) => bytes(row.size),
      cell: 'text-soft',
      className: '@max-[52rem]:hidden',
    },
    {
      key: 'on',
      title: t`An`,
      align: 'right',
      cell: 'w-14',
      render: (row) => (
        <Switch
          label={t`${row.name} an`}
          checked={row.enabled}
          onChange={(on) =>
            toggle.mutate(
              { paths: [row.path], on },
              {
                onSuccess: () => isUp(server) && notify(on ? t`Eingeschaltet` : t`Ausgeschaltet`, t`Das gilt ab dem nächsten Start.`),
                onError: complain,
              },
            )
          }
        />
      ),
    },
  ]

  return (
    <Loaded query={content}>
      {(data) => {
        const fresh = data.files.filter((file) => file.update)
        const rows = data.files.filter(
          (file) =>
            `${file.name} ${file.file}`.toLowerCase().includes(wanted) &&
            (filter === '' || (filter === 'updates' ? file.update !== null : filter === 'off' ? !file.enabled : file.side === 'client')),
        )
        const picked = [...chosen].filter((path) => data.files.some((file) => file.path === path))
        const opened = data.files.find(({ path }) => path === search.open)
        const missing = [...new Map(data.missing.map((entry) => [entry.id, entry])).values()]
        return (
          <>
            <Notices>
              <VerdictNotice server={server} />
              {server.state === 'crashed' && server.problem && canSearch(server) && (
                <Notice tone="fail" title={say(server.problem.title)} action={<SearchCause server={server} />}>
                  {t`Headland startet Kopien des Servers mit immer weniger Dateien, bis klar ist, welche schuld ist. Dein Server bleibt dabei, wie er ist.`}
                </Notice>
              )}
              {missing.length > 0 && (
                <Notice
                  tone="wait"
                  title={plural(missing.length, t`Abhängigkeit fehlt`, t`Abhängigkeiten fehlen`)}
                  action={<Button onClick={() => setFilters({ view: 'suche', q: missing[0]!.id })}>{t`${missing[0]!.id} suchen`}</Button>}
                >
                  {few(
                    missing.map(({ id, by }) => t`${id} für ${by}`),
                    5,
                  )}
                </Notice>
              )}
              {data.doubles.map((paths) => (
                <Notice key={paths.join()} tone="wait" title={t`Doppelt im Ordner`}>
                  {t`${listed(paths.map((path) => path.split('/').at(-1)!))}. Lösch die ältere Datei.`}
                </Notice>
              ))}
            </Notices>
            <div className="flex flex-wrap items-center gap-2 pb-5">
              <SearchField
                value={search.q ?? ''}
                onChange={(q) => setFilters({ q })}
                placeholder={t`In ${count(data.files.length)} ${word.some} suchen`}
                className="w-full sm:w-64"
              />
              <Choice
                label={t`Auswahl`}
                value={filter}
                options={[
                  { value: '', label: t`Alle` },
                  { value: 'updates', label: fresh.length > 0 ? t`Updates ${fresh.length}` : t`Updates` },
                  { value: 'off', label: t`Aus` },
                  ...(word.kind === 'mod' ? [{ value: 'client' as const, label: t`Nur Client` }] : []),
                ]}
                onChange={(status) => setFilters({ status })}
              />
              <div className="ml-auto flex flex-wrap gap-2">
                {picked.length > 0 ? (
                  <>
                    <Button onClick={() => toggle.mutate({ paths: picked, on: true }, { onError: complain })}>{t`Einschalten`}</Button>
                    <Button onClick={() => toggle.mutate({ paths: picked, on: false }, { onError: complain })}>{t`Ausschalten`}</Button>
                    <Confirm
                      trigger={
                        <Button look="danger" icon={<Trash2 size={14} />}>
                          {t`Löschen`}
                        </Button>
                      }
                      title={t`${plural(picked.length, word.one, word.many)} löschen?`}
                      text={t`Die Dateien verschwinden aus dem Ordner. Einstellungen in config bleiben liegen.`}
                      action={t`Löschen`}
                      onConfirm={() => remove.mutateAsync(picked).then(() => setChosen(new Set()), complain)}
                    />
                  </>
                ) : (
                  <>
                    <Button
                      icon={<RefreshCw size={14} />}
                      busy={check.isPending}
                      onClick={() =>
                        check.mutate(undefined, {
                          onSuccess: ({ count: found }) =>
                            notify(found === 0 ? t`Alles ist aktuell` : plural(found, t`Update gefunden`, t`Updates gefunden`)),
                          onError: complain,
                        })
                      }
                    >
                      {t`Nach Updates suchen`}
                    </Button>
                    {fresh.length > 0 && (
                      <Button disabled={Boolean(job)} onClick={() => setUpdating(true)}>
                        {t`Alle aktualisieren`}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
            {rows.length > 0 ? (
              <Table
                label={word.many}
                rows={rows}
                columns={columns}
                id={(row) => row.path}
                active={search.open ?? null}
                onOpen={(row) => setFilters({ open: row.path })}
                selection={{ ids: chosen, onChange: setChosen }}
              />
            ) : data.files.length > 0 ? (
              <Empty
                title={t`Dazu gibt es keine ${word.some}`}
                action={<Button onClick={() => setFilters({ q: '', status: '' })}>{t`Filter leeren`}</Button>}
              />
            ) : (
              <Empty
                title={t`Noch keine ${word.some}`}
                action={<Button onClick={() => setFilters({ view: 'suche', q: '' })}>{t`${word.some} suchen`}</Button>}
              >
                {t`Such im Katalog, oder zieh deine Dateien hier hinein.`}
              </Empty>
            )}
            <div className="pt-6">
              {uploads.state ? (
                <div className="text-sm">
                  <div className="mb-2 truncate">{uploads.state.name}</div>
                  <Progress share={uploads.state.share} label={t`Hochladen`} />
                </div>
              ) : (
                <DropZone
                  accept=".jar"
                  multiple
                  title={t`${word.some} hochladen`}
                  hint={t`Eine oder mehrere .jar-Dateien`}
                  onFiles={(files) => void uploads.start(files)}
                />
              )}
            </div>
            <p className="pt-4 text-xs text-faint">
              {data.checkedAt
                ? t`Zuletzt nach Updates gesucht: ${ago(data.checkedAt)}.`
                : t`Nach Updates sucht Headland erst, wenn du es willst.`}
            </p>
            <Drawer open={Boolean(opened)} onClose={() => setFilters({ open: '' })} title={word.one}>
              {opened && <FileDetails server={server} file={opened} />}
            </Drawer>
            <UpdateDialog server={server} count={fresh.length} open={updating} onClose={() => setUpdating(false)} />
          </>
        )
      }}
    </Loaded>
  )
}

function UpdateDialog({
  server,
  count: number,
  open,
  onClose,
}: {
  server: ServerDetail
  count: number
  open: boolean
  onClose: () => void
}) {
  const [careful, setCareful] = useState(false)
  const update = useSend(() => send<{ job: Job }>('POST', `servers/${server.id}/content/update`, { paths: [], careful }), [])
  return (
    <Dialog open={open} onClose={onClose} title={t`${plural(number, t`Update`, t`Updates`)} installieren?`}>
      <p className="pb-4 text-sm text-soft">
        {t`Vorher entsteht ein Backup. Läuft der Server, gelten die neuen Dateien ab dem nächsten Start.`}
      </p>
      <div className="border-t border-line">
        <Setting
          title={t`Vorher in einer Kopie testen`}
          hint={t`Headland startet eine Kopie ohne deine Welten mit den Updates. Installiert wird nur, womit sie startet. Das braucht noch einmal so viel RAM wie der Server und ein paar Minuten.`}
        >
          {(id) => <Switch id={id} label={t`Vorher in einer Kopie testen`} checked={careful} onChange={setCareful} />}
        </Setting>
      </div>
      <div className="flex justify-end pt-6">
        <Button look="solid" busy={update.isPending} onClick={() => update.mutate(undefined, { onSuccess: onClose, onError: complain })}>
          {careful ? t`Testen und aktualisieren` : t`Aktualisieren`}
        </Button>
      </div>
    </Dialog>
  )
}

const CHANNEL: Record<Release['channel'], string> = { release: '', beta: t`Beta`, alpha: t`Alpha` }

function OtherVersions({ server, file }: { server: ServerDetail; file: ContentFile }) {
  const { proxy } = SOFTWARE_INFO[server.software]
  const releases = useApi<Release[]>(`market/${file.source}/${file.project}/releases`, {
    software: server.software,
    version: proxy ? undefined : server.version,
  })
  const install = useSend(
    (release: string) =>
      send<{ job: Job }>('POST', `servers/${server.id}/content`, { source: file.source, project: file.project, release }),
    [],
  )
  const columns: Column<Release>[] = [
    {
      key: 'number',
      title: t`Version`,
      render: (row) => (
        <span className="grid">
          <span className="font-medium break-all">{row.number}</span>
          {CHANNEL[row.channel] && <span className="text-xs text-wait">{CHANNEL[row.channel]}</span>}
        </span>
      ),
    },
    { key: 'at', title: t`Erschienen`, render: (row) => date(row.publishedAt), cell: 'text-soft', className: '@max-[28rem]:hidden' },
    { key: 'size', title: t`Größe`, align: 'right', render: (row) => bytes(row.size), cell: 'text-soft', className: '@max-[34rem]:hidden' },
    {
      key: 'install',
      title: '',
      align: 'right',
      render: (row) =>
        row.number === file.version ? (
          <span className="text-faint">{t`Installiert`}</span>
        ) : (
          <Button busy={install.isPending && install.variables === row.id} onClick={() => install.mutate(row.id, { onError: complain })}>
            {t`Installieren`}
          </Button>
        ),
    },
  ]
  return (
    <Section title={t`Andere Versionen`} note={proxy ? undefined : t`Für Minecraft ${server.version}`}>
      <Loaded query={releases}>
        {(rows) =>
          rows.length > 0 ? (
            <Table label={t`Andere Versionen`} rows={rows} columns={columns} id={(row) => row.id} dense />
          ) : (
            <p className="text-sm text-soft">{t`Für diese Version von Minecraft gibt es keine.`}</p>
          )
        }
      </Loaded>
    </Section>
  )
}

function Tuning({ server, file }: { server: ServerDetail; file: ContentFile }) {
  const configs = useApi<ConfigFile[]>(`servers/${server.id}/content/configs`, { path: file.path })
  const go = useGo()
  return (
    <Section title={t`Einstellungen`}>
      <Loaded query={configs}>
        {(list) =>
          list.length === 0 ? (
            <p className="max-w-prose text-sm text-soft">
              {t`Noch gibt es keine Datei dazu. Viele legen ihre Einstellungen erst beim ersten Start an.`}
            </p>
          ) : (
            <ul className="border-t border-line">
              {list.map(({ path, changedAt }) => (
                <li key={path} className="border-b border-line">
                  <button
                    type="button"
                    onClick={() => go(`/server/${server.id}/dateien`, { file: path, view: 'formular' })}
                    className="flex w-full items-center gap-3 rounded-sm py-2.5 text-left text-sm hover:bg-raise"
                  >
                    <SlidersHorizontal size={14} className="shrink-0 text-faint" />
                    <span className="min-w-0 flex-1 truncate">{path.split('/').slice(1).join('/')}</span>
                    <span className="text-xs whitespace-nowrap text-faint">{ago(changedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
    </Section>
  )
}

function FileDetails({ server, file }: { server: ServerDetail; file: ContentFile }) {
  return (
    <>
      <div className="flex items-center gap-4 pt-8 pb-6">
        <Picture src={file.icon ? pictureOf(`icons/${file.source}/${file.project}`) : null} name={file.name} size={44} />
        <div className="min-w-0">
          <h2 className="text-xl font-medium tracking-[-0.015em] break-words">{file.name}</h2>
          <div className="text-sm">{file.enabled ? <StatusMark tone="ok" title={t`An`} /> : <StatusMark tone="off" title={t`Aus`} />}</div>
        </div>
      </div>
      {file.text && <p className="max-w-prose pb-6 text-soft">{file.text}</p>}
      <Section title={t`Angaben`}>
        <Facts
          items={[
            [t`Version`, file.version ?? t`Unbekannt`],
            [
              t`Datei`,
              <span key="file" className="font-mono text-xs break-all">
                {file.file}
              </span>,
            ],
            ...(file.id
              ? [
                  [
                    t`Kennung`,
                    <span key="id" className="font-mono text-xs">
                      {file.id}
                    </span>,
                  ] as [string, ReactNode],
                ]
              : []),
            [t`Größe`, bytes(file.size)],
            ...(file.kind === 'mod' ? [[t`Läuft auf`, SIDE[file.side]] as [string, ReactNode]] : []),
            ...(file.needs.length > 0 ? [[t`Braucht`, file.needs.join(', ')] as [string, ReactNode]] : []),
            [
              t`Quelle`,
              file.source && file.page ? (
                <a key="page" href={file.page} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                  {SOURCE_TITLE[file.source]}
                </a>
              ) : (
                t`Weder bei Modrinth noch bei CurseForge gefunden`
              ),
            ],
          ]}
        />
      </Section>
      {file.kind !== 'datapack' && may(server, 'files') && <Tuning server={server} file={file} />}
      {file.source && file.project && <OtherVersions server={server} file={file} />}
    </>
  )
}

export function InstallDialog({
  hit,
  server,
  target,
  onClose,
}: {
  hit: Hit | null
  server: ServerDetail
  target: 'content' | 'datapacks'
  onClose: () => void
}) {
  return (
    <Dialog open={hit !== null} onClose={onClose} title={hit ? t`${hit.title} installieren` : ''}>
      {hit && <InstallForm hit={hit} server={server} target={target} onClose={onClose} />}
    </Dialog>
  )
}

function InstallForm({
  hit,
  server,
  target,
  onClose,
}: {
  hit: Hit
  server: ServerDetail
  target: 'content' | 'datapacks'
  onClose: () => void
}) {
  const body = { source: hit.source, project: hit.id, release: null }
  const preview = useAsk<InstallPreview>(`servers/${server.id}/content/preview`, body, target === 'content')
  const found = preview.data
  const install = useSend(() => send<{ job: Job }>('POST', `servers/${server.id}/${target}`, body), [])
  const blocked = found?.files.filter((file) => file.blocked) ?? []
  const client = found?.files[0]?.side === 'client'
  if (preview.error) return <Problem error={preview.error} />
  if (target === 'content' && !found) return <Loading />
  return (
    <div className="grid grid-cols-1 gap-5">
      {found && (
        <ul className="border-t border-line text-sm">
          {found.files.map((file, index) => (
            <li key={file.title + file.number} className="flex items-baseline gap-3 border-b border-line py-2.5">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{file.title}</span> <span className="text-faint">{file.number}</span>
                {index > 0 && <span className="block text-xs text-faint">{t`Wird mitgebraucht`}</span>}
              </span>
              <span className="num text-soft">{bytes(file.size)}</span>
            </li>
          ))}
        </ul>
      )}
      {client && (
        <Notice tone="wait" title={t`Dieser Mod läuft nur auf dem Client`}>
          {t`Auf dem Server bringt er nichts und kann den Start verhindern.`}
        </Notice>
      )}
      {found && found.unsolved.length > 0 && (
        <Notice tone="wait" title={t`Nicht alles ist zu finden`}>
          {t`${found.unsolved.join(', ')} gibt es nicht für diese Version. Vielleicht startet der Server ohne nicht.`}
        </Notice>
      )}
      {blocked.length > 0 && (
        <Notice tone="fail" title={t`Der Download geht nur auf CurseForge`}>
          {t`Der Autor erlaubt es nicht anders. Lad ${blocked.map(({ title }) => title).join(', ')} dort herunter und dann hier hoch.`}
        </Notice>
      )}
      {target === 'datapacks' && (
        <p className="text-sm text-soft">{t`Das Paket landet in der aktiven Welt. Läuft der Server, lädt er es gleich.`}</p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          look="solid"
          busy={install.isPending}
          disabled={blocked.length > 0}
          onClick={() =>
            install.mutate(undefined, {
              onSuccess: () => {
                onClose()
                if (isUp(server) && target === 'content') notify(t`${hit.title} wird installiert`, t`Es gilt ab dem nächsten Start.`)
              },
              onError: complain,
            })
          }
        >
          {t`Installieren`}
        </Button>
      </div>
    </div>
  )
}

function Search({ server }: { server: ServerDetail }) {
  const me = useMe()
  const [hit, setHit] = useState<Hit | null>(null)
  const content = useApi<ContentState>(`servers/${server.id}/content`)
  const have = new Set((content.data?.files ?? []).map((file) => `${file.source}:${file.project}`))
  const word = words(server)
  return (
    <>
      <Market
        kind={word.kind}
        admin={has(me, 'settings')}
        software={server.software}
        version={SOFTWARE_INFO[server.software].proxy ? null : server.version}
        action={(found) =>
          have.has(`${found.source}:${found.id}`) ? (
            <Button disabled>{t`Installiert`}</Button>
          ) : (
            <Button onClick={() => setHit(found)}>{t`Installieren`}</Button>
          )
        }
      />
      <InstallDialog hit={hit} server={server} target="content" onClose={() => setHit(null)} />
    </>
  )
}

const FOLDERS = ['config', 'defaultconfigs', 'kubejs', 'scripts', 'resourcepacks']

function PackTab({ server }: { server: ServerDetail }) {
  const { packInfo } = server
  const [name, setName] = useState(packInfo?.title ?? server.name)
  const [number, setNumber] = useState('1.0.0')
  const [folders, setFolders] = useState(new Set(['config', 'defaultconfigs', 'kubejs']))
  const update = useApi<PackUpdate | null>(`servers/${server.id}/pack/update`, {}, Boolean(packInfo?.project))
  const change = useSend(
    (release: string) => send<{ job: Job }>('POST', `servers/${server.id}/pack/update`, { release }),
    [`servers/${server.id}`],
  )
  const address = `servers/${server.id}/pack/export?${new URLSearchParams([['name', name.trim()], ['number', number.trim()], ...[...folders].map((folder) => ['folder', folder])] as [string, string][])}`
  const list = (title: string, entries: string[]) => (entries.length > 0 ? ([[title, few(entries, 12)]] as [string, ReactNode][]) : [])
  return (
    <>
      <Section title={t`Installiertes Modpack`} first>
        {packInfo ? (
          <>
            <Facts
              items={[
                [t`Name`, packInfo.title],
                [t`Version`, packInfo.number],
                [t`Quelle`, packInfo.source === 'file' ? t`Datei` : SOURCE_TITLE[packInfo.source]],
                [t`Mods`, count(packInfo.mods)],
                [t`Installiert`, date(packInfo.installedAt)],
              ]}
            />
            {packInfo.project && (
              <div className="pt-6">
                <Loaded query={update}>
                  {(found) =>
                    found ? (
                      <Notice
                        tone="wait"
                        title={t`${packInfo.title} ${found.release.number} ist da`}
                        action={
                          <Confirm
                            trigger={<Button>{t`Aktualisieren`}</Button>}
                            title={t`Auf ${found.release.number} aktualisieren?`}
                            text={t`Vorher entsteht ein Backup. Einstellungen, die du selbst geändert hast, bleiben so.`}
                            action={t`Aktualisieren`}
                            onConfirm={() => change.mutateAsync(found.release.id).then(() => undefined, complain)}
                          />
                        }
                      >
                        {t`Erschienen ${ago(found.release.publishedAt)}.`}
                        <Facts
                          className="mt-3"
                          items={[
                            ...list(t`Neu`, found.added),
                            ...list(t`Aktualisiert`, found.changed),
                            ...list(t`Entfernt`, found.removed),
                          ]}
                        />
                      </Notice>
                    ) : (
                      <p className="text-sm text-soft">{t`Das ist die neueste Version.`}</p>
                    )
                  }
                </Loaded>
              </div>
            )}
          </>
        ) : (
          <p className="max-w-prose text-sm text-soft">
            {t`Diesen Server hast du selbst zusammengestellt. Ein fertiges Modpack bekommt am besten einen neuen Server.`}
          </p>
        )}
      </Section>
      <Section title={t`Eigenes Modpack`}>
        <p className="max-w-prose pb-5 text-sm text-soft">
          {t`Macht aus diesem Server eine .mrpack-Datei für deine Mitspieler. Sie öffnen sie im Modrinth-Launcher, in Prism oder ATLauncher. Mods von Modrinth stehen darin als Verweis, alle anderen als Datei.`}
        </p>
        <div className="grid max-w-xl gap-5 sm:grid-cols-2">
          <Field label={t`Name`} error={name.trim() ? null : t`Trag einen Namen ein`}>
            {(id) => <Input id={id} value={name} onChange={(event) => setName(event.target.value)} />}
          </Field>
          <Field label={t`Version`} error={number.trim() ? null : t`Trag eine Version ein`}>
            {(id) => <Input id={id} value={number} onChange={(event) => setNumber(event.target.value)} />}
          </Field>
        </div>
        <div className="grid gap-2.5 pt-5 text-sm">
          <span className="font-medium">{t`Ordner mitnehmen`}</span>
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            {FOLDERS.map((folder) => (
              <span key={folder} className="flex items-center gap-2.5">
                <Switch
                  label={folder}
                  checked={folders.has(folder)}
                  onChange={(on) =>
                    setFolders((before) => new Set(on ? [...before, folder] : [...before].filter((entry) => entry !== folder)))
                  }
                />
                <span className="font-mono text-xs">{folder}</span>
              </span>
            ))}
          </div>
        </div>
        <Button className="mt-6" icon={<FileUp size={14} />} disabled={!name.trim() || !number.trim()} onClick={() => saveFile(address)}>
          {t`Modpack herunterladen`}
        </Button>
      </Section>
    </>
  )
}

function Bedrock({ server }: { server: ServerDetail }) {
  const content = useApi<ContentState>(`servers/${server.id}/content`)
  const install = useSend(() => send<{ job: Job }>('POST', `servers/${server.id}/bedrock`), [`servers/${server.id}`])
  const has = content.data?.files.some((file) => /geyser/i.test(`${file.id} ${file.file}`))
  const port = server.settings.extraPorts.find(({ note }) => note === 'Bedrock')?.port ?? 19132
  return (
    <Section title={t`Spieler mit der Bedrock Edition`} first>
      <p className="max-w-prose text-sm text-soft">
        {t`Geyser übersetzt zwischen beiden Ausgaben, Floodgate lässt Spieler ohne Java-Konto herein. So kommen Freunde mit Handy, Konsole oder Windows-Ausgabe auf diesen Server.`}
      </p>
      {has ? (
        <div className="pt-5">
          <Facts
            items={[
              ['Geyser', t`Installiert`],
              [t`Port für Bedrock`, `${port}, UDP`],
            ]}
          />
          <p className="max-w-prose pt-4 text-sm text-soft">
            {t`Spieler tragen in der Serverliste dieselbe Adresse ein und dazu diesen Port. Leite ihn im Router ebenfalls weiter, als UDP.`}
          </p>
        </div>
      ) : (
        <Button className="mt-5" busy={install.isPending} onClick={() => install.mutate(undefined, { onError: complain })}>
          {t`Geyser und Floodgate installieren`}
        </Button>
      )}
    </Section>
  )
}

export function ContentPage() {
  const [search, setFilters] = useFilters()
  const view = search.view ?? 'liste'
  return (
    <ServerPage area="content" title={(server) => (server ? words(server).many : t`Mods und Plugins`)}>
      {(server) => {
        const word = words(server)
        if (!SOFTWARE_INFO[server.software].content)
          return (
            <Empty title={t`Vanilla lädt keine Mods oder Plugins`}>
              {t`Wechsle unter Einstellungen zu Paper oder Fabric. Deine Welt bleibt erhalten.`}
            </Empty>
          )
        return (
          <>
            <Tabs
              value={view}
              onChange={(next) => setFilters({ view: next === 'liste' ? '' : next, q: '', status: '', page: '', source: '', order: '' })}
              tabs={[
                { value: 'liste', label: t`Installiert¦mehrere` },
                { value: 'suche', label: t`${word.some} suchen` },
                ...(word.kind === 'mod' ? [{ value: 'pack', label: t`Modpack` }] : []),
                ...(server.software !== 'forge' && server.software !== 'quilt' ? [{ value: 'bedrock', label: t`Bedrock` }] : []),
                ...(SOFTWARE_INFO[server.software].proxy ? [] : [{ value: 'sprache', label: t`Sprachchat` }]),
              ]}
            />
            <div className="pt-6">
              {view === 'suche' ? (
                <Search server={server} />
              ) : view === 'pack' ? (
                <PackTab server={server} />
              ) : view === 'bedrock' ? (
                <Bedrock server={server} />
              ) : view === 'sprache' ? (
                <VoiceView server={server} />
              ) : (
                <Installed server={server} />
              )}
            </div>
          </>
        )
      }}
    </ServerPage>
  )
}
