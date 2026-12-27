import { useNavigate } from '@tanstack/react-router'
import {
  ArrowRightLeft,
  Copy,
  DoorClosed,
  DoorOpen,
  Download,
  FileSearch,
  LayoutTemplate,
  Megaphone,
  MoreHorizontal,
  Share2,
  Trash2,
} from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { may } from '@shared/rights.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { LogHits, NodeInfo, ServerDetail } from '@shared/types.ts'
import { fieldsOf, saveFile, send, useApi, useSend } from '../lib/api.ts'
import { plural } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { Button, CopyButton, Field, Input, SearchField, Select, Switch } from '../ui/controls.tsx'
import { Empty, Loaded } from '../ui/layout.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Drawer, Menu, notify } from '../ui/overlay.tsx'
import { MAIN, placeOptions, useMain, useNodes } from './nodes.ts'
import { has } from './nav.ts'
import { isUp } from './power.tsx'
import { useMe } from './session.tsx'

function CloneDialog({ server, open, onClose }: { server: ServerDetail; open: boolean; onClose: () => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState(t`${server.name} Kopie`)
  const [worlds, setWorlds] = useState(true)
  const clone = useSend(() => send<{ id: string }>('POST', `servers/${server.id}/clone`, { name, worlds }), ['servers'])
  const problems = fieldsOf(clone.error)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    clone.mutate(undefined, {
      onSuccess: ({ id }) => {
        onClose()
        void navigate({ to: `/server/${id}` })
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <Dialog open={open} onClose={onClose} title={t`Server kopieren`}>
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
        <Field label={t`Name`} error={problems.name} hint={t`Die Kopie bekommt einen eigenen Port. Einstellungen und Aufgaben kommen mit.`}>
          {(id) => <Input id={id} value={name} onChange={(event) => setName(event.target.value)} />}
        </Field>
        <div className="flex items-center justify-between gap-4 text-sm">
          {t`Welten mitkopieren`}
          <Switch label={t`Welten mitkopieren`} checked={worlds} onChange={setWorlds} />
        </div>
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={clone.isPending}>
            {t`Kopieren`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function TemplateDialog({ server, open, onClose }: { server: ServerDetail; open: boolean; onClose: () => void }) {
  const [name, setName] = useState(server.name)
  const [text, setText] = useState('')
  const [newest, setNewest] = useState(true)
  const save = useSend(() => send('POST', 'templates', { server: server.id, name, text, newest }), ['templates'])
  const problems = fieldsOf(save.error)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        onClose()
        notify(t`Vorlage angelegt`, t`Du findest sie beim Anlegen eines Servers.`)
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <Dialog open={open} onClose={onClose} title={t`Als Vorlage speichern`}>
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
        <p className="text-sm text-soft">
          {t`Mit dabei sind Software, Einstellungen, Aufgaben und alles, was von Modrinth oder CurseForge stammt. Welten, Spieler und Passwörter nicht.`}
        </p>
        <Field label={t`Name`} error={problems.name}>
          {(id) => <Input id={id} value={name} aria-invalid={Boolean(problems.name)} onChange={(event) => setName(event.target.value)} />}
        </Field>
        <Field label={t`Wofür`} hint={t`Steht beim Anlegen neben dem Namen.`} error={problems.text}>
          {(id) => <Input id={id} value={text} maxLength={300} onChange={(event) => setText(event.target.value)} />}
        </Field>
        <div className="flex items-center justify-between gap-6 text-sm">
          {t`Immer die neueste Version vorschlagen`}
          <Switch label={t`Immer die neueste Version vorschlagen`} checked={newest} onChange={setNewest} />
        </div>
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={save.isPending}>
            {t`Speichern`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function MoveDialog({ server, nodes, open, onClose }: { server: ServerDetail; nodes: NodeInfo[]; open: boolean; onClose: () => void }) {
  const options = placeOptions(
    nodes.filter(({ up }) => up),
    useMain().data,
  ).filter(({ value }) => value !== (server.node?.id ?? MAIN))
  const [picked, setPicked] = useState('')
  const target = options.find(({ value }) => value === picked)?.value ?? options[0]?.value
  const move = useSend(() => send('POST', `servers/${server.id}/move`, { node: target === MAIN ? null : target }), ['servers'])
  return (
    <Dialog open={open} onClose={onClose} title={t`${server.name} umziehen`}>
      <div className="grid grid-cols-1 gap-5">
        <p className="text-sm text-soft">
          {t`Welten, Einstellungen, Backups, Aufgaben und Rechte kommen mit. Läuft der Server, stoppt Headland ihn und startet ihn am neuen Ort wieder.`}
        </p>
        {target ? (
          <Field label={t`Wohin`} hint={t`Ist der Port dort schon vergeben, bekommt er einen neuen.`}>
            {(id) => <Select id={id} label={t`Wohin`} value={target} options={options} onChange={setPicked} className="h-9 w-full" />}
          </Field>
        ) : (
          <p className="text-sm text-wait">{t`Gerade ist kein anderer Node erreichbar.`}</p>
        )}
        <div className="flex justify-end">
          <Button
            look="solid"
            busy={move.isPending}
            disabled={!target}
            onClick={() => move.mutate(undefined, { onSuccess: onClose, onError: complain })}
          >
            {t`Umziehen`}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

function SayDialog({ server, open, onClose }: { server: ServerDetail; open: boolean; onClose: () => void }) {
  const [text, setText] = useState('')
  const say = useSend(() => send('POST', 'say', { text, servers: [server.id] }), [])
  const problems = fieldsOf(say.error)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    say.mutate(undefined, {
      onSuccess: () => {
        setText('')
        onClose()
        notify(t`Nachricht geschickt`)
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <Dialog open={open} onClose={onClose} title={t`Spielern schreiben`}>
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
        <Field label={t`Nachricht`} error={problems.text ?? null} hint={t`Alle, die gerade online sind, sehen sie im Chat.`}>
          {(id) => <Input id={id} value={text} onChange={(event) => setText(event.target.value)} />}
        </Field>
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={say.isPending}>
            {t`Schicken`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function LogSearch({ server }: { server: ServerDetail }) {
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [wanted, setWanted] = useState('')
  const found = useApi<LogHits>(`servers/${server.id}/logs`, { q: wanted }, wanted.length > 1)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setWanted(text.trim())
  }
  return (
    <div className="pt-8">
      <form onSubmit={submit} className="flex gap-2">
        <Input
          aria-label={t`Suchbegriff`}
          value={text}
          placeholder={t`Name, Befehl oder Fehlermeldung`}
          onChange={(event) => setText(event.target.value)}
          autoFocus
          className="flex-1"
        />
        <Button type="submit" look="solid" busy={found.isFetching}>
          {t`Suchen`}
        </Button>
      </form>
      {wanted.length < 2 ? (
        <p className="pt-5 text-sm text-soft">{t`Headland liest alle Logs dieses Servers, auch die gepackten der letzten Wochen.`}</p>
      ) : (
        <Loaded query={found}>
          {({ hits, files, more }) =>
            hits.length === 0 ? (
              <Empty title={t`Kein Treffer`}>{t`In ${plural(files, t`Log`, t`Logs`)} steht dazu nichts.`}</Empty>
            ) : (
              <>
                <p className="num pt-5 pb-2 text-xs text-faint">
                  {more ? t`Die neuesten ${hits.length} Treffer` : plural(hits.length, t`Treffer`, t`Treffer¦mehrere`)}
                </p>
                <ul>
                  {hits.map(({ file, line, text: entry }, index) => (
                    <li key={`${file}:${line}`} className="border-t border-line py-2">
                      {hits[index - 1]?.file !== file && (
                        <button
                          type="button"
                          onClick={() => void navigate({ to: `/server/${server.id}/dateien`, search: { file: `logs/${file}` } as never })}
                          className="pb-1 text-xs text-faint hover:text-ink"
                        >
                          {file}
                        </button>
                      )}
                      <p className="font-mono text-xs leading-5 wrap-anywhere text-soft">{entry}</p>
                    </li>
                  ))}
                </ul>
              </>
            )
          }
        </Loaded>
      )}
    </div>
  )
}

function ShareDialog({ server, open, onClose }: { server: ServerDetail; open: boolean; onClose: () => void }) {
  const share = useSend(() => send<{ url: string }>('POST', `servers/${server.id}/logs/share`), [])
  const url = share.data?.url
  return (
    <Dialog open={open} onClose={onClose} title={t`Log teilen`}>
      <div className="grid grid-cols-1 gap-5 text-sm">
        <p className="text-soft">
          {t`Das aktuelle Log landet auf mclo.gs. Wer den Link kennt, kann es lesen. IP-Adressen macht Headland vorher unkenntlich.`}
        </p>
        {url ? (
          <div className="flex items-center gap-2 rounded-md border border-edge py-1.5 pr-1.5 pl-3">
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 flex-1 truncate font-mono text-xs underline underline-offset-4"
            >
              {url}
            </a>
            <CopyButton text={url} />
          </div>
        ) : (
          <div className="flex justify-end">
            <Button look="solid" busy={share.isPending} onClick={() => share.mutate(undefined, { onError: complain })}>
              {t`Hochladen`}
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  )
}

function MaintenanceDialog({ server, open, onClose }: { server: ServerDetail; open: boolean; onClose: () => void }) {
  const [text, setText] = useState('')
  const begin = useSend(() => send('POST', `servers/${server.id}/maintenance`, { on: true, text }), [`servers/${server.id}`, 'servers'])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    begin.mutate(undefined, { onSuccess: onClose, onError: complain })
  }
  return (
    <Dialog open={open} onClose={onClose} title={t`Wartung beginnen`}>
      <form onSubmit={submit} className="grid grid-cols-1 gap-5">
        <p className="text-sm text-soft">
          {t`Der Server stoppt. In der Serverliste steht dein Text, und wer beitreten will, sieht ihn auch. Starten beendet die Wartung.`}
        </p>
        <Field label={t`Text für Spieler`} hint={t`Leer lassen für den üblichen Hinweis.`}>
          {(id) => (
            <Input
              id={id}
              value={text}
              maxLength={120}
              placeholder={t`Um acht geht es weiter`}
              onChange={(event) => setText(event.target.value)}
            />
          )}
        </Field>
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={begin.isPending}>
            {t`Wartung beginnen`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function More({ server }: { server: ServerDetail }) {
  const me = useMe()
  const navigate = useNavigate()
  const [open, setOpen] = useState<'clone' | 'template' | 'say' | 'move' | 'logs' | 'share' | 'close' | 'remove' | null>(null)
  const end = useSend(() => send('POST', `servers/${server.id}/maintenance`, { on: false }), [`servers/${server.id}`, 'servers'])
  const nodes = useNodes()
  const remove = useSend(() => send('DELETE', `servers/${server.id}`), ['servers', 'overview'], `servers/${server.id}`)
  const proxy = SOFTWARE_INFO[server.software].proxy
  const items = [
    ...(may(server, 'players') && !proxy
      ? [
          {
            label: t`Spielern schreiben`,
            icon: <Megaphone size={14} />,
            onPick: () => setOpen('say' as const),
            off: server.state !== 'running',
          },
        ]
      : []),
    ...(may(server, 'files')
      ? [
          {
            label: t`Log herunterladen`,
            icon: <Download size={14} />,
            onPick: () => saveFile(`servers/${server.id}/files/download?path=logs/latest.log`),
          },
        ]
      : []),
    ...(may(server, 'console')
      ? [
          { label: t`Logs durchsuchen`, icon: <FileSearch size={14} />, onPick: () => setOpen('logs' as const) },
          { label: t`Log teilen`, icon: <Share2 size={14} />, onPick: () => setOpen('share' as const) },
        ]
      : []),
    ...(may(server, 'settings') && !server.proxy
      ? [
          server.state === 'closed'
            ? { label: t`Wartung beenden`, icon: <DoorOpen size={14} />, onPick: () => end.mutate(undefined, { onError: complain }) }
            : { label: t`Wartung beginnen`, icon: <DoorClosed size={14} />, onPick: () => setOpen('close' as const) },
        ]
      : []),
    ...(has(me, 'create') && may(server, 'files')
      ? [{ label: t`Kopieren`, icon: <Copy size={14} />, onPick: () => setOpen('clone' as const), off: isUp(server) }]
      : []),
    ...(has(me, 'create') && server.level === 'manage' && server.software !== 'custom'
      ? [{ label: t`Als Vorlage speichern`, icon: <LayoutTemplate size={14} />, onPick: () => setOpen('template' as const) }]
      : []),
    ...(has(me, 'nodes') && (nodes.data ?? []).length > 0
      ? [{ label: t`Umziehen`, icon: <ArrowRightLeft size={14} />, onPick: () => setOpen('move' as const) }]
      : []),
    ...(server.owner || (server.level === 'manage' && has(me, 'create'))
      ? [null, { label: t`Löschen`, icon: <Trash2 size={14} />, onPick: () => setOpen('remove' as const), danger: true }]
      : []),
  ]
  if (items.length === 0) return null
  return (
    <>
      <Menu label={t`Mehr`} trigger={<Button look="quiet" aria-label={t`Mehr`} icon={<MoreHorizontal size={16} />} />} items={items} />
      <CloneDialog server={server} open={open === 'clone'} onClose={() => setOpen(null)} />
      <TemplateDialog server={server} open={open === 'template'} onClose={() => setOpen(null)} />
      <MoveDialog server={server} nodes={nodes.data ?? []} open={open === 'move'} onClose={() => setOpen(null)} />
      <Drawer open={open === 'logs'} onClose={() => setOpen(null)} title={t`Logs durchsuchen`}>
        {open === 'logs' && <LogSearch server={server} />}
      </Drawer>
      <ShareDialog key={open === 'share' ? 'offen' : 'zu'} server={server} open={open === 'share'} onClose={() => setOpen(null)} />
      <MaintenanceDialog server={server} open={open === 'close'} onClose={() => setOpen(null)} />
      <SayDialog server={server} open={open === 'say'} onClose={() => setOpen(null)} />
      <Confirm
        asked={open === 'remove'}
        onClose={() => setOpen(null)}
        title={t`${server.name} löschen?`}
        text={t`Welten, Einstellungen und alle Backups dieses Servers verschwinden. Das lässt sich nicht zurücknehmen.`}
        action={t`Löschen`}
        onConfirm={() =>
          remove.mutateAsync().then(() => {
            notify(t`Server gelöscht`, server.name)
            void navigate({ to: '/server' })
          }, complain)
        }
      />
    </>
  )
}
