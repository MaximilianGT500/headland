import { Link } from '@tanstack/react-router'
import {
  Archive,
  Download,
  File as FileIcon,
  FilePlus,
  Folder,
  FolderPlus,
  HardDriveUpload,
  History,
  MoreHorizontal,
  Trash2,
  Upload,
} from 'lucide-react'
import { useMemo, useRef, useState, type SubmitEvent } from 'react'
import { readForm } from '@shared/forms/index.ts'
import type { FileContent, FileEntry, Job, ServerDetail, Version } from '@shared/types.ts'
import { ConfigForm } from '../app/form.tsx'
import { isUp } from '../app/power.tsx'
import { ServerPage } from '../app/server.tsx'
import { SftpDialog } from '../app/sftp.tsx'
import { useUploads } from '../app/uploads.ts'
import { fieldsOf, queries, saveFile, send, useApi, useSend } from '../lib/api.ts'
import { ago, bytes, dateTime, plural } from '../lib/format.ts'
import { useFilters } from '../lib/search.ts'
import { t } from '../lib/i18n.ts'
import { Button, Field, Input, SearchField, Segments, Select } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Diff } from '../ui/diff.tsx'
import { Editor } from '../ui/editor.tsx'
import { Empty, Loaded, SaveBar, Section } from '../ui/layout.tsx'
import { Progress } from '../ui/marks.tsx'
import { complain, Confirm, Dialog, Drawer, Menu, type MenuItem, notify } from '../ui/overlay.tsx'
import { Table, type Column } from '../ui/table.tsx'

const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name)
const ARCHIVE = /\.(?:zip|tar|tar\.gz|tgz|tar\.zst|mrpack)$/i

function Crumbs({ server, path }: { server: ServerDetail; path: string }) {
  const parts = path.split('/').filter(Boolean)
  const [, setFilters] = useFilters()
  return (
    <nav aria-label={t`Pfad`} className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm">
      <button
        type="button"
        onClick={() => setFilters({ path: '', file: '' })}
        className={cx('rounded-sm', parts.length > 0 ? 'text-soft hover:text-ink' : 'font-medium')}
      >
        {server.name}
      </button>
      {parts.map((part, index) => {
        const last = index === parts.length - 1
        return (
          <span key={index} className="flex min-w-0 items-center gap-1.5">
            <span className="text-faint">/</span>
            <button
              type="button"
              onClick={() => setFilters({ path: parts.slice(0, index + 1).join('/'), file: '' })}
              className={cx('truncate rounded-sm', last ? 'font-medium' : 'text-soft hover:text-ink')}
            >
              {part}
            </button>
          </span>
        )
      })}
    </nav>
  )
}

type Wish = 'folder' | 'file' | 'rename' | 'move'

const WISHES: Record<Wish, { title: string; action: string; label: string; hint?: string }> = {
  folder: { title: t`Neuer Ordner`, action: t`Ordner anlegen`, label: t`Name` },
  file: { title: t`Neue Datei`, action: t`Datei anlegen`, label: t`Name` },
  rename: { title: t`Umbenennen`, action: t`Umbenennen`, label: t`Name` },
  move: {
    title: t`Verschieben`,
    action: t`Verschieben`,
    label: t`Zielordner`,
    hint: t`Vom Hauptordner aus, zum Beispiel plugins/alt. Leer heißt Hauptordner.`,
  },
}

function NameForm({
  wish,
  start,
  onClose,
  onDone,
}: {
  wish: Wish
  start: string
  onClose: () => void
  onDone: (name: string) => Promise<unknown>
}) {
  const [name, setName] = useState(start)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { action, label, hint } = WISHES[wish]
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    if (!name.trim() && wish !== 'move') return setProblem(t`Trag einen Namen ein`)
    setBusy(true)
    onDone(name.trim())
      .then(onClose, (error: Error) => setProblem(fieldsOf(error).name ?? error.message))
      .finally(() => setBusy(false))
  }
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      <Field label={label} error={problem} hint={hint}>
        {(id) => (
          <Input
            id={id}
            value={name}
            autoFocus
            aria-invalid={Boolean(problem)}
            onChange={(event) => setName(event.target.value)}
            className="font-mono"
          />
        )}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={busy}>
          {action}
        </Button>
      </div>
    </form>
  )
}

function FileEditor({ server, path, onClose }: { server: ServerDetail; path: string; onClose: () => void }) {
  const area = `servers/${server.id}/files`
  const content = useApi<FileContent>(`${area}/text`, { path })
  return <Loaded query={content}>{(file) => <FileForm key={file.path} server={server} found={file} onClose={onClose} />}</Loaded>
}

function FileHistory({ server, path, text, onTake }: { server: string; path: string; text: string; onTake: (text: string) => void }) {
  const versions = useApi<Version[]>(`servers/${server}/files/history`, { path })
  const [picked, setPicked] = useState<string | null>(null)
  const chosen = picked ?? versions.data?.[0]?.backup
  const old = useApi<FileContent>(`servers/${server}/files/past`, { path, backup: chosen }, Boolean(chosen))
  return (
    <Loaded query={versions}>
      {(list) =>
        list.length === 0 ? (
          <Empty
            title={t`Noch keine frühere Fassung`}
          >{t`Headland liest sie aus deinen Backups. Sobald es eins gibt, siehst du hier, was sich geändert hat.`}</Empty>
        ) : (
          <Section
            first
            title={t`Fassung`}
            actions={
              <Button disabled={!old.data || old.data.text === text} onClick={() => onTake(old.data!.text)}>
                {t`In den Editor laden`}
              </Button>
            }
          >
            <Select
              label={t`Fassung`}
              value={chosen!}
              options={list.map((version) => ({ value: version.backup, label: t`${dateTime(version.changedAt)}, ${bytes(version.size)}` }))}
              onChange={setPicked}
              className="mb-5 h-9 w-full"
            />
            <p className="pb-3 text-xs text-faint">{t`Grün kam seitdem dazu, rot stand nur in der alten Fassung.`}</p>
            <Loaded query={old}>{(version) => <Diff before={version.text} after={text} />}</Loaded>
          </Section>
        )
      }
    </Loaded>
  )
}

function FileForm({ server, found, onClose }: { server: ServerDetail; found: FileContent; onClose: () => void }) {
  const [seen, setSeen] = useState(found)
  const [file, setFile] = useState(found)
  const [text, setText] = useState(found.text)
  if (found !== seen && (text === file.text || text === found.text)) {
    setSeen(found)
    setFile(found)
    setText(found.text)
  }
  const [past, setPast] = useState(false)
  const [search, setFilters] = useFilters()
  const shaped = useMemo(() => readForm(file.path, file.text) !== null, [file.path, file.text])
  const formed = shaped && search.view === 'formular'
  const save = useSend(
    () => send<FileContent>('PUT', `servers/${server.id}/files/text`, { path: file.path, text, changedAt: file.changedAt }),
    [],
  )
  const changed = text !== file.text
  const store = () =>
    changed &&
    save.mutate(undefined, {
      onSuccess: (saved) => {
        setFile(saved)
        queries.setQueryData([`servers/${server.id}/files/text`, { path: saved.path }], saved)
        notify(t`Gespeichert`, isUp(server) && shaped ? t`Das meiste gilt erst ab dem nächsten Start.` : file.path)
      },
      onError: complain,
    })
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 pb-4">
        {shaped && (
          <Segments
            label={t`Ansicht`}
            value={formed ? 'formular' : 'text'}
            options={[
              { value: 'formular', label: t`Formular` },
              { value: 'text', label: t`Text` },
            ]}
            onChange={(view) => setFilters({ view: view === 'text' ? '' : view })}
          />
        )}
        <span className="mr-auto text-sm text-faint">
          {t`${bytes(file.size)}, geändert ${ago(file.changedAt)}.`}{' '}
          {changed ? <span className="text-wait">{t`Noch nicht gespeichert.`}</span> : t`Alles gespeichert.`}
        </span>
        <Button look="quiet" onClick={onClose}>
          {t`Schließen`}
        </Button>
        <Button icon={<History size={14} />} onClick={() => setPast(true)}>
          {t`Verlauf`}
        </Button>
        <Button
          icon={<Download size={14} />}
          onClick={() => saveFile(`servers/${server.id}/files/download?path=${encodeURIComponent(file.path)}`)}
        >
          {t`Herunterladen`}
        </Button>
        {!formed && (
          <Button look="solid" busy={save.isPending} disabled={!changed} onClick={store}>
            {t`Speichern`}
          </Button>
        )}
      </div>
      <Drawer open={past} onClose={() => setPast(false)} title={t`Verlauf von ${file.path.split('/').at(-1)}`}>
        {past && (
          <FileHistory
            server={server.id}
            path={file.path}
            text={text}
            onTake={(old) => {
              setText(old)
              setPast(false)
              notify(t`Frühere Fassung geladen`, t`Sie gilt, sobald du speicherst.`)
            }}
          />
        )}
      </Drawer>
      {formed ? (
        <>
          <div className="border-t border-line pt-6">
            <ConfigForm name={file.path} text={text} saved={file.text} onChange={setText} />
          </div>
          <SaveBar open={changed} busy={save.isPending} onReset={() => setText(file.text)} onSave={store} />
        </>
      ) : (
        <Editor
          name={file.path}
          value={text}
          onChange={setText}
          onSave={store}
          className="h-[calc(100dvh-16rem-var(--room,0rem))] min-h-96"
        />
      )}
    </>
  )
}

function FolderView({ server, path }: { server: ServerDetail; path: string }) {
  const [, setFilters] = useFilters()
  const [text, setText] = useState('')
  const [chosen, setChosen] = useState(new Set<string>())
  const [dialog, setDialog] = useState<{ kind: Wish; name: string } | null>(null)
  const [doomed, setDoomed] = useState<string[] | null>(null)
  const [over, setOver] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const area = `servers/${server.id}/files`
  const entries = useApi<FileEntry[]>(area, { path })
  const touch = [area]
  const folder = useSend((name: string) => send('POST', `${area}/folder`, { path, name }), touch)
  const file = useSend((name: string) => send('PUT', `${area}/text`, { path: join(path, name), text: '', changedAt: null }), touch)
  const move = useSend((input: { paths: string[]; target: string; name: string | null }) => send('POST', `${area}/move`, input), touch)
  const copy = useSend((paths: string[]) => send('POST', `${area}/copy`, { paths }), touch)
  const remove = useSend((paths: string[]) => send('POST', `${area}/remove`, { paths }), touch)
  const unpack = useSend((paths: string[]) => send<{ job: Job }>('POST', `${area}/unpack`, { paths }), [])
  const uploads = useUploads(
    (entry) => `${area}/upload?path=${encodeURIComponent(join(path, entry.name))}`,
    () => void entries.refetch(),
  )
  const there = new Set(entries.data?.map(({ name }) => name))
  const picked = [...chosen].filter((name) => there.has(name)).map((name) => join(path, name))
  const download = (paths: string[]) => saveFile(`${area}/download?${new URLSearchParams(paths.map((entry) => ['path', entry]))}`)

  const items = (entry: FileEntry): (MenuItem | null)[] => {
    const full = join(path, entry.name)
    return [
      { label: t`Herunterladen`, onPick: () => download([full]) },
      ...(ARCHIVE.test(entry.name) ? [{ label: t`Hier entpacken`, onPick: () => unpack.mutate([full], { onError: complain }) }] : []),
      { label: t`Umbenennen`, onPick: () => setDialog({ kind: 'rename', name: entry.name }) },
      { label: t`Kopieren`, onPick: () => copy.mutate([full], { onError: complain }) },
      null,
      { label: t`Löschen`, danger: true, onPick: () => setDoomed([full]) },
    ]
  }
  const columns: Column<FileEntry>[] = [
    {
      key: 'name',
      title: t`Name`,
      sort: (row) => `${row.folder ? 0 : 1}${row.name.toLowerCase()}`,
      render: (row) => (
        <span className="flex min-w-0 items-center gap-3">
          {row.folder ? (
            <Folder size={16} className="shrink-0 text-soft" />
          ) : ARCHIVE.test(row.name) ? (
            <Archive size={16} className="shrink-0 text-faint" />
          ) : (
            <FileIcon size={16} className="shrink-0 text-faint" />
          )}
          <span className={cx('truncate', (row.folder || row.text) && 'font-medium', !row.folder && !row.text && 'text-soft')}>
            {row.name}
          </span>
        </span>
      ),
      cell: 'max-w-0 w-full',
    },
    {
      key: 'size',
      title: t`Größe`,
      align: 'right',
      sort: (row) => row.size,
      render: (row) => (row.folder ? '–' : bytes(row.size)),
      cell: 'text-soft whitespace-nowrap',
      className: '@max-[26rem]:hidden',
    },
    {
      key: 'changed',
      title: t`Geändert`,
      align: 'right',
      sort: (row) => row.changedAt,
      render: (row) => ago(row.changedAt),
      cell: 'text-soft whitespace-nowrap',
      className: '@max-[40rem]:hidden',
    },
    {
      key: 'menu',
      title: '',
      align: 'right',
      cell: 'w-10',
      render: (row) => (
        <Menu
          label={t`Aktionen für ${row.name}`}
          trigger={<Button look="quiet" icon={<MoreHorizontal size={16} />} />}
          items={items(row)}
        />
      ),
    },
  ]

  return (
    <div
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={(event) => event.currentTarget === event.target && setOver(false)}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        const files = [...event.dataTransfer.files]
        if (files.length > 0) void uploads.start(files)
      }}
      className={cx('min-h-96 rounded-md', over && 'outline-2 outline-offset-8 outline-ink')}
    >
      <div className="flex flex-wrap items-center gap-2 pb-5">
        <SearchField value={text} onChange={setText} placeholder={t`In diesem Ordner`} className="w-full sm:w-60" />
        <div className="ml-auto flex flex-wrap gap-2">
          {picked.length > 0 ? (
            <>
              <Button icon={<Download size={14} />} onClick={() => download(picked)}>
                {t`Herunterladen`}
              </Button>
              <Button onClick={() => setDialog({ kind: 'move', name: path })}>{t`Verschieben`}</Button>
              <Button look="danger" icon={<Trash2 size={14} />} onClick={() => setDoomed(picked)}>
                {t`Löschen`}
              </Button>
            </>
          ) : (
            <>
              <Button icon={<FolderPlus size={14} />} onClick={() => setDialog({ kind: 'folder', name: '' })}>
                {t`Ordner`}
              </Button>
              <Button icon={<FilePlus size={14} />} onClick={() => setDialog({ kind: 'file', name: '' })}>
                {t`Datei`}
              </Button>
              <Button look="solid" icon={<Upload size={14} />} onClick={() => picker.current?.click()}>
                {t`Hochladen`}
              </Button>
              <input
                ref={picker}
                type="file"
                multiple
                className="hidden"
                aria-label={t`Dateien hochladen`}
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])]
                  event.target.value = ''
                  if (files.length > 0) void uploads.start(files)
                }}
              />
            </>
          )}
        </div>
      </div>
      {uploads.state && (
        <div className="pb-5 text-sm">
          <div className="mb-2 truncate">{uploads.state.name}</div>
          <Progress share={uploads.state.share} label={t`Hochladen`} />
        </div>
      )}
      <Loaded query={entries}>
        {(list) => {
          const rows = list.filter(({ name }) => name.toLowerCase().includes(text.toLowerCase()))
          return rows.length > 0 ? (
            <Table
              label={t`Dateien`}
              rows={rows}
              columns={columns}
              id={(row) => row.name}
              dense
              selection={{ ids: chosen, onChange: setChosen }}
              onOpen={(row) => {
                if (row.folder) setFilters({ path: join(path, row.name), file: '' })
                else if (row.text) setFilters({ file: join(path, row.name) })
                else notify(t`Das ist keine Textdatei`, t`Über das Menü rechts lädst du sie herunter.`)
              }}
            />
          ) : list.length > 0 ? (
            <Empty title={t`Dazu gibt es hier nichts`} action={<Button onClick={() => setText('')}>{t`Suche leeren`}</Button>} />
          ) : (
            <Empty title={t`Dieser Ordner ist leer`}>{t`Zieh Dateien hier hinein, um sie hochzuladen.`}</Empty>
          )
        }}
      </Loaded>
      <Dialog open={dialog !== null} onClose={() => setDialog(null)} title={dialog ? WISHES[dialog.kind].title : ''}>
        {dialog && (
          <NameForm
            wish={dialog.kind}
            start={dialog.name}
            onClose={() => setDialog(null)}
            onDone={async (name) => {
              if (dialog.kind === 'folder') return folder.mutateAsync(name)
              if (dialog.kind === 'file') return file.mutateAsync(name).then(() => setFilters({ file: join(path, name) }))
              if (dialog.kind === 'move')
                return move.mutateAsync({ paths: picked, target: name.replace(/^\/+/, ''), name: null }).then(() => setChosen(new Set()))
              return move.mutateAsync({ paths: [join(path, dialog.name)], target: path, name })
            }}
          />
        )}
      </Dialog>
      <Confirm
        asked={doomed !== null}
        onClose={() => setDoomed(null)}
        title={
          doomed?.length === 1
            ? t`${doomed[0]!.split('/').at(-1)} löschen?`
            : t`${plural(doomed?.length ?? 0, t`Eintrag`, t`Einträge`)} löschen?`
        }
        text={t`Das lässt sich nur mit einem Backup zurückholen.`}
        action={t`Löschen`}
        onConfirm={() => remove.mutateAsync(doomed!).then(() => setChosen(new Set()), complain)}
      />
    </div>
  )
}

export function FilesPage() {
  const [search, setFilters] = useFilters()
  const path = search.path ?? ''
  const file = search.file
  const [linking, setLinking] = useState(false)
  return (
    <ServerPage
      area="files"
      title={t`Dateien`}
      actions={() => (
        <Button icon={<HardDriveUpload size={14} />} onClick={() => setLinking(true)}>
          SFTP
        </Button>
      )}
    >
      {(server) => (
        <>
          <SftpDialog server={server} open={linking} onClose={() => setLinking(false)} />
          <div className="flex min-h-8 items-center gap-4 border-t border-line pt-5 pb-4">
            <Crumbs server={server} path={file ?? path} />
          </div>
          {file ? (
            <FileEditor
              server={server}
              path={file}
              onClose={() => setFilters({ file: '', view: '', path: file.split('/').slice(0, -1).join('/') })}
            />
          ) : (
            <FolderView key={path} server={server} path={path} />
          )}
          {!file && path === '' && (
            <p className="pt-6 text-xs text-faint">
              {t`Port, Adresse und der Name der Welt stehen fest in Headland.`}{' '}
              <Link to="/server/$id/einstellungen" params={{ id: server.id }} className="underline underline-offset-4 hover:text-ink">
                {t`Einstellungen öffnen`}
              </Link>
            </p>
          )}
        </>
      )}
    </ServerPage>
  )
}
