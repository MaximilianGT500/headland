import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { HEAP_TITLE, type Heap, type Storage, type Waste, type Weight } from '@shared/storage.ts'
import type { Server } from '@shared/types.ts'
import { SERIES, TONES } from '../charts/tones.ts'
import { send, useApi, useSend } from '../lib/api.ts'
import { bytes, percent, plural } from '../lib/format.ts'
import { say, t } from '../lib/i18n.ts'
import { Button, Checkbox, Select } from '../ui/controls.tsx'
import { Loaded, Section } from '../ui/layout.tsx'
import { complain, Confirm, notify } from '../ui/overlay.tsx'

type Row = { key: Heap | 'backups' | 'drawings'; title: string; bytes: number; tone: string; note: string }

const TONE: Partial<Record<Row['key'], string>> = {
  worlds: SERIES[0],
  content: SERIES[1],
  data: SERIES[2],
  program: SERIES[3],
  backups: SERIES[4],
}
const DAYS = [
  { value: '7', label: t`älter als 7 Tage` },
  { value: '30', label: t`älter als 30 Tage` },
  { value: '90', label: t`älter als 90 Tage` },
  { value: '0', label: t`egal wie alt` },
]
const WASTE: { kind: Waste; title: string; hint: string }[] = [
  { kind: 'logs', title: t`Protokolle`, hint: t`Das laufende bleibt.` },
  { kind: 'reports', title: t`Absturzberichte und Speicherabbilder`, hint: t`Solange du einen Fehler suchst, behalte sie.` },
  { kind: 'drawings', title: t`Gezeichnete Karte`, hint: t`Headland zeichnet sie beim nächsten Öffnen neu.` },
]

const rowsOf = ({ heaps, backups, drawings }: Storage): Row[] =>
  [
    ...heaps.map(({ heap, bytes: size, parts }) => ({
      key: heap,
      title: say(HEAP_TITLE[heap]),
      bytes: size,
      note: parts
        .slice(0, 3)
        .map(({ name, bytes: part }) => t`${name} ${bytes(part)}`)
        .join(', '),
    })),
    { key: 'backups' as const, title: t`Backups`, bytes: backups, note: t`Was sie zusätzlich belegen, liegt neben dem Server` },
    { key: 'drawings' as const, title: t`Gezeichnete Karte`, bytes: drawings, note: t`Bilder der Welt für Headland` },
  ]
    .filter((row) => row.bytes > 0)
    .map((row) => ({ ...row, tone: TONE[row.key] ?? TONES.axis }))
    .sort((a, b) => b.bytes - a.bytes)

function Bar({ rows, total }: { rows: Row[]; total: number }) {
  return (
    <div aria-hidden="true" className="flex h-3 gap-0.5 overflow-hidden rounded-sm">
      {rows.map(({ key, bytes: size, tone }) => (
        <span key={key} className="min-w-0.5" style={{ flexGrow: Math.max(size / total, 0.002), background: tone }} />
      ))}
    </div>
  )
}

export function StorageSection({ server }: { server: Pick<Server, 'id'> }) {
  const area = `servers/${server.id}/storage`
  const [days, setDays] = useState('30')
  const [kinds, setKinds] = useState<Waste[]>(['logs'])
  const storage = useApi<Storage>(area, { days: Number(days) })
  const clean = useSend(() => send<Weight>('POST', `${area}/clean`, { kinds, days: Number(days) }), [area])
  return (
    <Section title={t`Speicherplatz`}>
      <Loaded query={storage}>
        {(data) => {
          const rows = rowsOf(data)
          const total = rows.reduce((sum, row) => sum + row.bytes, 0)
          const chosen = kinds.filter((kind) => data.waste[kind].files > 0)
          const gain = chosen.reduce((sum, kind) => sum + data.waste[kind].bytes, 0)
          return (
            <>
              <p className="num pb-4 text-2xl font-medium tracking-[-0.02em]">{bytes(total)}</p>
              <Bar rows={rows} total={total} />
              <ul className="mt-4 border-t border-line">
                {rows.map(({ key, title, bytes: size, tone, note }) => (
                  <li
                    key={key}
                    className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-3 border-b border-line py-2.5 text-sm sm:grid-cols-[auto_minmax(0,16rem)_minmax(0,1fr)_auto]"
                  >
                    <span aria-hidden="true" className="size-2.5 rounded-xs" style={{ background: tone }} />
                    <span className="truncate font-medium">{title}</span>
                    <span className="truncate text-xs text-faint max-sm:order-last max-sm:col-span-2 max-sm:col-start-2">{note}</span>
                    <span className="num text-soft">
                      {bytes(size)} <span className="text-faint">{percent(size / total)}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-8 pb-3">
                <h3 className="text-sm font-medium">{t`Aufräumen`}</h3>
                <Select label={t`Wie alt`} value={days} options={DAYS} onChange={setDays} />
              </div>
              <ul className="border-t border-line">
                {WASTE.map(({ kind, title, hint }) => {
                  const { bytes: size, files } = data.waste[kind]
                  return (
                    <li key={kind} className="flex items-center gap-3 border-b border-line py-2.5 text-sm">
                      {files === 0 ? (
                        <span className="size-4 shrink-0" />
                      ) : (
                        <Checkbox
                          label={title}
                          checked={kinds.includes(kind)}
                          onChange={(on) => setKinds(on ? [...kinds, kind] : kinds.filter((entry) => entry !== kind))}
                        />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{title}</span>
                        <span className="block text-xs text-faint">{hint}</span>
                      </span>
                      <span className="num text-right text-soft">
                        {files === 0 ? t`Nichts da` : bytes(size)}
                        {files > 0 && <span className="block text-xs text-faint">{plural(files, t`Datei`, t`Dateien`)}</span>}
                      </span>
                    </li>
                  )
                })}
              </ul>
              <div className="pt-4">
                <Confirm
                  trigger={
                    <Button icon={<Trash2 size={14} />} disabled={chosen.length === 0} busy={clean.isPending}>
                      {gain > 0 ? t`${bytes(gain)} freigeben` : t`Aufräumen`}
                    </Button>
                  }
                  title={t`${bytes(gain)} löschen?`}
                  text={t`Die Dateien sind danach weg, auch aus dem Ordner des Servers. In Backups bleiben sie, solange es die gibt.`}
                  action={t`Löschen`}
                  onConfirm={() =>
                    clean.mutateAsync().then(({ bytes: gone, files }) => {
                      notify(t`${bytes(gone)} freigegeben`, t`${plural(files, t`Datei`, t`Dateien`)} gelöscht`)
                    }, complain)
                  }
                />
              </div>
            </>
          )
        }}
      </Loaded>
    </Section>
  )
}
