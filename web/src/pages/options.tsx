import { Plus, X } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { PROPERTIES, PROPERTY_GROUPS, MANAGED, type Property } from '@shared/properties.ts'
import { compareVersions, JAVA_VERSIONS, SOFTWARE, SOFTWARE_INFO, type Software } from '@shared/software.ts'
import type { CrashRule, ExtraPort, Host, Job, Listing, PlayerButton, ReadyFile, ServerDetail, ServerSettings } from '@shared/types.ts'
import { may } from '@shared/rights.ts'
import { isUp } from '../app/power.tsx'
import { MotdEditor } from '../app/motd.tsx'
import { ServerPage, useServerJob } from '../app/server.tsx'
import { has } from '../app/nav.ts'
import { useMe } from '../app/session.tsx'
import { fieldsOf, pictureOf, send, upload, useApi, useSend } from '../lib/api.ts'
import { gigabytes } from '../lib/format.ts'
import { leftOf } from '../lib/drafts.ts'
import { useFilters } from '../lib/search.ts'
import { settingsOf } from '../lib/settings.ts'
import { rich, say, t } from '../lib/i18n.ts'
import { PROFILE, PROFILES, SOFTWARE_NAME } from '../lib/words.ts'
import { Button, CopyButton, DropZone, Input, SearchField, SecretInput, Segments, Select, Switch, Textarea } from '../ui/controls.tsx'
import { Empty, Facts, Loaded, Notice, Raw, SaveBar, Section, Setting, Tabs } from '../ui/layout.tsx'
import { Picture, StatusMark, type Tone } from '../ui/marks.tsx'
import { complain, Confirm, notify } from '../ui/overlay.tsx'
import { AuditTable } from './audit.tsx'
import { memoryOptions, SoftwarePicker, VersionFields } from './create.tsx'

const CRASH: { value: CrashRule; label: string }[] = [
  { value: 'stay', label: t`Aus lassen` },
  { value: 'once', label: t`Einmal neu starten` },
  { value: 'always', label: t`Immer neu starten` },
]
const SLEEP = [0, 5, 10, 15, 30, 60, 120].map((value) => ({
  value: String(value),
  label: value === 0 ? t`Nie` : value < 60 ? t`Nach ${value} Minuten` : value === 60 ? t`Nach einer Stunde` : t`Nach ${value / 60} Stunden`,
}))
const PROTOCOLS: { value: ExtraPort['protocol']; label: string }[] = [
  { value: 'tcp', label: 'TCP' },
  { value: 'udp', label: 'UDP' },
]
const LISTINGS: { value: Listing; label: string }[] = [
  { value: 'no', label: t`Nicht zeigen` },
  { value: 'count', label: t`Mit Spielerzahl` },
  { value: 'names', label: t`Mit Spielernamen` },
]
const BUILDS: Software[] = ['paper', 'purpur', 'folia', 'velocity']
const ICON_SIDE = 64

async function iconFrom(file: File): Promise<Blob> {
  const picture = await createImageBitmap(file, { resizeWidth: ICON_SIDE, resizeHeight: ICON_SIDE, resizeQuality: 'high' }).catch(() => {
    throw new Error(t`Das ist kein Bild, das der Browser lesen kann`)
  })
  const sheet = document.createElement('canvas')
  sheet.width = ICON_SIDE
  sheet.height = ICON_SIDE
  sheet.getContext('2d')!.drawImage(picture, 0, 0)
  return new Promise((done, fail) =>
    sheet.toBlob((blob) => (blob ? done(blob) : fail(new Error(t`Das Bild lässt sich nicht umwandeln`))), 'image/png'),
  )
}

function IconSetting({ server }: { server: ServerDetail }) {
  const [version, setVersion] = useState(0)
  const picker = useRef<HTMLInputElement>(null)
  const save = useSend(
    async (file: File) => upload('PUT', `servers/${server.id}/files/upload?path=server-icon.png`, await iconFrom(file), () => undefined),
    [],
  )
  return (
    <Setting
      title={t`Bild in der Serverliste`}
      hint={t`Headland verkleinert es auf 64 mal 64 Pixel. Es erscheint nach dem nächsten Start.`}
    >
      {() => (
        <span className="flex items-center gap-3">
          <Picture src={pictureOf(`servers/${server.id}/icon?v=${version}`)} name={server.name} size={40} />
          <Button busy={save.isPending} onClick={() => picker.current?.click()}>
            {t`Bild wählen`}
          </Button>
          <input
            ref={picker}
            type="file"
            accept="image/*"
            aria-label={t`Bild wählen`}
            className="hidden"
            onChange={(event) => {
              const [file] = event.target.files ?? []
              event.target.value = ''
              if (file) save.mutate(file, { onSuccess: () => setVersion((before) => before + 1), onError: complain })
            }}
          />
        </span>
      )}
    </Setting>
  )
}

function Rows<T>({
  items,
  onChange,
  fresh,
  add,
  empty,
  children,
}: {
  items: T[]
  onChange: (items: T[]) => void
  fresh: T
  add: string
  empty: string
  children: (item: T, change: (item: T) => void, index: number) => ReactNode
}) {
  return (
    <div>
      {items.length > 0 ? (
        <ul className="border-t border-line">
          {items.map((item, index) => (
            <li key={index} className="flex items-start gap-2 border-b border-line py-2.5">
              <div className="flex min-w-0 flex-1 flex-wrap items-start gap-2">
                {children(item, (next) => onChange(items.with(index, next)), index)}
              </div>
              <Button look="quiet" aria-label={t`Entfernen`} icon={<X size={14} />} onClick={() => onChange(items.toSpliced(index, 1))} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-soft">{empty}</p>
      )}
      <Button className="mt-3" icon={<Plus size={14} />} onClick={() => onChange([...items, fresh])}>
        {add}
      </Button>
    </div>
  )
}

const Problem = ({ text }: { text: string | undefined }) => (text ? <p className="basis-full text-xs text-fail">{text}</p> : null)

function General({ server }: { server: ServerDetail }) {
  const [patch, setPatch] = useState<Partial<ServerSettings>>({})
  const me = useMe()
  const host = useApi<Host>('host', { node: has(me, 'nodes') || has(me, 'create') || me.quota ? server.node?.id : undefined })
  const save = useSend(() => send<{ restart: boolean }>('PUT', `servers/${server.id}`, draft), [`servers/${server.id}`, 'servers', 'host'])
  const draft = { ...settingsOf(server), ...patch }
  const change = (next: Partial<ServerSettings>) => setPatch((before) => ({ ...before, ...next }))
  const problems = fieldsOf(save.error)
  const { proxy } = SOFTWARE_INFO[server.software]
  const store = () =>
    save.mutate(undefined, {
      onSuccess: ({ restart }) => {
        setPatch((now) => leftOf(now, patch))
        notify(t`Gespeichert`, restart ? t`Ein Teil davon gilt erst nach einem Neustart.` : undefined)
      },
      onError: (error) => complain(Object.keys(fieldsOf(error)).length > 0 ? new Error(t`Prüf die markierten Felder.`) : error),
    })
  const number = (key: 'cpus' | 'keepLast' | 'keepDaily' | 'keepWeekly', label: string, unit?: string) => (id: string) => (
    <span className="flex items-center gap-2.5 text-sm text-soft">
      <Input
        id={id}
        inputMode="decimal"
        aria-label={label}
        value={String(draft[key]).replace('.', ',')}
        aria-invalid={Boolean(problems[key])}
        onChange={(event) => change({ [key]: event.target.value.replace(',', '.') as unknown as number })}
        className="num w-20 text-right"
      />
      {unit}
    </span>
  )
  const toggle = (key: 'autostart' | 'autoUpdate' | 'backupOnStop', label: string) => (id: string) => (
    <Switch id={id} label={label} checked={draft[key]} onChange={(on) => change({ [key]: on })} />
  )

  return (
    <>
      <Section title={t`Allgemein`} first>
        <Setting title={t`Name`} error={problems.name}>
          {(id) => (
            <Input
              id={id}
              value={draft.name}
              aria-invalid={Boolean(problems.name)}
              onChange={(event) => change({ name: event.target.value })}
              className="w-44 sm:w-72"
            />
          )}
        </Setting>
        <Setting title={t`Gruppe`} hint={t`Ordnet die Liste der Server.`} error={problems.group}>
          {(id) => (
            <Input
              id={id}
              value={draft.group ?? ''}
              placeholder={t`Ohne Gruppe`}
              onChange={(event) => change({ group: event.target.value })}
              className="w-44 sm:w-72"
            />
          )}
        </Setting>
        <IconSetting server={server} />
        <Setting wide title={t`Notiz`} hint={t`Steht auf der Seite des Servers, für alle, die ihn sehen dürfen.`} error={problems.note}>
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              value={draft.note}
              placeholder={t`Karte bis Ostern nicht anfassen`}
              onChange={(event) => change({ note: event.target.value })}
            />
          )}
        </Setting>
      </Section>

      <Section title={t`Erreichbar unter`}>
        <Setting
          title={t`Port`}
          hint={
            server.proxy ? t`Spieler kommen über den Proxy. Der Port bleibt so lange zu.` : t`Mit 25565 brauchen Spieler nur die Adresse.`
          }
          error={problems.port}
        >
          {(id) => (
            <Input
              id={id}
              inputMode="numeric"
              value={draft.port}
              aria-invalid={Boolean(problems.port)}
              onChange={(event) => change({ port: event.target.value as unknown as number })}
              className="num w-28 text-right"
            />
          )}
        </Setting>
        <div className="pt-4">
          <h3 className="text-sm font-medium">{t`Weitere Ports`}</h3>
          <p className="max-w-prose pb-3 text-xs text-faint">
            {t`Zum Beispiel für Sprachchat, eine Karte im Browser oder Abstimmungen. Trag denselben Port in der Einstellung des Mods oder Plugins ein.`}
          </p>
          <Rows<ExtraPort>
            items={draft.extraPorts}
            onChange={(extraPorts) => change({ extraPorts })}
            fresh={{ port: 24454, protocol: 'udp', note: '' }}
            add={t`Port hinzufügen`}
            empty={t`Keine weiteren Ports.`}
          >
            {(entry, set, index) => (
              <>
                <Input
                  inputMode="numeric"
                  aria-label={t`Port`}
                  value={entry.port}
                  aria-invalid={Boolean(problems[`extraPorts.${index}.port`])}
                  onChange={(event) => set({ ...entry, port: event.target.value as unknown as number })}
                  className="num h-8 w-24 text-right"
                />
                <Segments
                  label={t`Protokoll`}
                  value={entry.protocol}
                  options={PROTOCOLS}
                  onChange={(protocol) => set({ ...entry, protocol })}
                />
                <Input
                  aria-label={t`Wofür`}
                  placeholder={t`Wofür?`}
                  value={entry.note}
                  onChange={(event) => set({ ...entry, note: event.target.value })}
                  className="h-8 w-40 flex-1"
                />
                <Problem text={problems[`extraPorts.${index}.port`]} />
              </>
            )}
          </Rows>
        </div>
      </Section>

      <Section title={t`Rechner`}>
        <Setting
          title={t`Arbeitsspeicher`}
          hint={t`Mehr belegt der Server nie. Java bekommt davon ${gigabytes(server.installed.heap)}, der Rest ist für alles daneben.`}
          error={problems.memory}
        >
          {(id) => (
            <Select
              id={id}
              label={t`Arbeitsspeicher`}
              value={String(draft.memory)}
              options={memoryOptions(host.data, Number(draft.memory))}
              onChange={(memory) => change({ memory: Number(memory) })}
              className="h-9 min-w-28"
            />
          )}
        </Setting>
        <Setting
          title={t`CPU begrenzen`}
          hint={t`So viele Kerne darf der Server höchstens auslasten. 0 heißt ohne Grenze.`}
          error={problems.cpus}
        >
          {number('cpus', t`CPU begrenzen`, t`Kerne`)}
        </Setting>
        <Setting title={t`Kerne festlegen`} hint={t`Zum Beispiel 0-3 oder 0,2,4. Leer nimmt alle.`} error={problems.cores}>
          {(id) => (
            <Input
              id={id}
              value={draft.cores}
              placeholder={t`Alle`}
              aria-invalid={Boolean(problems.cores)}
              onChange={(event) => change({ cores: event.target.value })}
              className="num w-28 text-right font-mono"
            />
          )}
        </Setting>
      </Section>

      <Section title={t`Verhalten`}>
        <Setting title={t`Nach einem Neustart des Rechners weiterlaufen`} hint={t`Gilt nur, wenn der Server vorher an war.`}>
          {toggle('autostart', t`Nach einem Neustart des Rechners weiterlaufen`)}
        </Setting>
        <Setting title={t`Nach einem Absturz`} hint={t`Nach fünf Abstürzen in einer Stunde lässt Headland ihn aus.`}>
          {(id) => (
            <Select
              id={id}
              label={t`Nach einem Absturz`}
              value={draft.crash}
              options={CRASH}
              onChange={(crash) => change({ crash })}
              className="h-9"
            />
          )}
        </Setting>
        {!proxy && !server.proxy && (
          <Setting
            title={t`Schlafen, wenn niemand da ist`}
            hint={t`Der Server geht aus und braucht keinen Arbeitsspeicher mehr. Will jemand beitreten, wacht er auf. Ohne Whitelist wecken ihn auch Fremde.`}
          >
            {(id) => (
              <Select
                id={id}
                label={t`Schlafen, wenn niemand da ist`}
                value={String(draft.sleep)}
                options={
                  SLEEP.some(({ value }) => value === String(draft.sleep))
                    ? SLEEP
                    : [...SLEEP, { value: String(draft.sleep), label: t`Nach ${draft.sleep} Minuten` }]
                }
                onChange={(sleep) => change({ sleep: Number(sleep) })}
                className="h-9"
              />
            )}
          </Setting>
        )}
        {BUILDS.includes(server.software) && (
          <Setting
            title={t`Neue Builds installieren`}
            hint={t`Holt beim Start den neuesten Build von ${SOFTWARE_NAME[server.software]}. Die Version von Minecraft bleibt.`}
          >
            {toggle('autoUpdate', t`Neue Builds installieren`)}
          </Setting>
        )}
      </Section>

      <Section title={t`Backups`}>
        <Setting title={t`Beim Stoppen sichern`}>{toggle('backupOnStop', t`Beim Stoppen sichern`)}</Setting>
        <Setting title={t`Letzte behalten`} error={problems.keepLast}>
          {number('keepLast', t`Letzte behalten`, t`Backups`)}
        </Setting>
        <Setting title={t`Täglich eins behalten`} error={problems.keepDaily}>
          {number('keepDaily', t`Täglich eins behalten`, t`Tage`)}
        </Setting>
        <Setting title={t`Wöchentlich eins behalten`} error={problems.keepWeekly}>
          {number('keepWeekly', t`Wöchentlich eins behalten`, t`Wochen`)}
        </Setting>
        <Setting
          wide
          title={t`Auslassen`}
          hint={t`Je Zeile ein Ordner oder eine Datei, zum Beispiel dynmap/web. Logs und Zwischenspeicher lässt Headland immer weg.`}
          error={problems.skipInBackup}
        >
          {(id) => (
            <Textarea
              id={id}
              value={draft.skipInBackup}
              onChange={(event) => change({ skipInBackup: event.target.value })}
              className="font-mono text-xs"
            />
          )}
        </Setting>
      </Section>

      <Section title="Java">
        <Setting title={t`Version`} hint={t`Diese Version von Minecraft braucht Java ${server.installed.neededJava}.`}>
          {(id) => (
            <Select
              id={id}
              label={t`Version von Java`}
              value={String(draft.java ?? '')}
              options={[
                { value: '', label: t`Automatisch (${server.installed.neededJava})` },
                ...JAVA_VERSIONS.map((value) => ({ value: String(value), label: t`Java ${value}` })),
              ]}
              onChange={(value) => change({ java: value ? Number(value) : null })}
              className="h-9"
            />
          )}
        </Setting>
        <Setting
          title={t`Öffentliche Statusseite`}
          hint={t`Zeigt ohne Anmeldung, ob der Server läuft. Die Seite findest du unter Einstellungen.`}
        >
          {(id) => (
            <Select
              id={id}
              label={t`Öffentliche Statusseite`}
              value={draft.listed}
              options={LISTINGS}
              onChange={(listed) => change({ listed })}
              className="h-9"
            />
          )}
        </Setting>
        <Setting title={t`Speicherbereinigung`} hint={PROFILE[draft.profile].hint}>
          {() => (
            <Segments label={t`Speicherbereinigung`} value={draft.profile} options={PROFILES} onChange={(profile) => change({ profile })} />
          )}
        </Setting>
        <Setting wide title={t`Eigene Schalter`} hint={t`Kommen hinter die von Headland.`} error={problems.flags}>
          {(id) => (
            <Textarea
              id={id}
              value={draft.flags}
              aria-invalid={Boolean(problems.flags)}
              placeholder="-Dbeispiel=true"
              onChange={(event) => change({ flags: event.target.value })}
              className="font-mono text-xs"
            />
          )}
        </Setting>
        <div className="pt-4">
          <div className="flex items-center gap-1 pb-1 text-sm font-medium">
            {t`So startet er`}
            <CopyButton text={server.installed.command} label={t`Startbefehl kopieren`} />
          </div>
          <Raw>{server.installed.command}</Raw>
        </div>
      </Section>

      {!proxy && (
        <Section title={t`Knöpfe bei Spielern`}>
          <p className="max-w-prose pb-4 text-sm text-soft">
            {rich(t`Sie erscheinen im Menü jedes Spielers und führen einen Befehl aus. <0/> steht für den Namen.`, [
              <span className="font-mono text-xs">{'{player}'}</span>,
            ])}
          </p>
          <Rows<PlayerButton>
            items={draft.buttons}
            onChange={(buttons) => change({ buttons })}
            fresh={{ label: t`Heilen`, command: 'effect give {player} minecraft:instant_health' }}
            add={t`Knopf hinzufügen`}
            empty={t`Noch keine Knöpfe.`}
          >
            {(entry, set, index) => (
              <>
                <Input
                  aria-label={t`Name des Knopfs`}
                  placeholder={t`Name`}
                  value={entry.label}
                  aria-invalid={Boolean(problems[`buttons.${index}.label`])}
                  onChange={(event) => set({ ...entry, label: event.target.value })}
                  className="h-8 w-36"
                />
                <Input
                  aria-label={t`Befehl`}
                  placeholder={t`Befehl`}
                  value={entry.command}
                  aria-invalid={Boolean(problems[`buttons.${index}.command`])}
                  onChange={(event) => set({ ...entry, command: event.target.value })}
                  className="h-8 w-56 flex-1 font-mono"
                />
                <Problem text={problems[`buttons.${index}.label`] ?? problems[`buttons.${index}.command`]} />
              </>
            )}
          </Rows>
        </Section>
      )}
      <SaveBar open={Object.keys(patch).length > 0} busy={save.isPending} onSave={store} onReset={() => setPatch({})} />
    </>
  )
}

function PropertyControl({ property, value, onChange }: { property: Property; value: string; onChange: (value: string) => void }) {
  const title = say(property.title)
  switch (property.kind) {
    case 'switch':
      return <Switch label={title} checked={value === 'true'} onChange={(on) => onChange(String(on))} />
    case 'choice': {
      const options = property.options.map(([entry, label]) => ({ value: entry, label: say(label) }))
      return (
        <Select
          label={title}
          value={value}
          options={options.some((option) => option.value === value) ? options : [...options, { value, label: value }]}
          onChange={onChange}
          className="h-9 min-w-36"
        />
      )
    }
    case 'number':
      return (
        <span className="flex items-center gap-2.5 text-sm text-soft">
          <Input
            aria-label={title}
            inputMode="numeric"
            value={value}
            onChange={(event) => onChange(event.target.value.replace(/(?!^-)[^\d]/g, ''))}
            className="num w-28 text-right"
          />
          {say(property.unit)}
        </span>
      )
    case 'secret':
      return <SecretInput aria-label={title} value={value} onChange={(event) => onChange(event.target.value)} className="w-56" />
    default:
      return property.long ? (
        <Textarea
          aria-label={title}
          value={value}
          rows={2}
          onChange={(event) => onChange(event.target.value.split('\n').slice(0, 2).join('\n'))}
          className="min-h-16 font-mono text-xs"
        />
      ) : (
        <Input aria-label={title} value={value} onChange={(event) => onChange(event.target.value)} className="w-56 sm:w-72" />
      )
  }
}

const FULL_FILE = 20

function Game({ server }: { server: ServerDetail }) {
  const [text, setText] = useState('')
  const [patch, setPatch] = useState<Record<string, string>>({})
  const area = `servers/${server.id}/properties`
  const properties = useApi<Record<string, string>>(area)
  const save = useSend(() => send<{ restart: boolean }>('PUT', area, patch), [area, `servers/${server.id}`])
  const store = () =>
    save.mutate(undefined, {
      onSuccess: ({ restart }) => {
        setPatch((now) => leftOf(now, patch))
        notify(t`Gespeichert`, restart ? t`Es gilt nach einem Neustart.` : undefined)
      },
      onError: complain,
    })
  return (
    <Loaded query={properties}>
      {(stored) => {
        const known = Object.keys(stored).length >= FULL_FILE
        const wanted = text.toLowerCase()
        const fits = (...parts: string[]) => parts.join(' ').toLowerCase().includes(wanted)
        const change = (key: string, value: string) =>
          setPatch((before) => {
            const { [key]: _old, ...rest } = before
            return value === (stored[key] ?? PROPERTIES.get(key)?.usual ?? '') ? rest : { ...rest, [key]: value }
          })
        const groups = PROPERTY_GROUPS.map(({ title, items }) => ({
          title: say(title),
          items: items.filter(({ key, title: name, hint }) => (!known || key in stored) && fits(key, say(name), say(hint))),
        })).filter(({ items }) => items.length > 0)
        const others = Object.keys(stored)
          .filter((key) => !PROPERTIES.has(key) && !(MANAGED as readonly string[]).includes(key) && fits(key))
          .sort()
        return (
          <>
            <SearchField value={text} onChange={setText} placeholder={t`Einstellung suchen`} className="mb-2 w-full sm:w-72" />
            {!known && <p className="pt-3 text-sm text-faint">{t`Nach dem ersten Start steht hier nur noch, was deine Version kennt.`}</p>}
            {groups.map(({ title, items }) => (
              <Section key={title} title={title} first className="pt-5">
                {items.map((property) => {
                  const value = patch[property.key] ?? stored[property.key] ?? property.usual
                  return (
                    <Setting
                      key={property.key}
                      title={say(property.title)}
                      hint={say(property.hint)}
                      wide={property.kind === 'text' && property.long === true}
                    >
                      {() =>
                        property.key === 'motd' ? (
                          <MotdEditor server={server} value={value} onChange={(next) => change(property.key, next)} />
                        ) : (
                          <PropertyControl property={property} value={value} onChange={(next) => change(property.key, next)} />
                        )
                      }
                    </Setting>
                  )
                })}
              </Section>
            ))}
            {others.length > 0 && (
              <Section title={t`Weitere`} first className="pt-5">
                {others.map((key) => (
                  <Setting key={key} title={key}>
                    {(id) => (
                      <Input
                        id={id}
                        value={patch[key] ?? stored[key] ?? ''}
                        onChange={(event) => change(key, event.target.value)}
                        className="w-44 font-mono sm:w-72"
                      />
                    )}
                  </Setting>
                ))}
              </Section>
            )}
            {groups.length === 0 && others.length === 0 && (
              <Empty title={t`Dazu gibt es keine Einstellung`} action={<Button onClick={() => setText('')}>{t`Suche leeren`}</Button>} />
            )}
            <SaveBar open={Object.keys(patch).length > 0} busy={save.isPending} onSave={store} onReset={() => setPatch({})} />
          </>
        )
      }}
    </Loaded>
  )
}

const STANDS: Record<ReadyFile['state'], { tone: Tone; title: string }> = {
  ready: { tone: 'ok', title: t`Bereit` },
  missing: { tone: 'fail', title: t`Noch nicht` },
  unknown: { tone: 'off', title: t`Unbekannt` },
}

function Ready({ server, version }: { server: ServerDetail; version: string }) {
  const check = useSend(() => send<ReadyFile[]>('POST', `servers/${server.id}/content/ready`, { version }), [])
  const files = check.data
  const word = SOFTWARE_INFO[server.software].content === 'mod' ? t`Mods` : t`Plugins`
  const of = (state: ReadyFile['state']) => (files ?? []).filter((file) => file.state === state)
  return (
    <Section
      title={t`Machen deine ${word} mit?`}
      actions={
        <Button busy={check.isPending} onClick={() => check.mutate(undefined, { onError: complain })}>
          {files ? t`Noch einmal prüfen` : t`Für ${version} prüfen`}
        </Button>
      }
    >
      {!files ? (
        <p className="max-w-prose text-sm text-soft">
          {t`Headland fragt bei Modrinth und CurseForge nach, ob es zu jeder Datei schon eine Version für ${version} gibt.`}
        </p>
      ) : files.length === 0 ? (
        <p className="text-sm text-soft">{t`Hier ist nichts installiert, dem Wechsel steht nichts im Weg.`}</p>
      ) : (
        <>
          <p className="pb-4 text-lg">
            {of('missing').length === 0 && of('unknown').length === 0
              ? t`Alle ${files.length} sind bereit.`
              : t`${of('ready').length} von ${files.length} sind bereit.`}
          </p>
          <ul className="grid gap-x-10 border-t border-line md:grid-cols-2">
            {(['missing', 'unknown', 'ready'] as const).flatMap(of).map((file) => (
              <li key={file.path} className="flex items-baseline gap-3 border-b border-line py-2 text-sm">
                {file.page ? (
                  <a href={file.page} target="_blank" rel="noreferrer" className="min-w-0 truncate underline-offset-4 hover:underline">
                    {file.name}
                  </a>
                ) : (
                  <span className="min-w-0 truncate">{file.name}</span>
                )}
                <span className="ml-auto shrink-0 text-xs text-faint">{file.number}</span>
                <StatusMark {...STANDS[file.state]} />
              </li>
            ))}
          </ul>
          {of('ready').length > 0 && (
            <p className="max-w-prose pt-4 text-sm text-faint">{t`Nach dem Wechsel holst du die passenden Dateien unter ${word} mit „Alle aktualisieren“.`}</p>
          )}
        </>
      )}
    </Section>
  )
}

function Version({ server }: { server: ServerDetail }) {
  const proxy = SOFTWARE_INFO[server.software].proxy
  const [software, setSoftware] = useState(server.software)
  const [version, setVersion] = useState(server.version)
  const [loader, setLoader] = useState('')
  const [backup, setBackup] = useState(true)
  const [file, setFile] = useState<File | null>(null)
  const job = useServerJob(server.id)
  const change = useSend(async () => {
    if (software === 'custom' && file) await upload('PUT', `servers/${server.id}/files/upload?path=server.jar`, file, () => undefined)
    return send<{ job: Job }>('POST', `servers/${server.id}/software`, {
      software,
      version: software === 'custom' ? '' : version,
      loader: loader || null,
      backup,
    })
  }, [`servers/${server.id}`, 'servers'])
  const info = SOFTWARE_INFO[server.software]
  const next = SOFTWARE_INFO[software]
  const older = !proxy && software !== 'custom' && server.version !== '' && compareVersions(version, server.version) < 0
  const moved = next.content !== info.content
  const lacksFile = software === 'custom' && !file
  return (
    <>
      <Section title={t`Installiert`} first>
        <Facts
          items={[
            [t`Software`, SOFTWARE_NAME[server.software]],
            [t`Version`, server.version || t`Unbekannt`],
            ...(server.loader ? [[t`Loader`, server.loader] as [string, string]] : []),
            ...(server.installed.build ? [[t`Build`, server.installed.build] as [string, string]] : []),
            ['Java', String(server.installed.java)],
          ]}
        />
      </Section>
      <Section title={t`Wechseln zu`}>
        {!proxy && (
          <div className="pb-6">
            <SoftwarePicker
              value={software}
              options={SOFTWARE.filter((entry) => !SOFTWARE_INFO[entry].proxy)}
              onChange={(entry) => {
                setSoftware(entry)
                setLoader('')
              }}
            />
          </div>
        )}
        {software === 'custom' ? (
          file ? (
            <p className="text-sm">{rich(t`<0>${file.name}</0> ersetzt die server.jar.`, [<span className="font-medium" />])}</p>
          ) : (
            <DropZone
              accept=".jar"
              title={t`Deine server.jar`}
              hint={t`Headland liest daraus die Version und das nötige Java.`}
              onFiles={([first]) => setFile(first ?? null)}
            />
          )
        ) : (
          <VersionFields software={software} version={version} loader={loader} onVersion={setVersion} onLoader={setLoader} />
        )}
      </Section>
      {!proxy &&
        !moved &&
        info.content &&
        software !== 'custom' &&
        version !== server.version &&
        version !== '' &&
        may(server, 'content') && <Ready key={version} server={server} version={version} />}
      {older && (
        <Notice tone="wait" title={t`Das ist eine ältere Version`}>
          {t`Minecraft öffnet keine Welt, die schon mit einer neueren Version gespeichert wurde. Leg unter Welten eine neue an oder stell ein altes Backup wieder her.`}
        </Notice>
      )}
      {moved && info.content && (
        <Notice
          tone="wait"
          title={info.content === 'mod' ? t`${SOFTWARE_NAME[software]} lädt keine Mods` : t`${SOFTWARE_NAME[software]} lädt keine Plugins`}
        >
          {t`Die Dateien bleiben im Ordner ${info.folder} liegen, tun dort aber nichts mehr.`}{' '}
          {info.content === 'mod' && t`Blöcke aus Mods verschwinden aus der Welt.`}
        </Notice>
      )}
      <Section>
        <Setting title={t`Vorher sichern`} hint={t`Damit kommst du jederzeit zurück.`}>
          {(id) => <Switch id={id} label={t`Vorher sichern`} checked={backup} onChange={setBackup} />}
        </Setting>
        <div className="flex flex-wrap items-center justify-end gap-4 pt-5">
          {isUp(server) ? (
            <span className="text-sm text-faint">{t`Dafür muss der Server aus sein.`}</span>
          ) : lacksFile ? (
            <span className="text-sm text-faint">{t`Es fehlt noch die Datei.`}</span>
          ) : null}
          <Confirm
            trigger={
              <Button look="solid" disabled={isUp(server) || Boolean(job) || lacksFile} busy={change.isPending}>
                {t`Wechseln`}
              </Button>
            }
            title={t`Zu ${SOFTWARE_NAME[software]} ${software === 'custom' ? '' : version} wechseln?`}
            text={
              backup
                ? t`Vorher entsteht ein Backup. Welten und Einstellungen bleiben.`
                : t`Ohne Backup lässt sich der Wechsel nicht zurücknehmen. Welten und Einstellungen bleiben.`
            }
            action={t`Wechseln`}
            onConfirm={() =>
              change.mutateAsync().then(
                () => setFile(null),
                (error: Error) => complain(error),
              )
            }
          />
        </div>
      </Section>
    </>
  )
}

export function OptionsPage() {
  const [search, setFilters] = useFilters()
  const view = search.view ?? 'server'
  return (
    <ServerPage area="settings" title={t`Einstellungen`}>
      {(server) => (
        <>
          <Tabs
            value={view}
            onChange={(next) => setFilters({ view: next === 'server' ? '' : next })}
            tabs={[
              { value: 'server', label: t`Server` },
              ...(SOFTWARE_INFO[server.software].proxy ? [] : [{ value: 'spiel', label: t`Spiel` }]),
              { value: 'version', label: t`Version` },
              { value: 'protokoll', label: t`Protokoll` },
            ]}
          />
          <div className="pt-6">
            {view === 'spiel' ? (
              <Game server={server} />
            ) : view === 'version' ? (
              <Version server={server} />
            ) : view === 'protokoll' ? (
              <AuditTable path={`servers/${server.id}/audit`} />
            ) : (
              <General server={server} />
            )}
          </div>
        </>
      )}
    </ServerPage>
  )
}
