import { KeyRound, MoreHorizontal, Share2 } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import { type GateKey, type KeyWish, tidyCode, troubleOf } from '@shared/gate.ts'
import { may } from '@shared/rights.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { Server, ServerDetail } from '@shared/types.ts'
import { fieldsOf, linkTo, send, useApi, useSend } from '../lib/api.ts'
import { ago, count, dateTime, few, plural } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { settingsOf } from '../lib/settings.ts'
import { Button, Checkbox, CopyButton, Field, Input, Segments, Select, Textarea } from '../ui/controls.tsx'
import { cx } from '../ui/cx.ts'
import { Empty, Loaded } from '../ui/layout.tsx'
import { Face, Meter, StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, Menu, notify } from '../ui/overlay.tsx'
import { QrCode } from './qr.tsx'
import { Span, spanOf, Until } from './spans.tsx'

const linkOf = (code: string) => linkTo(`/k/${code}`)
const FACES = 8
const canShare = 'share' in navigator && matchMedia('(pointer: coarse)').matches

const FRESH: KeyWish = { title: '', code: '', servers: [], uses: 1, until: null, stay: 0, name: '', kit: '', commands: '' }

function KeyDialog({
  server,
  editing,
  onClose,
  onMade,
}: {
  server: ServerDetail
  editing: GateKey | null
  onClose: () => void
  onMade: (keys: GateKey[]) => void
}) {
  const [wish, setWish] = useState<KeyWish>(() => (editing ? { ...FRESH, ...editing } : { ...FRESH, servers: [server.id] }))
  const [amount, setAmount] = useState('1')
  const [more, setMore] = useState(Boolean(editing && (editing.name || editing.kit || editing.commands)))
  const area = `servers/${server.id}/keys`
  const servers = (useApi<Server[]>('servers').data ?? []).filter((other) => may(other, 'players') && !SOFTWARE_INFO[other.software].proxy)
  const { title, code, uses, until, stay, name, kit, commands } = wish
  const body = { title, code: tidyCode(code), servers: wish.servers, uses, until, stay, name, kit, commands }
  const save = useSend(async () => {
    if (!editing) return send<GateKey[]>('POST', area, { ...body, count: Number(amount) || 1 })
    await send('PUT', `${area}/${editing.id}`, body)
    return []
  }, [area])
  const problems = fieldsOf(save.error)
  const set = (patch: Partial<KeyWish>) => setWish({ ...wish, ...patch })
  const { kits } = settingsOf(server)
  const often = uses === 0 ? 'any' : uses === 1 ? 'once' : 'some'
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: (made) => {
        onClose()
        if (made.length > 0) onMade(made)
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <Dialog open onClose={onClose} title={editing ? t`Schlüssel bearbeiten` : t`Neuer Schlüssel`}>
      <form noValidate onSubmit={submit} className="grid grid-cols-1 gap-5">
        <Field label={t`Name`} hint={t`Steht auch bei denen, die ihn einlösen`} error={problems.title ?? null}>
          {(id) => (
            <Input
              id={id}
              value={title}
              maxLength={60}
              placeholder={t`Freunde vom Sommer`}
              aria-invalid={Boolean(problems.title)}
              onChange={(event) => set({ title: event.target.value })}
            />
          )}
        </Field>
        <Field label={t`Wie oft einlösbar`} error={problems.uses ?? null}>
          {(id) => (
            <span className="flex flex-wrap items-center gap-2">
              <Segments
                label={t`Wie oft einlösbar`}
                value={often}
                options={[
                  { value: 'once', label: t`Einmal` },
                  { value: 'some', label: t`Mehrmals` },
                  { value: 'any', label: t`Beliebig oft` },
                ]}
                onChange={(next) => set({ uses: next === 'any' ? 0 : next === 'once' ? 1 : Math.max(10, uses) })}
              />
              {often === 'some' && (
                <Input
                  id={id}
                  aria-label={t`Wie oft einlösbar`}
                  inputMode="numeric"
                  value={uses}
                  onChange={(event) => set({ uses: Math.max(2, Number(event.target.value.replace(/\D/g, '').slice(0, 5))) })}
                  className="num w-20 text-right"
                />
              )}
            </span>
          )}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t`Einlösbar`} error={problems.until ?? null}>
            {(id) => <Until id={id} label={t`Einlösbar`} value={until} onChange={(next) => set({ until: next })} />}
          </Field>
          <Field label={t`Zugang danach`} hint={stay === 0 ? t`Bei 0 für immer` : undefined} error={problems.stay ?? null}>
            {(id) => <Span id={id} label={t`Zugang danach`} hours={stay} onChange={(next) => set({ stay: next })} />}
          </Field>
        </div>
        {servers.length > 1 && (
          <Field label={t`Gilt für`} error={problems.servers ?? null}>
            {() => (
              <span className="flex flex-wrap gap-x-6 gap-y-2.5 text-sm">
                {servers.map((other) => (
                  <span key={other.id} className="flex items-center gap-2.5">
                    <Checkbox
                      label={other.name}
                      checked={wish.servers.includes(other.id)}
                      onChange={(on) =>
                        set({ servers: on ? [...wish.servers, other.id] : wish.servers.filter((entry) => entry !== other.id) })
                      }
                    />
                    {other.name}
                  </span>
                ))}
              </span>
            )}
          </Field>
        )}
        {more ? (
          <>
            <Field label={t`Eigener Code`} hint={t`Leer lassen, dann würfelt Headland einen`} error={problems.code ?? null}>
              {(id) => (
                <Input
                  id={id}
                  value={code}
                  maxLength={32}
                  placeholder="HAFEN-2026"
                  spellCheck={false}
                  aria-invalid={Boolean(problems.code)}
                  onChange={(event) => set({ code: event.target.value.toUpperCase() })}
                  className="font-mono"
                />
              )}
            </Field>
            <Field label={t`Nur für diesen Namen`} error={problems.name ?? null}>
              {(id) => (
                <Input
                  id={id}
                  value={name}
                  maxLength={17}
                  spellCheck={false}
                  aria-invalid={Boolean(problems.name)}
                  onChange={(event) => set({ name: event.target.value.trim() })}
                />
              )}
            </Field>
            {kits.length > 0 && (
              <Field label={t`Kit beim ersten Besuch`}>
                {(id) => (
                  <Select
                    id={id}
                    label={t`Kit beim ersten Besuch`}
                    value={kit}
                    options={[{ value: '', label: t`Keins` }, ...kits.map((entry) => ({ value: entry.name, label: entry.name }))]}
                    onChange={(next) => set({ kit: next })}
                    className="h-9 w-full"
                  />
                )}
              </Field>
            )}
            {may(server, 'console') && (
              <Field
                label={t`Befehle beim ersten Besuch`}
                hint={t`Einer je Zeile, ${'{player}'} steht für den Namen. So vergibst du zum Beispiel einen Rang.`}
                error={problems.commands ?? null}
              >
                {(id) => (
                  <Textarea
                    id={id}
                    rows={2}
                    value={commands}
                    placeholder="lp user {player} parent add vip"
                    spellCheck={false}
                    onChange={(event) => set({ commands: event.target.value })}
                    className="font-mono text-xs"
                  />
                )}
              </Field>
            )}
            {!editing && (
              <Field label={t`Anzahl`} hint={t`Legt gleich mehrere an, jeden mit eigenem Code`} error={problems.count ?? null}>
                {(id) => (
                  <Input
                    id={id}
                    inputMode="numeric"
                    value={amount}
                    disabled={code !== ''}
                    onChange={(event) => setAmount(event.target.value.replace(/\D/g, '').slice(0, 3))}
                    className="num w-24 text-right"
                  />
                )}
              </Field>
            )}
          </>
        ) : (
          <Button look="quiet" className="-ml-3 w-fit" onClick={() => setMore(true)}>
            {t`Mehr Möglichkeiten`}
          </Button>
        )}
        <div className="flex justify-end">
          <Button type="submit" look="solid" busy={save.isPending}>
            {editing ? t`Speichern` : t`Anlegen`}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function ShareDialog({ keys, onClose }: { keys: GateKey[]; onClose: () => void }) {
  const [first] = keys
  if (!first) return null
  const links = keys.map(({ code }) => linkOf(code))
  return (
    <Dialog open onClose={onClose} title={keys.length === 1 ? first.title : plural(keys.length, t`Schlüssel`, t`Schlüssel¦mehrere`)}>
      <div className="grid grid-cols-1 gap-5 text-sm">
        <p className="text-soft">{t`Wer den Link öffnet, tippt seinen Namen aus Minecraft ein und darf sofort mitspielen.`}</p>
        {keys.length === 1 && <QrCode text={links[0]!} label={t`QR-Code zum Schlüssel`} />}
        <div className="flex items-start gap-2">
          <span className="max-h-60 min-w-0 flex-1 overflow-y-auto font-mono text-xs break-all whitespace-pre-line">
            {links.join('\n')}
          </span>
          <CopyButton text={links.join('\n')} label={keys.length === 1 ? t`Link kopieren` : t`Alle Links kopieren`} />
        </div>
        {keys.length === 1 && canShare && (
          <Button
            look="solid"
            icon={<Share2 size={14} />}
            className="h-9 w-fit"
            onClick={() => void navigator.share({ title: first.title, url: links[0]! }).catch(() => undefined)}
          >
            {t`Link verschicken`}
          </Button>
        )}
        {keys.length === 1 && (
          <p className="text-faint">
            {t`Auf der öffentlichen Seite und auf Discord geht auch der Code allein:`}{' '}
            <span className="font-mono whitespace-nowrap text-ink">{first.code}</span>
          </p>
        )}
      </div>
    </Dialog>
  )
}

const TROUBLE = { off: t`Ausgeschaltet`, late: t`Abgelaufen`, empty: t`Aufgebraucht` }

function KeyRow({
  server,
  entry,
  servers,
  onEdit,
  onShare,
  onDrop,
}: {
  server: ServerDetail
  entry: GateKey
  servers: Server[]
  onEdit: () => void
  onShare: () => void
  onDrop: () => void
}) {
  const area = `servers/${server.id}/keys`
  const turn = useSend((on: boolean) => send('PUT', `${area}/${entry.id}/on`, { on }), [area])
  const now = Date.now()
  const trouble = troubleOf(entry, now)
  const others = servers.filter(({ id }) => id !== server.id && entry.servers.includes(id)).map(({ name }) => name)
  const facts = [
    entry.stay > 0 ? t`Zugang für ${spanOf(entry.stay)}` : null,
    entry.until !== null && trouble !== 'late' ? t`einlösbar bis ${dateTime(entry.until)}` : null,
    entry.name ? t`nur für ${entry.name}` : null,
    entry.kit ? t`mit Kit ${entry.kit}` : null,
    entry.commands ? t`mit Befehlen` : null,
    others.length > 0 ? t`auch für ${few(others, 3)}` : null,
  ].filter(Boolean)
  return (
    <li
      className={cx(
        'grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-3 border-b border-line py-4 text-sm sm:grid-cols-[minmax(0,1fr)_12rem_auto]',
        trouble && 'text-soft',
      )}
    >
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={cx('font-medium break-words', !trouble && 'text-ink')}>{entry.title}</span>
          <span className="flex items-center gap-1 font-mono text-xs text-soft">
            {entry.code}
            {!trouble && <CopyButton text={linkOf(entry.code)} label={t`Link kopieren`} />}
          </span>
        </span>
        <span className="block text-xs text-faint">
          {facts.length > 0 ? facts.join(', ') : t`Zugang für immer`}
          {`. ${t`Von ${entry.by}, ${ago(entry.at, now)}`}`}
        </span>
        {entry.used.length > 0 && (
          <span className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {entry.used.slice(0, FACES).map(({ uuid, name, at }) => (
              <span key={uuid} title={`${name}, ${dateTime(at)}`}>
                <Face uuid={uuid} name={name} size={20} />
              </span>
            ))}
            <span className="pl-1 text-xs text-faint">
              {few(
                entry.used.map(({ name }) => name),
                4,
              )}
            </span>
          </span>
        )}
      </span>
      <span className="self-start max-sm:order-last max-sm:col-span-2">
        {trouble ? (
          <StatusMark tone={trouble === 'off' ? 'off' : 'wait'} title={TROUBLE[trouble]} />
        ) : entry.uses > 0 ? (
          <>
            <span className="num block">{t`${count(entry.used.length)} von ${count(entry.uses)} eingelöst`}</span>
            <Meter label={t`Eingelöst`} share={entry.used.length / entry.uses} className="mt-2" />
          </>
        ) : (
          <span className="num">{t`${count(entry.used.length)}-mal eingelöst`}</span>
        )}
      </span>
      <Menu
        label={t`Aktionen für ${entry.title}`}
        trigger={<Button look="quiet" icon={<MoreHorizontal size={16} />} />}
        items={[
          { label: t`Teilen`, onPick: onShare },
          { label: t`Bearbeiten`, onPick: onEdit },
          {
            label: entry.off ? t`Einschalten` : t`Ausschalten`,
            onPick: () => turn.mutate(entry.off, { onError: complain }),
          },
          null,
          { label: t`Löschen`, danger: true, onPick: onDrop },
        ]}
      />
    </li>
  )
}

export function KeyList({ server }: { server: ServerDetail }) {
  const area = `servers/${server.id}/keys`
  const keys = useApi<GateKey[]>(area)
  const servers = useApi<Server[]>('servers').data ?? []
  const [open, setOpen] = useState<GateKey | 'new' | null>(null)
  const [shared, setShared] = useState<GateKey[] | null>(null)
  const [dropping, setDropping] = useState<GateKey | null>(null)
  const drop = useSend((id: string) => send('DELETE', `${area}/${id}`), [area])
  const button = (
    <Button look="solid" icon={<KeyRound size={14} />} onClick={() => setOpen('new')}>
      {t`Neuer Schlüssel`}
    </Button>
  )
  return (
    <>
      <Loaded query={keys}>
        {(list) =>
          list.length === 0 ? (
            <Empty title={t`Noch gibt es keine Schlüssel`} action={button}>
              {t`Ein Schlüssel ist ein Link, der Leute direkt auf die Whitelist bringt: einmal oder für viele, für immer oder für ein Wochenende.`}
            </Empty>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 pb-5">
                <p className="max-w-prose text-sm text-soft">
                  {t`Wer den Link öffnet und seinen Namen eintippt, steht sofort auf der Whitelist.`}
                </p>
                {button}
              </div>
              <ul className="border-t border-line">
                {list.map((entry) => (
                  <KeyRow
                    key={entry.id}
                    server={server}
                    entry={entry}
                    servers={servers}
                    onEdit={() => setOpen(entry)}
                    onShare={() => setShared([entry])}
                    onDrop={() => setDropping(entry)}
                  />
                ))}
              </ul>
            </>
          )
        }
      </Loaded>
      {open && <KeyDialog server={server} editing={open === 'new' ? null : open} onClose={() => setOpen(null)} onMade={setShared} />}
      {shared && <ShareDialog keys={shared} onClose={() => setShared(null)} />}
      <Confirm
        asked={dropping !== null}
        onClose={() => setDropping(null)}
        title={t`Schlüssel „${dropping?.title ?? ''}“ löschen?`}
        text={t`Der Link geht dann nicht mehr. Wer ihn schon eingelöst hat, bleibt auf der Whitelist.`}
        action={t`Löschen`}
        onConfirm={() => drop.mutateAsync(dropping!.id).then(() => notify(t`Schlüssel gelöscht`), complain)}
      />
    </>
  )
}
