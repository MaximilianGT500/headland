import { hash } from 'node:crypto'
import {
  DISCORD_EVENTS,
  type DiscordInfo,
  type DiscordState,
  type DiscordWish,
  forDiscord,
  forGame,
  LOCALES,
  nameForDiscord,
  ORDER_IDS,
  ORDERS,
  type OrderId,
} from '../../shared/discord.ts'
import type { Entrance } from '../../shared/gate.ts'
import type { Meeting } from '../../shared/meeting.ts'
import { SOFTWARE_INFO } from '../../shared/software.ts'
import { inner, LANGUAGE_IDS, m, type Text } from '../../shared/speech.ts'
import { doorOf, SERVER_STATE, type NotifyEvent, type Server } from '../../shared/types.ts'
import type { Who } from '../auth.ts'
import type { Config } from '../config.ts'
import type { Database } from '../db.ts'
import { missing, reasonOf, Refusal, textOf } from '../errors.ts'
import type { GateKeys } from '../gatekeys.ts'
import type { Live } from '../live.ts'
import type { Told } from '../push.ts'
import { inOwn, ownLanguage, speechOf } from '../speech.ts'
import { type Gateway, INTENT, openGateway } from './gateway.ts'
import { createGuilds, PERMISSIONS } from './guilds.ts'
import { CODE, createRest, DiscordError, type Rest } from './rest.ts'

const SLASH = 1
const TEXT = 3
const BUTTON = 2
const ROW = 1
const STYLE = { grey: 2, green: 3, red: 4 } as const
const REPLY = { say: 4, later: 5, laterHere: 6 } as const
const ORDER = 2
const CLICK = 3
const ONLY_YOU = 64
const CUSTOM = 4
const LIMITED = 1 << 19
const WIDE = 1 << 18
const COLORS: Partial<Record<NotifyEvent, number>> = {
  start: 0x12a37f,
  stop: 0x8c8c8c,
  crash: 0xff5147,
  backup: 0x12a37f,
  date: 0x8f73ff,
  request: 0x35b5c4,
  knock: 0xf5a524,
  gate: 0x8f73ff,
  lag: 0xf5a524,
  newcomer: 0x12a37f,
  task: 0xff5147,
  update: 0x5bb4ff,
  weekly: 0xd6d6d6,
}
const GREEN = 0x12a37f
const AMBER = 0xf5a524
const GREY = 0x8c8c8c
const LINES = new Set<NotifyEvent>(['join', 'leave', 'death', 'feat'])
const LONGEST = 2000
const MOST_WAITING = 200
const ROUND = 15_000
const OLD = 10 * 60_000
const SWEEP = 60 * 60_000
const MOST_CHOICES = 25
const MOST_TRIES = 10
const MOST_TRIERS = 5000
const HOUR = 60 * 60_000
const NAME_IN_GAME = /^[.*]?\w{1,16}$/
const NO_PINGS = { allowed_mentions: { parse: [] } }
const HEADS = 'https://mc-heads.net/avatar'

type Reach = <T>(who: Who, method: string, path: string, sent?: unknown) => Promise<T>
type StoredLink = DiscordWish & { server: string }
interface Stored {
  token: string
  app: { id: string; name: string; icon: string | null }
  links: StoredLink[]
}
interface Seat {
  user: string
  name: string
  uuid: string
}
interface Posted {
  channel: string
  message: string
  look: string
  at: number
}
type Post =
  | { kind: 'said'; server: string; name: string; face: string | null; text: string }
  | { kind: 'line'; server: string; text: string }
  | { kind: 'card'; server: string; body: object }

interface Person {
  nick?: string | null
  roles?: string[]
  user?: { id: string; username: string; global_name?: string | null; bot?: boolean }
}
interface Interaction {
  id: string
  token: string
  type: number
  guild_id?: string
  channel_id?: string
  member?: Person
  message?: { embeds?: object[] }
  data?: { name?: string; custom_id?: string; options?: { name: string; value?: string }[] }
}
interface Incoming {
  id: string
  type: number
  channel_id: string
  guild_id?: string
  webhook_id?: string
  content?: string
  author: NonNullable<Person['user']>
  member?: Person
  mentions?: (NonNullable<Person['user']> & { member?: Person })[]
  attachments?: { filename: string; content_type?: string }[]
  sticker_items?: { name: string }[]
}

const button = (id: string, label: Text, style: number) => ({ type: BUTTON, custom_id: id, label: inOwn(label), style })
const row = (...buttons: object[]) => (buttons.length > 0 ? [{ type: ROW, components: buttons }] : [])
const nameOf = (person: Person | undefined, user = person?.user) =>
  (person?.nick || user?.global_name || user?.username || '?').slice(0, 40)
const agent = (name: string): Who => ({
  id: 'discord',
  name: `${name} (Discord)`,
  admin: false,
  rights: [],
  every: null,
  owes: false,
  key: null,
  given: { level: 'view', areas: ['power', 'players', 'console'], owner: false },
})
const HEADLAND = agent('Headland')
const ENTERED: Record<Entrance, (name: string, door: string) => Text> = {
  in: (name, door) => m`**${name}** steht jetzt auf der Whitelist von **${door}**.`,
  longer: (_name, door) => m`Dein Zugang zu **${door}** gilt jetzt länger.`,
  known: (_name, door) => m`Du stehst schon auf der Whitelist von **${door}**.`,
  waiting: (_name, door) => m`Auf **${door}** ist gerade kein Platz frei. Du stehst auf der Warteliste.`,
}

export type Discord = ReturnType<typeof createDiscord>

export function createDiscord({
  config,
  db,
  fleet,
  keys,
  live,
}: {
  config: Config
  db: Database
  fleet: () => Promise<Server[]>
  keys: Pick<GateKeys, 'use' | 'view'>
  live: Live
}) {
  let stored = db.readSetting<Stored>('discord')
  const seats = new Map(Object.entries(db.readSetting<Record<string, Seat[]>>('discord-players') ?? {}))
  const boards = new Map(Object.entries(db.readSetting<Record<string, Posted>>('discord-boards') ?? {}))
  const ordered = new Map(Object.entries(db.readSetting<Record<string, string>>('discord-orders') ?? {}))
  const guilds = createGuilds()
  const hooks = new Map<string, Promise<{ id: string; token: string } | null>>()
  const boxes = new Map<string, Post[]>()
  const problems = new Map<string, Text>()
  let rest: Rest | null = null
  let gateway: Gateway | null = null
  let state: DiscordState = 'off'
  let problem: Text | null = null
  let count = -1
  let reach: Reach = () => Promise.reject(new Refusal(503, m`Headland startet noch`))
  const pace = { haste: 2000, first: 1000 }
  let soon: NodeJS.Timeout | null = null
  let busy = false
  const tries = new Map<string, number[]>()

  const changed = () => live.changed('discord')
  const save = () => db.writeSetting('discord', stored)
  const links = () => (stored?.links ?? []).map((link) => ({ ...link, players: link.players ?? [] }))
  const keepSeats = (server: string, list: Seat[]) => {
    if (list.length > 0) seats.set(server, list)
    else seats.delete(server)
    db.writeSetting('discord-players', Object.fromEntries(seats))
  }
  const linkOf = (server: string) => links().find((link) => link.server === server) ?? null
  const trouble = (server: string, text: Text | null) => {
    if (JSON.stringify(problems.get(server) ?? null) === JSON.stringify(text)) return
    if (text) problems.set(server, text)
    else problems.delete(server)
    changed()
  }

  const presence = () => ({
    since: null,
    afk: false,
    status: 'online',
    activities:
      count < 0
        ? []
        : [
            {
              name: 'Headland',
              type: CUSTOM,
              state: count === 0 ? inOwn(m`Gerade spielt niemand`) : inOwn(m`${{ n: count, one: m`Spieler`, many: m`Spieler` }} online`),
            },
          ],
  })

  const hookFor = (channel: string) => {
    const known = hooks.get(channel)
    if (known) return known
    const work = (async () => {
      const list = await rest!.ask<{ id: string; token?: string; application_id?: string | null }[]>('GET', `channels/${channel}/webhooks`)
      const own = list.find(({ token, application_id: app }) => token && app === stored?.app.id)
      const { id, token } =
        own ?? (await rest!.ask<{ id: string; token: string }>('POST', `channels/${channel}/webhooks`, { name: 'Minecraft' }))
      return { id, token: token! }
    })().catch(() => {
      setTimeout(() => hooks.delete(channel), OLD).unref()
      return null
    })
    hooks.set(channel, work)
    return work
  }
  const speak = async (channel: string, post: Extract<Post, { kind: 'said' }>) => {
    const hook = await hookFor(channel)
    const shared = links().filter((link) => link.channel === channel).length > 1
    const name = shared ? `${post.name} (${(await fleet()).find(({ id }) => id === post.server)?.name ?? '?'})` : post.name
    if (hook)
      try {
        await rest!.ask('POST', `webhooks/${hook.id}/${hook.token}?wait=true`, {
          ...NO_PINGS,
          username: nameForDiscord(name),
          ...(post.face ? { avatar_url: `${HEADS}/${post.face}/128` } : {}),
          content: post.text.slice(0, LONGEST),
        })
        return
      } catch (error) {
        if (!(error instanceof DiscordError && error.code === CODE.webhook)) throw error
        hooks.delete(channel)
      }
    await rest!.ask('POST', `channels/${channel}/messages`, {
      ...NO_PINGS,
      content: `**${forDiscord(name)}** ${post.text}`.slice(0, LONGEST),
    })
  }
  const empty = async (channel: string, box: Post[]) => {
    while (box.length > 0 && rest) {
      const post = box.shift()!
      if (post.kind !== 'card')
        while (box[0]?.kind === post.kind) {
          const next = box[0] as typeof post
          const same = post.kind === 'line' || (next.kind === 'said' && next.name === post.name && next.server === post.server)
          if (!same || post.text.length + next.text.length + 1 > LONGEST) break
          post.text += `\n${next.text}`
          box.shift()
        }
      try {
        if (post.kind === 'said') await speak(channel, post)
        else
          await rest.ask('POST', `channels/${channel}/messages`, {
            ...NO_PINGS,
            ...(post.kind === 'line' ? { content: post.text } : post.body),
          })
        trouble(post.server, null)
      } catch (error) {
        trouble(post.server, textOf(error))
      }
    }
    boxes.delete(channel)
  }
  const post = (channel: string, item: Post) => {
    if (!rest || state === 'off' || state === 'refused') return
    const box = boxes.get(channel)
    if (box) {
      if (box.length < MOST_WAITING) box.push(item)
      return
    }
    const fresh = [item]
    boxes.set(channel, fresh)
    void empty(channel, fresh)
  }

  const look = async (server: string) => {
    const found = (await fleet()).find(({ id }) => id === server)
    if (!found) throw missing(m`Den Server`)
    return found
  }
  const datesOf = async (server: string) =>
    (await reach<Meeting>(HEADLAND, 'GET', `servers/${server}/meeting`).catch((): Meeting => ({ dates: [], requests: [] }))).dates.filter(
      ({ next, minutes }) => next + minutes * 60_000 > Date.now(),
    )
  const stamp = (at: number, style: string) => `<t:${Math.round(at / 1000)}:${style}>`
  const cardOf = async (server: Server) => {
    const { online, slots, software, version } = server
    const running = server.state === 'running'
    const [date] = await datesOf(server.id)
    const door = doorOf(server)
    const names = online.slice(0, 40).map(forDiscord).join(', ')
    return {
      title: server.name.slice(0, 256),
      color: running ? GREEN : server.state === 'starting' || server.state === 'stopping' ? AMBER : GREY,
      description: [
        running
          ? inOwn(m`**${inner(SERVER_STATE.running.title)}**, ${online.length} von ${slots} online`)
          : `**${inOwn(SERVER_STATE[server.state].title)}**`,
        names,
      ]
        .filter(Boolean)
        .join('\n')
        .slice(0, 4000),
      fields: [
        ...(door ? [{ name: inOwn(m`Adresse`), value: `\`${door}\``, inline: true }] : []),
        { name: inOwn(m`Version`), value: `${inOwn(SOFTWARE_INFO[software].title)} ${version}`.trim() || '–', inline: true },
        ...(date
          ? [
              {
                name: inOwn(m`Nächster Termin`),
                value: `${forDiscord(date.title)}, ${stamp(date.next, 'F')}`.slice(0, 1024),
                inline: false,
              },
            ]
          : []),
      ],
    }
  }
  const levers = (link: StoredLink, server: Server) => {
    if (link.crew.length === 0 || server.held) return []
    if (['stopped', 'crashed', 'sleeping'].includes(server.state)) return row(button(`hl:start:${server.id}`, m`Starten`, STYLE.green))
    if (server.state === 'running')
      return row(button(`hl:restart:${server.id}`, m`Neu starten`, STYLE.grey), button(`hl:stop:${server.id}`, m`Stoppen`, STYLE.grey))
    return []
  }

  const refreshBoard = async (link: StoredLink, server: Server) => {
    const body = { ...NO_PINGS, embeds: [await cardOf(server)], components: levers(link, server) }
    const looks = hash('sha256', JSON.stringify(body), 'hex').slice(0, 16)
    const before = boards.get(link.server)
    const same = before?.channel === link.board
    if (same && before.look === looks && Date.now() - before.at < OLD * 6) return
    const put = async (): Promise<string> => {
      if (same)
        try {
          await rest!.ask('PATCH', `channels/${link.board}/messages/${before.message}`, body)
          return before.message
        } catch (error) {
          if (!(error instanceof DiscordError && error.code === CODE.message)) throw error
        }
      return (await rest!.ask<{ id: string }>('POST', `channels/${link.board}/messages`, body)).id
    }
    boards.set(link.server, { channel: link.board, message: await put(), look: looks, at: Date.now() })
    db.writeSetting('discord-boards', Object.fromEntries(boards))
  }

  const ordersFor = async (guild: string) => {
    const mine = links().filter((link) => link.guild === guild)
    if (mine.length === 0) return []
    const servers = await fleet()
    const names = mine
      .flatMap(({ server }) => servers.find(({ id }) => id === server) ?? [])
      .slice(0, MOST_CHOICES)
      .map(({ id, name }) => ({ name: name.slice(0, 100), value: id }))
    const own = (text: Text) => speechOf(ownLanguage()).say(text).slice(0, 100)
    const inAll = (text: Text) =>
      Object.fromEntries(LANGUAGE_IDS.map((language) => [LOCALES[language], speechOf(language).say(text).slice(0, 100)]))
    const option = (name: string, text: Text, rest: object) => ({
      name,
      type: TEXT,
      description: own(text),
      description_localizations: inAll(text),
      ...rest,
    })
    return ORDER_IDS.filter((id) => {
      const { needs } = ORDERS[id]
      return needs === null || mine.some((link) => link[needs].length > 0)
    }).map((id) => ({
      name: id,
      type: SLASH,
      description: own(ORDERS[id].text),
      description_localizations: inAll(ORDERS[id].text),
      name_localizations: Object.fromEntries(
        Object.entries(ORDERS[id].names).map(([language, name]) => [LOCALES[language as keyof typeof LOCALES], name]),
      ),
      options: [
        ...(id === 'key' ? [option('code', m`Der Schlüssel`, { required: true, min_length: 6, max_length: 40 })] : []),
        ...(id === 'whitelist' || id === 'key' || id === 'join'
          ? [option('name', m`Name in Minecraft`, { required: true, min_length: 1, max_length: 17 })]
          : []),
        ...(id === 'command' ? [option('text', m`Der Befehl, ohne Schrägstrich`, { required: true, min_length: 1, max_length: 200 })] : []),
        ...(names.length > 1 && id !== 'key'
          ? [option('server', m`Welcher Server, sonst der aus diesem Kanal`, { required: false, choices: names })]
          : []),
      ],
    }))
  }
  const teach = async (guild: string) => {
    const { app } = stored!
    if (!guilds.has(guild)) return
    const orders = await ordersFor(guild)
    const print = hash('sha256', `${app.id}${JSON.stringify(orders)}`, 'hex').slice(0, 16)
    if (ordered.get(guild) === print || (orders.length === 0 && !ordered.has(guild))) return
    await rest!.ask('PUT', `applications/${app.id}/guilds/${guild}/commands`, orders)
    if (orders.length > 0) ordered.set(guild, print)
    else ordered.delete(guild)
    db.writeSetting('discord-orders', Object.fromEntries(ordered))
  }

  const tick = async () => {
    if (busy || state !== 'up' || !stored) return
    busy = true
    try {
      const servers = await fleet()
      const linked = links()
      const now = servers.filter(({ id }) => linked.some(({ server }) => server === id)).reduce((sum, { online }) => sum + online.length, 0)
      if (now !== count && linked.length > 0) {
        count = now
        gateway?.show()
      }
      for (const link of linked) {
        const server = servers.find(({ id }) => id === link.server)
        if (!link.board || !server || !guilds.has(link.guild)) continue
        await refreshBoard(link, server).catch((error: unknown) => trouble(link.server, textOf(error)))
      }
      for (const guild of guilds.ids()) await teach(guild).catch((error: unknown) => console.error('Discord:', reasonOf(error)))
    } finally {
      busy = false
    }
  }
  const hurry = () => {
    soon ??= setTimeout(() => {
      soon = null
      void tick()
    }, pace.haste)
    soon.unref()
  }
  const timer = setInterval(() => void tick(), ROUND)
  timer.unref()

  const sweep = async () => {
    for (const link of links()) {
      const mine = seats.get(link.server) ?? []
      if (!rest) return
      if (link.players.length === 0 || !guilds.has(link.guild)) continue
      const gone: Seat[] = []
      for (const seat of mine) {
        const roles = await rest.ask<Person>('GET', `guilds/${link.guild}/members/${seat.user}`).then(
          (person) => [...(person.roles ?? []), link.guild],
          (error: unknown) => {
            if (error instanceof DiscordError && (error.code === CODE.member || error.code === CODE.user)) return []
            throw error
          },
        )
        if (!roles.some((role) => link.players.includes(role))) gone.push(seat)
      }
      for (const seat of gone) {
        const done = await reach(HEADLAND, 'POST', `servers/${link.server}/players`, {
          action: 'disallow',
          name: seat.name,
          reason: '',
        }).then(
          () => true,
          (error: unknown) => {
            if (error instanceof Refusal && error.status === 404) return true
            console.error('Discord:', reasonOf(error))
            return false
          },
        )
        if (done)
          keepSeats(
            link.server,
            (seats.get(link.server) ?? []).filter(({ user, uuid }) => user !== seat.user || uuid !== seat.uuid),
          )
      }
    }
  }
  const rounds = setInterval(() => {
    if (state === 'up') void sweep().catch((error: unknown) => console.error('Discord:', reasonOf(error)))
  }, SWEEP)
  rounds.unref()

  const allowed = (link: StoredLink, needs: 'crew' | 'chiefs' | 'players', person: Person | undefined) =>
    link[needs].includes(link.guild) || (person?.roles ?? []).some((role) => link[needs].includes(role))

  const answer = (call: Interaction, type: number, data?: object) =>
    rest!.ask('POST', `interactions/${call.id}/${call.token}/callback`, { type, ...(data ? { data: { ...NO_PINGS, ...data } } : {}) })
  const settle = (call: Interaction, data: object) =>
    rest!.ask('PATCH', `webhooks/${stored!.app.id}/${call.token}/messages/@original`, { ...NO_PINGS, ...data })

  const DONE = { start: m`startet jetzt`, stop: m`stoppt jetzt`, restart: m`startet jetzt neu` } as const
  const power = async (link: StoredLink, action: keyof typeof DONE, person: Person | undefined): Promise<Text> => {
    await reach(agent(nameOf(person)), 'POST', `servers/${link.server}/power`, { action })
    return m`**${(await look(link.server)).name}** ${inner(DONE[action])}.`
  }
  const enroll = async (link: StoredLink, person: Person | undefined, wanted: string): Promise<Text> => {
    const user = person?.user?.id ?? ''
    const { server } = link
    if (!NAME_IN_GAME.test(wanted)) return m`So heißt kein Spieler.`
    const others = () => (seats.get(server) ?? []).filter((seat) => seat.user !== user)
    if (others().some(({ name }) => name.toLowerCase() === wanted.toLowerCase()))
      return m`**${forDiscord(wanted)}** hat sich hier schon jemand anderes eingetragen.`
    const before = seats.get(server)?.find((seat) => seat.user === user)
    const { entrance, name, uuid } = await reach<{ entrance: Entrance; name: string; uuid: string }>(
      agent(nameOf(person)),
      'POST',
      `servers/${server}/gate/admit`,
      { name: wanted, by: nameOf(person), how: 'discord', again: before?.name.toLowerCase() === wanted.toLowerCase() },
    )
    if (entrance === 'known' && before?.uuid !== uuid) return ENTERED.known(forDiscord(name), forDiscord((await look(server)).name))
    if (before && before.uuid !== uuid)
      await reach(agent(nameOf(person)), 'POST', `servers/${server}/players`, { action: 'disallow', name: before.name, reason: '' }).catch(
        (error: unknown) => console.error('Discord:', reasonOf(error)),
      )
    keepSeats(server, [...others(), { user, name, uuid }])
    const { name: title } = await look(server)
    return ENTERED[entrance](forDiscord(name), forDiscord(title))
  }
  const obey = async (call: Interaction, link: StoredLink, order: Exclude<OrderId, 'key'>): Promise<object> => {
    const given = (name: string) => String(call.data?.options?.find((option) => option.name === name)?.value ?? '').trim()
    switch (order) {
      case 'status': {
        const server = await look(link.server)
        return { embeds: [await cardOf(server)] }
      }
      case 'dates': {
        const dates = (await datesOf(link.server)).slice(0, 10)
        if (dates.length === 0) return { content: inOwn(m`Gerade steht kein Termin an.`) }
        return {
          embeds: [
            {
              title: inOwn(m`Nächste Termine`),
              color: COLORS.date,
              fields: dates.map(({ title, text, next }) => ({
                name: forDiscord(title).slice(0, 256),
                value: [`${stamp(next, 'F')} (${stamp(next, 'R')})`, forDiscord(text)].filter(Boolean).join('\n').slice(0, 1000),
              })),
            },
          ],
        }
      }
      case 'join':
        return { content: inOwn(await enroll(link, call.member, given('name'))) }
      case 'whitelist': {
        const name = given('name')
        await reach(agent(nameOf(call.member)), 'POST', `servers/${link.server}/players`, { action: 'allow', name, reason: '' })
        return { content: inOwn(m`**${forDiscord(name)}** steht jetzt auf der Whitelist.`) }
      }
      case 'command': {
        const text = given('text').replace(/^\//, '')
        const { lines } = await reach<{ lines: string[] }>(agent(nameOf(call.member)), 'POST', `servers/${link.server}/command`, {
          text,
          echo: true,
        })
        const shown = lines.join('\n').replaceAll('```', "'''").slice(0, 1700)
        return {
          content: [
            `\`${text.replaceAll('`', "'")}\``,
            shown ? `\`\`\`\n${shown}\n\`\`\`` : inOwn(m`Der Server hat dazu nichts geschrieben.`),
          ].join('\n'),
        }
      }
      default:
        return { content: inOwn(await power(link, order, call.member)) }
    }
  }

  const redeem = async (call: Interaction): Promise<object> => {
    const given = (name: string) => String(call.data?.options?.find((option) => option.name === name)?.value ?? '').trim()
    const user = call.member?.user?.id ?? ''
    const recent = (tries.get(user) ?? []).filter((at) => at > Date.now() - HOUR)
    if (recent.length >= MOST_TRIES) return { content: inOwn(m`Das waren viele Versuche. Probier es in einer Stunde noch einmal.`) }
    tries.set(user, [...recent, Date.now()])
    if (tries.size > MOST_TRIERS) for (const [key, times] of tries) if (times.every((at) => at < Date.now() - HOUR)) tries.delete(key)
    if (!NAME_IN_GAME.test(given('name'))) return { content: inOwn(m`So heißt kein Spieler.`) }
    const { text } = await keys.view(given('code'))
    const { name, doors } = await keys.use(given('code'), given('name'), true, 'discord')
    return {
      content: doors
        .map(({ name: door, address, entrance, problem }) =>
          entrance
            ? `${inOwn(ENTERED[entrance](forDiscord(name), forDiscord(door)))}${address && entrance !== 'waiting' ? ` \`${address}\`` : ''}`
            : `**${forDiscord(door)}**: ${inOwn(problem ?? '')}`,
        )
        .concat(text ? ['', `**${inOwn(m`Diese Regeln gelten`)}**`, forDiscord(text).slice(0, 1200)] : [])
        .join('\n'),
    }
  }
  const onOrder = async (call: Interaction) => {
    const order = ORDER_IDS.find((id) => id === call.data?.name)
    const mine = links().filter((link) => link.guild === call.guild_id)
    const wished = call.data?.options?.find(({ name }) => name === 'server')?.value
    const here = mine.filter((link) => link.channel === call.channel_id || link.board === call.channel_id)
    const link = wished
      ? mine.find(({ server }) => server === wished)
      : ((here.length === 1 ? here[0] : null) ?? (mine.length === 1 ? mine[0] : null))
    const alone = (text: Text) => answer(call, REPLY.say, { content: inOwn(text), flags: ONLY_YOU })
    if (!order) return alone(m`Diesen Befehl kennt Headland nicht mehr.`)
    if (order === 'key') {
      await answer(call, REPLY.later, { flags: ONLY_YOU })
      return void (await settle(
        call,
        await redeem(call).catch((error: unknown) => ({ content: inOwn(m`Das hat nicht geklappt: ${inner(textOf(error))}`) })),
      ))
    }
    if (!link)
      return alone(
        mine.length > 0 ? m`Welchen Server meinst du? Wähl ihn beim Befehl unter **server** aus.` : m`Hier ist kein Server verbunden.`,
      )
    const { needs } = ORDERS[order]
    if (needs && !allowed(link, needs, call.member)) return alone(m`Dafür fehlt dir auf Discord die Rolle.`)
    await answer(call, REPLY.later, order === 'command' || order === 'join' ? { flags: ONLY_YOU } : undefined)
    const result = await obey(call, link, order).catch((error: unknown) => ({
      content: inOwn(m`Das hat nicht geklappt: ${inner(textOf(error))}`),
    }))
    await settle(call, result)
    hurry()
  }
  const onClick = async (call: Interaction) => {
    const [, act = '', server = '', ref = ''] = (call.data?.custom_id ?? '').split(':')
    const link = links().find((entry) => entry.server === server && entry.guild === call.guild_id)
    const alone = (text: Text) => answer(call, REPLY.say, { content: inOwn(text), flags: ONLY_YOU })
    if (!link) return alone(m`Dieser Server ist nicht mehr verbunden.`)
    if (!allowed(link, 'crew', call.member)) return alone(m`Dafür fehlt dir auf Discord die Rolle.`)
    if (act === 'yes' || act === 'no') {
      await answer(call, REPLY.laterHere)
      const by = nameOf(call.member)
      const said = await reach(agent(by), 'POST', `servers/${server}/meeting/requests/${ref}`, { yes: act === 'yes' }).then(
        () => (act === 'yes' ? m`Angenommen von ${forDiscord(by)}` : m`Abgelehnt von ${forDiscord(by)}`),
        (error: unknown) => textOf(error),
      )
      const [card = {}] = call.message?.embeds ?? []
      return settle(call, { embeds: [{ ...card, footer: { text: inOwn(said).replace(/\\/g, '').slice(0, 200) } }], components: [] })
    }
    if (act === 'let' || act === 'hush') {
      await answer(call, REPLY.laterHere)
      const by = nameOf(call.member)
      const work =
        act === 'let'
          ? reach<{ failed: { why: Text }[] }>(agent(by), 'POST', `servers/${server}/gate/guests`, { names: [ref], how: 'knock' })
          : reach<{ failed?: { why: Text }[] }>(agent(by), 'PUT', `servers/${server}/gate/knocks`, { name: ref, quiet: true })
      const said = await work.then(
        ({ failed }) => failed?.[0]?.why ?? (act === 'let' ? m`Zugelassen von ${forDiscord(by)}` : m`Ausgeblendet von ${forDiscord(by)}`),
        (error: unknown) => textOf(error),
      )
      const [card = {}] = call.message?.embeds ?? []
      return settle(call, { embeds: [{ ...card, footer: { text: inOwn(said).replace(/\\/g, '').slice(0, 200) } }], components: [] })
    }
    if (act !== 'start' && act !== 'stop' && act !== 'restart') return alone(m`Diesen Befehl kennt Headland nicht mehr.`)
    await answer(call, REPLY.later, { flags: ONLY_YOU })
    if (act !== 'start' && ref !== 'sure') {
      const online = await look(server).then(
        (found) => found.online,
        () => [],
      )
      if (online.length > 0)
        return settle(call, {
          content: inOwn(m`Dort sind gerade ${online.slice(0, 20).map(forDiscord).join(', ')}. Trotzdem?`),
          components: row(button(`hl:${act}:${server}:sure`, act === 'stop' ? m`Trotzdem stoppen` : m`Trotzdem neu starten`, STYLE.red)),
        })
    }
    const text = await power(link, act, call.member).catch((error: unknown) => m`Das hat nicht geklappt: ${inner(textOf(error))}`)
    await settle(call, { content: inOwn(text) })
    hurry()
  }

  const onMessage = (message: Incoming) => {
    const { author, webhook_id: hook, type, channel_id: channel, guild_id: guild = '' } = message
    if (author.bot || hook || (type !== 0 && type !== 19)) return
    const heard = links().filter((link) => link.chat && link.guild === guild && link.channel === channel)
    if (heard.length === 0) return
    const text = forGame(
      {
        content: message.content ?? '',
        mentions: (message.mentions ?? []).map((user) => ({ id: user.id, name: nameOf(user.member, user) })),
        attachments: (message.attachments ?? []).map(({ filename, content_type: kind = '' }) => ({ filename, type: kind })),
        stickers: (message.sticker_items ?? []).map(({ name }) => name),
      },
      {
        role: (id) => guilds.roleName(guild, id),
        channel: (id) => guilds.channelName(guild, id),
        picture: inOwn(m`Bild`),
        file: inOwn(m`Datei`),
        when: (at) => new Date(at).toLocaleString(ownLanguage(), { dateStyle: 'medium', timeStyle: 'short' }),
      },
    )
    if (!text) return
    const name = nameOf(message.member, author)
    for (const link of heard)
      void reach(agent(name), 'POST', `servers/${link.server}/bridge`, { name, text }).catch((error: unknown) => {
        if (!(error instanceof Refusal && error.status === 409)) console.error('Discord:', reasonOf(error))
      })
  }

  const hear = (event: string, data: Record<string, unknown>) => {
    if (event === 'READY') guilds.know(String((data.user as { id: string }).id))
    if (event === 'MESSAGE_CREATE') return onMessage(data as unknown as Incoming)
    if (event === 'INTERACTION_CREATE') {
      const call = data as unknown as Interaction
      const work = call.type === ORDER ? onOrder(call) : call.type === CLICK ? onClick(call) : Promise.resolve()
      return void work.catch((error: unknown) => console.error('Discord:', reasonOf(error)))
    }
    if (!guilds.hear(event, data)) return
    changed()
    hurry()
  }
  const tell = (next: DiscordState, text: Text | null) => {
    state = next
    problem = text
    changed()
    if (next === 'up') hurry()
  }
  const connect = () => {
    if (!stored) return
    count = -1
    rest = createRest({ token: stored.token, home: config.home, version: config.version })
    gateway = openGateway({
      rest,
      token: stored.token,
      intents: INTENT.guilds | INTENT.messages | INTENT.content,
      presence,
      hear,
      tell,
      first: pace.first,
    })
  }
  const hangUp = () => {
    gateway?.close()
    rest?.close()
    gateway = null
    rest = null
    guilds.clear()
    hooks.clear()
    boxes.clear()
    problems.clear()
    state = 'off'
    problem = null
  }

  return {
    pace,
    tick,
    sweep,
    serve: (work: Reach) => void (reach = work),
    open: connect,
    info: (): DiscordInfo => ({
      state,
      problem,
      app: stored?.app ?? null,
      invite: stored
        ? `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: stored.app.id, scope: 'bot applications.commands', permissions: PERMISSIONS })}`
        : '',
      guilds: guilds.list(),
      links: links().map((link) => ({ ...link, problem: problems.get(link.server) ?? null })),
    }),
    async connect(token: string) {
      const probe = createRest({ token, home: config.home, version: config.version })
      type App = { id: string; name: string; icon: string | null; flags?: number }
      const {
        id,
        name,
        icon,
        flags = 0,
      } = await probe.ask<App>('GET', 'applications/@me').catch((error: unknown) => {
        const text = textOf(error)
        throw new Refusal(error instanceof DiscordError && error.status === 401 ? 400 : 502, text, { token: text })
      })
      if (!(flags & (LIMITED | WIDE))) await probe.ask('PATCH', 'applications/@me', { flags: flags | LIMITED }).catch(() => undefined)
      hangUp()
      stored = { token, app: { id, name, icon }, links: stored?.app.id === id ? stored.links : [] }
      save()
      connect()
      changed()
      return stored.app
    },
    async forget() {
      if (!stored) return
      const { app } = stored
      for (const guild of ordered.keys())
        await rest?.ask('PUT', `applications/${app.id}/guilds/${guild}/commands`, []).catch(() => undefined)
      hangUp()
      stored = null
      save()
      ordered.clear()
      boards.clear()
      seats.clear()
      db.writeSetting('discord-players', {})
      db.writeSetting('discord-orders', {})
      db.writeSetting('discord-boards', {})
      changed()
    },
    link(server: string, wish: DiscordWish) {
      if (!stored) throw new Refusal(409, m`Verbinde zuerst den Bot`)
      const guild = guilds.list().find(({ id }) => id === wish.guild)
      if (!guild) throw new Refusal(409, m`Auf diesem Discord-Server ist der Bot nicht`)
      const known = (id: string) => guild.channels.some((channel) => channel.id === id)
      if (!known(wish.channel))
        throw new Refusal(400, m`Diesen Kanal sieht der Bot nicht`, { channel: m`Diesen Kanal sieht der Bot nicht` })
      if (wish.board && !known(wish.board))
        throw new Refusal(400, m`Diesen Kanal sieht der Bot nicht`, { board: m`Diesen Kanal sieht der Bot nicht` })
      stored.links = [
        ...links().filter((link) => link.server !== server),
        { ...wish, server, events: DISCORD_EVENTS.filter((event) => wish.events.includes(event)) },
      ]
      problems.delete(server)
      save()
      changed()
      hurry()
    },
    async unlink(server: string) {
      const link = linkOf(server)
      if (!link) throw missing(m`Diese Verbindung`)
      stored!.links = links().filter((entry) => entry.server !== server)
      save()
      keepSeats(server, [])
      const board = boards.get(server)
      boards.delete(server)
      db.writeSetting('discord-boards', Object.fromEntries(boards))
      if (board) await rest?.ask('DELETE', `channels/${board.channel}/messages/${board.message}`).catch(() => undefined)
      problems.delete(server)
      changed()
      hurry()
    },
    told({ event, server, title, text, player, face, ref }: Told) {
      if (!server) return
      const link = linkOf(server.id)
      if (!link) return
      if (['join', 'leave', 'start', 'stop', 'crash', 'date'].includes(event)) hurry()
      if (event === 'chat') {
        if (link.chat && player)
          post(link.channel, { kind: 'said', server: server.id, name: player, face: face ?? null, text: forDiscord(text) })
        return
      }
      if (!link.events.includes(event)) return
      if (LINES.has(event)) {
        const line = forDiscord([title, text].filter(Boolean).join(', '))
        return post(link.channel, { kind: 'line', server: server.id, text: event === 'join' || event === 'leave' ? `-# ${line}` : line })
      }
      const steer = link.crew.length > 0
      post(link.channel, {
        kind: 'card',
        server: server.id,
        body: {
          embeds: [
            {
              title: forDiscord(title).slice(0, 256),
              ...(text ? { description: forDiscord(text).slice(0, LONGEST) } : {}),
              color: COLORS[event] ?? GREY,
              ...(title.includes(server.name) ? {} : { footer: { text: server.name.slice(0, 200) } }),
            },
          ],
          components:
            steer && event === 'request' && ref
              ? row(
                  button(`hl:yes:${server.id}:${ref}`, m`Annehmen`, STYLE.green),
                  button(`hl:no:${server.id}:${ref}`, m`Ablehnen`, STYLE.grey),
                )
              : steer && event === 'knock' && ref
                ? row(
                    button(`hl:let:${server.id}:${ref}`, m`Zulassen`, STYLE.green),
                    button(`hl:hush:${server.id}:${ref}`, m`Ausblenden`, STYLE.grey),
                  )
                : steer && (event === 'crash' || event === 'stop')
                  ? row(button(`hl:start:${server.id}`, m`Starten`, STYLE.green))
                  : [],
        },
      })
    },
    close() {
      clearInterval(timer)
      clearInterval(rounds)
      if (soon) clearTimeout(soon)
      gateway?.close()
      rest?.close()
      gateway = null
      rest = null
    },
  }
}
