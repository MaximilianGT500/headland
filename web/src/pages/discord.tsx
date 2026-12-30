import { ExternalLink, Plus } from 'lucide-react'
import { useState, type SubmitEvent, type ReactNode } from 'react'
import {
  DISCORD_EVENTS,
  DISCORD_USUAL,
  type DiscordChannel,
  type DiscordGuild,
  type DiscordInfo,
  type DiscordLink,
  type DiscordRole,
  type DiscordWish,
  ORDER_IDS,
  ORDERS,
} from '@shared/discord.ts'
import { SOFTWARE_INFO } from '@shared/software.ts'
import type { Server } from '@shared/types.ts'
import { EventPicks } from '../app/picks.tsx'
import { Only } from '../app/session.tsx'
import { fieldsOf, send, useApi, useSend } from '../lib/api.ts'
import { listed } from '../lib/format.ts'
import { rich, say, t, wanted } from '../lib/i18n.ts'
import { Button, Checkbox, Field, OutsideButton, SecretInput, Select, Switch } from '../ui/controls.tsx'
import { Combo } from '../ui/combo.tsx'
import { Empty, Loaded, Notice, Notices, Page, Section, Setting } from '../ui/layout.tsx'
import { StatusMark } from '../ui/marks.tsx'
import { complain, complainOutsideFields, Confirm, Dialog, notify } from '../ui/overlay.tsx'

const PORTAL = 'https://discord.com/developers/applications'
const LINK = 'text-ink underline underline-offset-4 decoration-line hover:decoration-current'

const Outside = ({ to, children }: { to: string; children?: ReactNode }) => (
  <a href={to} target="_blank" rel="noreferrer" className={LINK}>
    {children}
  </a>
)

const InviteButton = ({ to }: { to: string }) => (
  <OutsideButton href={to} icon={<ExternalLink size={14} />}>
    {t`Bot einladen`}
  </OutsideButton>
)

function TokenForm({ onDone }: { onDone?: () => void }) {
  const [token, setToken] = useState('')
  const save = useSend(() => send('PUT', 'discord', { token }), ['discord'])
  const problems = fieldsOf(save.error)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, {
      onSuccess: () => {
        notify(t`Discord ist verbunden`)
        onDone?.()
      },
      onError: complainOutsideFields,
    })
  }
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      <Field label={t`Bot-Token`} error={problems.token} hint={t`Er bleibt in Headland. Wer ihn kennt, kann den Bot steuern.`}>
        {(id) => (
          <SecretInput id={id} value={token} aria-invalid={Boolean(problems.token)} onChange={(event) => setToken(event.target.value)} />
        )}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending}>{t`Verbinden`}</Button>
      </div>
    </form>
  )
}

const Step = ({ number, children }: { number: number; children: ReactNode }) => (
  <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] border-b border-line py-4 last:border-b-0">
    <span className="num text-faint">{number}</span>
    <div className="grid grid-cols-1 gap-3">{children}</div>
  </li>
)

function Begin() {
  return (
    <Section first>
      <ol className="max-w-prose text-sm">
        <Step number={1}>
          <p>
            {rich(
              t`Leg im <0>Developer Portal von Discord</0> mit <1>New Application</1> eine Anwendung an. Ihr Name ist später der Name des Bots.`,
              [<Outside to={PORTAL} />, <strong className="font-medium" />],
            )}
          </p>
        </Step>
        <Step number={2}>
          <p>
            {rich(t`Öffne dort <0>Bot</0>, klick auf <0>Reset Token</0> und kopier ihn. Discord zeigt ihn nur einmal.`, [
              <strong className="font-medium" />,
            ])}
          </p>
        </Step>
        <Step number={3}>
          <TokenForm />
        </Step>
      </ol>
    </Section>
  )
}

function RolePicks({
  title,
  hint,
  roles,
  chosen,
  onChange,
}: {
  title: string
  hint: string
  roles: DiscordRole[]
  chosen: string[]
  onChange: (roles: string[]) => void
}) {
  return (
    <div className="grid gap-2 text-sm">
      <span className="font-medium">{title}</span>
      <div className="flex max-h-40 flex-wrap gap-x-6 gap-y-2.5 overflow-y-auto">
        {roles.map(({ id, name }) => (
          <span key={id} className="flex items-center gap-2.5">
            <Checkbox
              label={name}
              checked={chosen.includes(id)}
              onChange={(on) => onChange(on ? [...chosen, id] : chosen.filter((entry) => entry !== id))}
            />
            {name}
          </span>
        ))}
      </div>
      <span className="text-xs text-faint">{chosen.length === 0 ? t`Ohne Auswahl darf es niemand.` : hint}</span>
    </div>
  )
}

const channelOptions = (channels: DiscordChannel[]) =>
  channels.map(({ id, name, group }) => ({ value: id, label: `#${name}`, ...(group ? { hint: group } : {}) }))
const lacksIn = (guild: DiscordGuild | undefined, channel: string) => {
  const lacks = guild?.channels.find(({ id }) => id === channel)?.lacks ?? []
  return lacks.length > 0 ? t`Dem Bot fehlt dort: ${listed(lacks.map(say))}` : null
}

function LinkForm({ info, link, servers, onDone }: { info: DiscordInfo; link: DiscordLink | null; servers: Server[]; onDone: () => void }) {
  const [server, setServer] = useState(link?.server ?? servers[0]?.id ?? '')
  const [draft, setDraft] = useState<DiscordWish>(() => {
    if (link) {
      const { server: _server, problem: _problem, ...wish } = link
      return wish
    }
    const [guild] = info.guilds
    const usual = guild?.channels.find(({ name, lacks }) => /minecraft|mc|server/i.test(name) && lacks.length === 0) ?? guild?.channels[0]
    return {
      guild: guild?.id ?? '',
      channel: usual?.id ?? '',
      chat: true,
      events: DISCORD_USUAL,
      board: '',
      crew: [],
      chiefs: [],
      players: [],
    }
  })
  const change = (patch: Partial<DiscordWish>) => setDraft((before) => ({ ...before, ...patch }))
  const save = useSend(() => send('PUT', `discord/links/${server}`, draft), ['discord'])
  const problems = fieldsOf(save.error)
  const guild = info.guilds.find(({ id }) => id === draft.guild)
  const channels = channelOptions(guild?.channels ?? [])
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    save.mutate(undefined, { onSuccess: onDone, onError: complainOutsideFields })
  }
  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-5">
      {!link && (
        <Field label={t`Server`}>
          {(id) => (
            <Select
              id={id}
              label={t`Server`}
              value={server}
              options={servers.map(({ id: value, name }) => ({ value, label: name }))}
              onChange={setServer}
              className="h-9 w-full"
            />
          )}
        </Field>
      )}
      {info.guilds.length > 1 && (
        <Field label={t`Discord-Server`}>
          {(id) => (
            <Select
              id={id}
              label={t`Discord-Server`}
              value={draft.guild}
              options={info.guilds.map(({ id: value, name }) => ({ value, label: name }))}
              onChange={(next) => change({ guild: next, channel: '', board: '', crew: [], chiefs: [], players: [] })}
              className="h-9 w-full"
            />
          )}
        </Field>
      )}
      <Field label={t`Kanal`} error={problems.channel ?? lacksIn(guild, draft.channel)}>
        {(id) => (
          <Combo
            id={id}
            value={draft.channel}
            options={channels}
            placeholder={t`Kanal suchen`}
            invalid={Boolean(problems.channel)}
            onChange={(channel) => change({ channel })}
          />
        )}
      </Field>
      <div>
        <Setting title={t`Chat in beide Richtungen`} hint={t`Was im Spiel steht, erscheint im Kanal, und umgekehrt.`}>
          {(id) => <Switch id={id} label={t`Chat in beide Richtungen`} checked={draft.chat} onChange={(chat) => change({ chat })} />}
        </Setting>
      </div>
      <EventPicks only={DISCORD_EVENTS} chosen={draft.events} onChange={(events) => change({ events })} />
      <Field
        label={t`Statusnachricht`}
        error={problems.board ?? (draft.board ? lacksIn(guild, draft.board) : null)}
        hint={t`Eine Nachricht, die immer zeigt, ob der Server läuft und wer spielt.`}
      >
        {(id) => (
          <Combo
            id={id}
            value={draft.board}
            options={[{ value: '', label: t`Keine` }, ...channels]}
            invalid={Boolean(problems.board)}
            onChange={(board) => change({ board })}
          />
        )}
      </Field>
      <RolePicks
        title={t`Sich selbst auf die Whitelist setzen`}
        hint={t`Mit /${ORDERS.join.names[wanted] ?? 'join'} und dem Namen aus Minecraft. Wer die Rolle verliert oder geht, steht nach spätestens einer Stunde nicht mehr drauf.`}
        roles={guild?.roles ?? []}
        chosen={draft.players}
        onChange={(players) => change({ players })}
      />
      <RolePicks
        title={t`Starten, stoppen und Anfragen annehmen`}
        hint={t`Wer eine dieser Rollen hat, sieht auch die Knöpfe dafür.`}
        roles={guild?.roles ?? []}
        chosen={draft.crew}
        onChange={(crew) => change({ crew })}
      />
      <RolePicks
        title={t`Befehle in der Konsole ausführen`}
        hint={t`Wer das darf, kann auf dem Server alles.`}
        roles={guild?.roles ?? []}
        chosen={draft.chiefs}
        onChange={(chiefs) => change({ chiefs })}
      />
      <div className="flex justify-end">
        <Button type="submit" look="solid" busy={save.isPending} disabled={!server || !draft.channel}>
          {link ? t`Speichern` : t`Verbinden`}
        </Button>
      </div>
    </form>
  )
}

function Links({ info, servers, onEdit }: { info: DiscordInfo; servers: Server[]; onEdit: (link: DiscordLink | null) => void }) {
  const remove = useSend((id: string) => send('DELETE', `discord/links/${id}`), ['discord'])
  if (info.links.length === 0)
    return info.guilds.length === 0 ? (
      <Empty title={t`Der Bot ist noch auf keinem Discord-Server`} action={<InviteButton to={info.invite} />}>
        {t`Lad ihn ein. Danach suchst du hier aus, welcher Server in welchen Kanal gehört.`}
      </Empty>
    ) : (
      <Empty title={t`Noch kein Server verbunden`} action={<Button onClick={() => onEdit(null)}>{t`Server verbinden`}</Button>}>
        {t`Such einen Minecraft-Server und den Kanal aus, in dem er sich melden soll.`}
      </Empty>
    )
  return (
    <ul>
      {info.links.map((link) => {
        const guild = info.guilds.find(({ id }) => id === link.guild)
        const nameOf = (channel: string) => `#${guild?.channels.find(({ id }) => id === channel)?.name ?? '?'}`
        const name = servers.find(({ id }) => id === link.server)?.name ?? link.server
        const problem = link.problem ? say(link.problem) : guild ? lacksIn(guild, link.channel) : t`Der Bot ist dort nicht mehr`
        return (
          <li key={link.server} className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line py-4 text-sm last:border-b-0">
            <span className="min-w-0 flex-1 basis-64">
              <span className="block font-medium">{name}</span>
              <span className="block truncate text-xs text-faint">
                {guild ? t`${nameOf(link.channel)} auf ${guild.name}` : t`Discord-Server unbekannt`}
              </span>
              {problem && <span className="mt-1 block text-xs text-fail">{problem}</span>}
            </span>
            <span className="text-soft">
              {listed(
                [
                  link.chat && t`Chat`,
                  link.events.length > 0 && t`Meldungen`,
                  link.board !== '' && t`Status in ${nameOf(link.board)}`,
                  link.players.length > 0 && t`Whitelist`,
                  link.crew.length > 0 && t`Steuern`,
                ].filter((entry) => typeof entry === 'string'),
              )}
            </span>
            <span className="flex gap-1">
              <Button look="quiet" disabled={!guild} onClick={() => onEdit(link)}>{t`Bearbeiten`}</Button>
              <Confirm
                trigger={<Button look="quiet">{t`Trennen`}</Button>}
                title={t`${name} von Discord trennen?`}
                text={t`Im Kanal bleibt stehen, was schon da ist. Die Statusnachricht nimmt Headland weg.`}
                action={t`Trennen`}
                onConfirm={() => remove.mutateAsync(link.server).then(() => undefined, complain)}
              />
            </span>
          </li>
        )
      })}
    </ul>
  )
}

const WHO = {
  players: t`Rollen, die sich selbst eintragen dürfen`,
  crew: t`Rollen, die steuern dürfen`,
  chiefs: t`Rollen mit Zugriff auf die Konsole`,
}

const Orders = () => (
  <Section title={t`Befehle auf Discord`}>
    <ul className="grid gap-x-12 text-sm sm:grid-cols-2">
      {ORDER_IDS.map((id) => {
        const { names, text, needs } = ORDERS[id]
        return (
          <li key={id} className="grid content-start gap-0.5 border-b border-line py-3">
            <span className="font-mono text-xs">/{names[wanted] ?? id}</span>
            <span>{say(text)}</span>
            <span className="text-xs text-faint">{needs ? WHO[needs] : t`Alle im Kanal`}</span>
          </li>
        )
      })}
    </ul>
  </Section>
)

function Bot({ info }: { info: DiscordInfo }) {
  const [fresh, setFresh] = useState(false)
  const forget = useSend(() => send('DELETE', 'discord'), ['discord'])
  return (
    <Section title={t`Bot`}>
      <Setting title={t`Token`} hint={t`Ein neuer Token aus dem Developer Portal ersetzt den alten. Die Verbindungen bleiben.`}>
        {() => <Button onClick={() => setFresh(true)}>{t`Ersetzen`}</Button>}
      </Setting>
      <Setting title={t`Discord trennen`} hint={t`Headland vergisst den Token und alle Verbindungen.`}>
        {() => (
          <Confirm
            trigger={<Button>{t`Trennen`}</Button>}
            title={t`Discord trennen?`}
            text={t`${info.app?.name ?? ''} geht offline, und seine Befehle verschwinden. Auf dem Discord-Server bleibt er, bis du ihn dort entfernst.`}
            action={t`Trennen`}
            onConfirm={() => forget.mutateAsync().then(() => undefined, complain)}
          />
        )}
      </Setting>
      <Dialog open={fresh} onClose={() => setFresh(false)} title={t`Token ersetzen`}>
        {fresh && <TokenForm onDone={() => setFresh(false)} />}
      </Dialog>
    </Section>
  )
}

function BotState({ state, app }: DiscordInfo) {
  const name = app?.name ?? ''
  if (state === 'up') return <StatusMark tone="ok" title={t`${name} ist verbunden`} />
  if (state === 'connecting') return <StatusMark tone="wait" title={t`${name} verbindet sich`} />
  return <StatusMark tone="fail" title={t`${name} ist getrennt`} />
}

function Discord() {
  const info = useApi<DiscordInfo>('discord')
  const servers = useApi<Server[]>('servers')
  const [form, setForm] = useState<{ link: DiscordLink | null } | null>(null)
  const all = (servers.data ?? []).filter(({ software }) => !SOFTWARE_INFO[software].proxy)
  const free = all.filter(({ id }) => !info.data?.links.some(({ server }) => server === id))
  const app = info.data?.app
  return (
    <Page
      title={t`Discord`}
      intro={t`Ein eigener Bot bringt deine Server in euren Discord. Der Chat läuft in beide Richtungen, und wer wissen will, wer spielt, tippt /status.`}
      mark={app && <BotState {...info.data!} />}
      actions={
        app &&
        info.data!.guilds.length > 0 && (
          <>
            <InviteButton to={info.data!.invite} />
            {free.length > 0 && (
              <Button look="solid" icon={<Plus size={14} />} onClick={() => setForm({ link: null })}>
                {t`Server verbinden`}
              </Button>
            )}
          </>
        )
      }
    >
      <Loaded query={info}>
        {(data) =>
          data.app ? (
            <>
              {data.problem && (
                <Notices>
                  <Notice tone={data.state === 'refused' ? 'fail' : 'wait'} title={say(data.problem)} />
                </Notices>
              )}
              <Section first>
                <Links info={data} servers={all} onEdit={(link) => setForm({ link })} />
              </Section>
              {data.links.length > 0 && <Orders />}
              <Bot info={data} />
              <Dialog
                open={form !== null}
                onClose={() => setForm(null)}
                title={form?.link ? (all.find(({ id }) => id === form.link!.server)?.name ?? '') : t`Server verbinden`}
              >
                {form && <LinkForm info={data} link={form.link} servers={free} onDone={() => setForm(null)} />}
              </Dialog>
            </>
          ) : (
            <Begin />
          )
        }
      </Loaded>
    </Page>
  )
}

export const DiscordPage = () => (
  <Only right="settings" title={t`Discord`}>
    <Discord />
  </Only>
)
