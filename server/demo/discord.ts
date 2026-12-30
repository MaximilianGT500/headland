import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import { rightsIn } from '../discord/guilds.ts'

type Json = Record<string, unknown>

export interface FakeUser {
  id: string
  username: string
  global_name: string | null
  bot?: boolean
}
interface FakeRole {
  id: string
  name: string
  color: number
  position: number
  permissions: string
  managed: boolean
}
interface FakeChannel {
  id: string
  type: number
  name: string
  position: number
  parent_id: string | null
  permission_overwrites: { id: string; type: number; allow: string; deny: string }[]
}
interface FakeGuild {
  id: string
  name: string
  icon: string | null
  roles: FakeRole[]
  channels: FakeChannel[]
  members: { user: FakeUser; nick: string | null; roles: string[] }[]
}
export interface FakeMessage {
  id: string
  channel_id: string
  webhook: string | null
  body: Json
  edits: number
}
interface Reply {
  type: number
  data: Json
  final: boolean
}

export const BOT_TOKEN = 'MTA5OTg4Nzc2NjU1NDQzMzIyMQ.GhIjKl.abcdefghijklmnopqrstuvwxyz0123456789AB'
export const APP = '1099887766554433221'
const HOOK_NAME = /discord|clyde/i
const BITS = { view: 1n << 10n, send: 1n << 11n, embed: 1n << 14n, history: 1n << 16n, hooks: 1n << 29n }
const ORDER_NAME = /^[-_\u02BC\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u
const ANSWER_IN = 3000
const LIVES = 15 * 60_000

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const refuse = (status: number, code: number, message: string) => json({ message, code }, status)
const wrong = (what: string) => refuse(400, 50035, `Invalid Form Body: ${what}`)

let serial = 1_400_000_000_000_000
export const flake = () => String(1_000_000_000_000_000_000n + BigInt(serial++))

function faultIn(body: Json): string | null {
  const {
    content,
    embeds = [],
    components = [],
    allowed_mentions: pings,
    username,
    avatar_url: face,
  } = body as {
    content?: string
    embeds?: { title?: string; description?: string; footer?: { text: string }; fields?: { name: string; value: string }[] }[]
    components?: { type: number; components: { type: number; style?: number; custom_id?: string; label?: string }[] }[]
    allowed_mentions?: { parse?: unknown }
    username?: string
    avatar_url?: string
  }
  if (!content && embeds.length === 0 && components.length === 0) return 'Cannot send an empty message'
  if ((content ?? '').length > 2000) return 'content'
  if (embeds.length > 10) return 'embeds'
  let sum = 0
  for (const { title = '', description = '', footer, fields = [] } of embeds) {
    if (title.length > 256 || description.length > 4096 || (footer?.text ?? '').length > 2048 || fields.length > 25) return 'embed'
    if (footer && !footer.text) return 'embed.footer.text'
    for (const { name, value } of fields) {
      if (!name || !value || name.length > 256 || value.length > 1024) return 'embed.fields'
      sum += name.length + value.length
    }
    sum += title.length + description.length + (footer?.text ?? '').length
    if (!title && !description && fields.length === 0) return 'embed is empty'
  }
  if (sum > 6000) return 'embeds are too long'
  for (const row of components) {
    if (row.type !== 1 || row.components.length === 0 || row.components.length > 5) return 'components'
    const ids = row.components.map(({ custom_id: id }) => id)
    if (new Set(ids).size !== ids.length) return 'custom_id is used twice'
    for (const { type, style = 0, custom_id: id = '', label = '' } of row.components)
      if (type !== 2 || style < 1 || style > 4 || !id || id.length > 100 || !label || label.length > 80) return 'button'
  }
  if (pings && !Array.isArray(pings.parse)) return 'allowed_mentions'
  if (username !== undefined && (!username || username.length > 80 || HOOK_NAME.test(username))) return 'username'
  if (face !== undefined && !/^https:\/\//.test(face)) return 'avatar_url'
  return null
}

function faultInOrders(list: unknown): string | null {
  if (!Array.isArray(list) || list.length > 100) return 'commands'
  const names = (all: unknown, own: string) =>
    [own, ...Object.values((all ?? {}) as Record<string, string>)].every((name) => ORDER_NAME.test(name) && name === name.toLowerCase())
  const texts = (all: unknown, own: string) =>
    [own, ...Object.values((all ?? {}) as Record<string, string>)].every((text) => text.length >= 1 && text.length <= 100)
  const locales = (all: unknown) =>
    Object.keys((all ?? {}) as object).every((key) => /^(?:de|fr|it|nl|pl|es-ES|pt-BR|en-US|en-GB)$/.test(key))
  for (const order of list as Json[]) {
    if (order.type !== 1 || !names(order.name_localizations, String(order.name))) return `name ${String(order.name)}`
    if (!texts(order.description_localizations, String(order.description ?? ''))) return `description of ${String(order.name)}`
    if (!locales(order.name_localizations) || !locales(order.description_localizations)) return 'locale'
    const options = (order.options ?? []) as Json[]
    if (options.length > 25) return 'options'
    let free = false
    for (const option of options) {
      if (option.type !== 3 || !names(option.name_localizations, String(option.name))) return 'option'
      if (!texts(option.description_localizations, String(option.description ?? ''))) return 'option description'
      if (option.required && free) return 'Required options must be placed before non-required options'
      free ||= !option.required
      const choices = (option.choices ?? []) as { name: string; value: string }[]
      if (choices.length > 25 || choices.some(({ name, value }) => !name || name.length > 100 || value.length > 100)) return 'choices'
    }
  }
  return new Set((list as Json[]).map(({ name }) => name)).size === list.length ? null : 'names are not unique'
}

export type FakeDiscord = ReturnType<typeof createFakeDiscord>

export function createFakeDiscord() {
  const bot: FakeUser = { id: APP, username: 'Headland', global_name: null, bot: true }
  const guilds: FakeGuild[] = []
  const messages: FakeMessage[] = []
  const hooks: { id: string; token: string; channel: string; name: string; app: string }[] = []
  const orders = new Map<string, Json[]>()
  const calls: { method: string; path: string; body: unknown }[] = []
  const talks = new Map<string, { token: string; at: number; replies: Reply[]; heard: () => void }>()
  const sessions = new Map<string, { seq: number; intents: number; sent: string[] }>()
  const lines = new Map<WebSocket, string>()
  const presences: Json[] = []
  let gateway: Promise<{ port: number; close: () => void }> | null = null

  const fake = {
    bot,
    guilds,
    messages,
    hooks,
    orders,
    calls,
    presences,
    flags: 0,
    canEditFlags: true,
    slow: 0,
    beat: 41_250,
    lines: () => lines.size,
    sessions: () => sessions.size,

    guild(name: string, wish: { roles?: string[]; channels?: string[]; granted?: string } = {}) {
      const id = flake()
      const everyone = { id, name: '@everyone', color: 0, position: 0, permissions: '1024', managed: false }
      const mine = { id: flake(), name: 'Headland', color: 0, position: 1, permissions: wish.granted ?? '2684439552', managed: true }
      const roles = (wish.roles ?? []).map((role, index) => ({
        id: flake(),
        name: role,
        color: index === 0 ? 0xf5a524 : 0,
        position: index + 2,
        permissions: '0',
        managed: false,
      }))
      const group = { id: flake(), type: 4, name: 'Text', position: 0, parent_id: null, permission_overwrites: [] }
      const channels = (wish.channels ?? ['minecraft']).map((channel, index) => ({
        id: flake(),
        type: 0,
        name: channel,
        position: index,
        parent_id: group.id,
        permission_overwrites: [],
      }))
      const guild: FakeGuild = {
        id,
        name,
        icon: null,
        roles: [everyone, mine, ...roles],
        channels: [group, ...channels],
        members: [{ user: bot, nick: null, roles: [mine.id] }],
      }
      guilds.push(guild)
      return guild
    },
    person(guild: FakeGuild, name: string, roles: string[] = [], nick: string | null = null): FakeUser {
      const user = { id: flake(), username: name.toLowerCase(), global_name: name }
      guild.members.push({ user, nick, roles: guild.roles.filter((role) => roles.includes(role.name)).map(({ id }) => id) })
      return user
    },
    channel: (guild: FakeGuild, name: string) => guild.channels.find((channel) => channel.name === name)!.id,
    role: (guild: FakeGuild, name: string) => guild.roles.find((role) => role.name === name)!.id,
    in: (channel: string) => messages.filter(({ channel_id: at }) => at === channel),

    emit(event: string, data: Json, needs = 0) {
      for (const session of sessions.values()) {
        if (needs && !(session.intents & needs)) continue
        const blind = event === 'MESSAGE_CREATE' && !(session.intents & (1 << 15))
        session.sent.push(
          JSON.stringify({ op: 0, t: event, s: ++session.seq, d: blind ? { ...data, content: '', attachments: [], embeds: [] } : data }),
        )
      }
      for (const [line, id] of lines) line.send(sessions.get(id)!.sent.at(-1)!)
    },
    say(guild: FakeGuild, channel: string, user: FakeUser, content: string, more: Json = {}) {
      const { nick = null, roles = [] } = guild.members.find((member) => member.user.id === user.id) ?? {}
      this.emit(
        'MESSAGE_CREATE',
        {
          id: flake(),
          type: 0,
          channel_id: channel,
          guild_id: guild.id,
          author: user,
          member: { nick, roles },
          content,
          mentions: [],
          attachments: [],
          ...more,
        },
        1 << 9,
      )
    },
    async interact(guild: FakeGuild, channel: string, user: FakeUser, type: number, data: Json, message?: Json): Promise<Reply> {
      const { nick = null, roles = [] } = guild.members.find((member) => member.user.id === user.id) ?? {}
      const id = flake()
      const token = `aW50${id}`
      return new Promise((done, fail) => {
        const timer = setTimeout(() => fail(new Error('Auf die Interaktion kam keine Antwort')), 6000)
        const talk = {
          token,
          at: Date.now(),
          replies: [] as Reply[],
          heard: () => {
            const last = talk.replies.at(-1)!
            if (!last.final) return
            clearTimeout(timer)
            done(last)
          },
        }
        talks.set(id, talk)
        this.emit('INTERACTION_CREATE', {
          id,
          token,
          type,
          application_id: APP,
          guild_id: guild.id,
          channel_id: channel,
          member: { user, nick, roles, permissions: '0' },
          data,
          locale: 'de',
          ...(message ? { message } : {}),
        })
      })
    },
    order(guild: FakeGuild, channel: string, user: FakeUser, name: string, options: Record<string, string> = {}) {
      if (!orders.get(guild.id)?.some((order) => order.name === name)) return Promise.reject(new Error(`/${name} gibt es dort nicht`))
      const given = Object.entries(options).map(([key, value]) => ({ name: key, type: 3, value }))
      return this.interact(guild, channel, user, 2, { id: flake(), name, type: 1, ...(given.length > 0 ? { options: given } : {}) })
    },
    click(guild: FakeGuild, user: FakeUser, message: FakeMessage, label: string) {
      const rows = (message.body.components ?? []) as { components: { label: string; custom_id: string }[] }[]
      const found = rows.flatMap((row) => row.components).find((entry) => entry.label === label)
      if (!found) return Promise.reject(new Error(`Den Knopf „${label}“ gibt es nicht`))
      return this.interact(
        guild,
        message.channel_id,
        user,
        3,
        { custom_id: found.custom_id, component_type: 2 },
        { id: message.id, ...message.body },
      )
    },
    drop(code: number) {
      for (const line of lines.keys()) line.close(code)
    },
    forgetSessions: () => sessions.clear(),
    async close() {
      const open = await gateway
      open?.close()
      gateway = null
    },

    async rest(method: string, path: string, body: unknown, headers: Headers): Promise<Response> {
      calls.push({ method, path, body })
      if (!/^DiscordBot \(https?:\/\/\S+, [\d.]+\)/.test(headers.get('user-agent') ?? ''))
        return refuse(403, 40333, 'internal network error')
      if (fake.slow > 0) {
        fake.slow--
        return json({ message: 'You are being rate limited.', retry_after: 0.06, global: false }, 429, { 'retry-after': '1' })
      }
      const parts = path.split('?')[0]!.split('/')
      const [area, one = '', two = '', three = ''] = parts
      const given = (body ?? {}) as Json
      if (area === 'interactions') {
        const talk = talks.get(one)
        if (method !== 'POST' || three !== 'callback' || !talk || talk.token !== two) return refuse(404, 10062, 'Unknown interaction')
        if (Date.now() - talk.at > ANSWER_IN) return refuse(404, 10062, 'Unknown interaction')
        if (talk.replies.length > 0) return refuse(400, 40060, 'Interaction has already been acknowledged.')
        const { type, data = {} } = given as { type?: number; data?: Json }
        if (type !== 4 && type !== 5 && type !== 6 && type !== 7) return wrong('type')
        const fault = type === 4 ? faultIn(data) : null
        if (fault) return wrong(fault)
        talk.replies.push({ type, data, final: type === 4 || type === 7 })
        talk.heard()
        return new Response(null, { status: 204 })
      }
      if (area === 'webhooks' && one === APP) {
        const talk = [...talks.values()].find(({ token }) => token === two)
        if (!talk || talk.replies.length === 0 || Date.now() - talk.at > LIVES) return refuse(404, 10015, 'Unknown Webhook')
        if (method !== 'PATCH' || three !== 'messages' || parts[4] !== '@original') return refuse(405, 0, '405: Method Not Allowed')
        const fault = faultIn(given)
        if (fault) return wrong(fault)
        talk.replies.push({ type: talk.replies[0]!.type, data: { ...talk.replies[0]!.data, ...given }, final: true })
        talk.heard()
        return json({ id: flake() })
      }
      if (area === 'webhooks') {
        const hook = hooks.find(({ id, token }) => id === one && token === two)
        if (!hook) return refuse(404, 10015, 'Unknown Webhook')
        if (method !== 'POST') return refuse(405, 0, '405: Method Not Allowed')
        const fault = faultIn(given)
        if (fault) return wrong(fault)
        const message: FakeMessage = { id: flake(), channel_id: hook.channel, webhook: hook.id, body: given, edits: 0 }
        messages.push(message)
        fake.emit(
          'MESSAGE_CREATE',
          {
            id: message.id,
            type: 0,
            channel_id: hook.channel,
            webhook_id: hook.id,
            author: { id: hook.id, username: given.username, bot: true },
            content: given.content,
            mentions: [],
            attachments: [],
            guild_id: guilds.find(({ channels }) => channels.some(({ id }) => id === hook.channel))?.id,
          },
          1 << 9,
        )
        return json({ id: message.id })
      }
      if (headers.get('authorization') !== `Bot ${BOT_TOKEN}`) return refuse(401, 0, '401: Unauthorized')
      if (path === 'applications/@me') {
        if (method === 'PATCH') {
          const { flags } = given as { flags?: number }
          if (typeof flags !== 'number' || (flags ^ fake.flags) & ~((1 << 13) | (1 << 15) | (1 << 19))) return wrong('flags')
          if (!fake.canEditFlags) return refuse(403, 50013, 'Missing Permissions')
          fake.flags = flags
        }
        return json({ id: APP, name: 'Headland', icon: null, flags: fake.flags, bot, bot_public: true })
      }
      if (path === 'gateway/bot') {
        gateway ??= openLine()
        const { port } = await gateway
        return json({
          url: `ws://127.0.0.1:${port}`,
          shards: 1,
          session_start_limit: { total: 1000, remaining: 999, reset_after: 14400000, max_concurrency: 1 },
        })
      }
      if (area === 'applications' && one === APP && two === 'guilds' && parts[4] === 'commands') {
        if (!guilds.some(({ id }) => id === three)) return refuse(403, 50001, 'Missing Access')
        if (method !== 'PUT') return refuse(405, 0, '405: Method Not Allowed')
        const fault = faultInOrders(body)
        if (fault) return wrong(fault)
        orders.set(three, body as Json[])
        return json(body)
      }
      if (area === 'guilds' && two === 'members' && three) {
        const guild = guilds.find(({ id }) => id === one)
        if (!guild) return refuse(404, 10004, 'Unknown Guild')
        if (method !== 'GET') return refuse(405, 0, '405: Method Not Allowed')
        const member = guild.members.find(({ user }) => user.id === three)
        return member ? json(member) : refuse(404, 10007, 'Unknown Member')
      }
      if (area === 'channels') {
        const guild = guilds.find(({ channels }) => channels.some(({ id }) => id === one))
        const channel = guild?.channels.find(({ id }) => id === one)
        if (!guild || !channel) return refuse(404, 10003, 'Unknown Channel')
        const { roles: mine } = guild.members.find(({ user }) => user.id === bot.id)!
        const rights = rightsIn({ id: guild.id, roles: new Map(guild.roles.map((role) => [role.id, role])), mine }, bot.id, channel)
        if (!(rights & BITS.view)) return refuse(403, 50001, 'Missing Access')
        if (two === 'webhooks') {
          if (!(rights & BITS.hooks)) return refuse(403, 50013, 'Missing Permissions')
          const show = ({ id, token, name, app }: (typeof hooks)[number]) => ({
            id,
            type: 1,
            name,
            token,
            application_id: app,
            channel_id: one,
          })
          if (method === 'GET') return json(hooks.filter((hook) => hook.channel === one).map(show))
          const { name = '' } = given as { name?: string }
          if (!name || name.length > 80 || HOOK_NAME.test(name)) return wrong('name')
          const hook = { id: flake(), token: `${'t'.repeat(60)}${flake().slice(-6)}`, channel: one, name, app: APP }
          hooks.push(hook)
          return json(show(hook))
        }
        if (two === 'messages') {
          if (method === 'POST' || method === 'PATCH') {
            if (!(rights & BITS.send)) return refuse(403, 50013, 'Missing Permissions')
            if (Array.isArray(given.embeds) && given.embeds.length > 0 && !(rights & BITS.embed))
              return refuse(403, 50013, 'Missing Permissions')
            const fault = faultIn(given)
            if (fault) return wrong(fault)
          }
          if (method === 'POST') {
            const message: FakeMessage = { id: flake(), channel_id: one, webhook: null, body: given, edits: 0 }
            messages.push(message)
            fake.emit(
              'MESSAGE_CREATE',
              {
                id: message.id,
                type: 0,
                channel_id: one,
                guild_id: guild.id,
                author: bot,
                content: given.content ?? '',
                mentions: [],
                attachments: [],
              },
              1 << 9,
            )
            return json({ id: message.id })
          }
          const at = messages.findIndex(({ id, channel_id: place }) => id === three && place === one)
          if (at < 0) return refuse(404, 10008, 'Unknown Message')
          if (method === 'DELETE') {
            messages.splice(at, 1)
            return new Response(null, { status: 204 })
          }
          Object.assign(messages[at]!.body, given)
          messages[at]!.edits++
          return json({ id: three })
        }
      }
      return refuse(404, 0, '404: Not Found')
    },
  }

  async function openLine() {
    const http = createServer()
    const wss = new WebSocketServer({ server: http, maxPayload: 4096 })
    http.listen(0, '127.0.0.1')
    http.unref()
    await once(http, 'listening')
    wss.on('connection', (line, request) => {
      const { searchParams: wish } = new URL(request.url ?? '/', 'ws://discord')
      if (wish.get('v') !== '10' || wish.get('encoding') !== 'json') return line.close(4012, 'Invalid API version')
      let quiet: NodeJS.Timeout | null = null
      let sends = 0
      const listen = () => {
        if (quiet) clearTimeout(quiet)
        quiet = setTimeout(() => line.close(4009, 'Session timed out'), fake.beat * 2)
        quiet.unref()
      }
      const send = (op: number, d: unknown) => line.send(JSON.stringify({ op, d, s: null, t: null }))
      listen()
      send(10, { heartbeat_interval: fake.beat })
      line.on('close', (code) => {
        if (quiet) clearTimeout(quiet)
        const id = lines.get(line)
        lines.delete(line)
        if (id && (code === 1000 || code === 1001)) sessions.delete(id)
      })
      line.on('error', () => undefined)
      line.on('message', (data) => {
        if (++sends > 120) return line.close(4008, 'Rate limited')
        const { op, d } = JSON.parse(String(data)) as { op: number; d: Json }
        const id = lines.get(line)
        if (op === 1) {
          listen()
          return send(11, null)
        }
        if (op === 2) {
          if (id) return line.close(4005, 'Already authenticated')
          const { token, intents, properties } = d as { token?: string; intents?: unknown; properties?: Json }
          if (token !== BOT_TOKEN) return line.close(4004, 'Authentication failed')
          if (typeof intents !== 'number' || !properties?.os || !properties.browser || !properties.device)
            return line.close(4013, 'Invalid intents')
          if (intents & (1 << 15) && !(fake.flags & ((1 << 18) | (1 << 19)))) return line.close(4014, 'Disallowed intents')
          const session = flake()
          sessions.set(session, { seq: 0, intents, sent: [] })
          lines.set(line, session)
          const { port } = http.address() as AddressInfo
          const tell = (t: string, data: unknown) => {
            const state = sessions.get(session)!
            state.sent.push(JSON.stringify({ op: 0, t, s: ++state.seq, d: data }))
            line.send(state.sent.at(-1)!)
          }
          tell('READY', {
            v: 10,
            user: bot,
            guilds: guilds.map((guild) => ({ id: guild.id, unavailable: true })),
            session_id: session,
            resume_gateway_url: `ws://127.0.0.1:${port}`,
            application: { id: APP, flags: fake.flags },
          })
          for (const guild of guilds) tell('GUILD_CREATE', guild)
          return
        }
        if (op === 6) {
          const { token, session_id: wanted, seq } = d as { token?: string; session_id?: string; seq?: number }
          const state = sessions.get(wanted ?? '')
          if (token !== BOT_TOKEN) return line.close(4004, 'Authentication failed')
          if (!state) return send(9, false)
          if (typeof seq !== 'number' || seq > state.seq) return line.close(4007, 'Invalid seq')
          lines.set(line, wanted!)
          for (const frame of state.sent.slice(seq)) line.send(frame)
          state.sent.push(JSON.stringify({ op: 0, t: 'RESUMED', s: ++state.seq, d: {} }))
          return line.send(state.sent.at(-1)!)
        }
        if (!id) return line.close(4003, 'Not authenticated')
        if (op === 3) {
          const { since, activities, status, afk } = d
          const fine =
            (since === null || typeof since === 'number') &&
            Array.isArray(activities) &&
            typeof status === 'string' &&
            typeof afk === 'boolean'
          if (!fine) return line.close(4002, 'Decode error')
          return void presences.push(d)
        }
        line.close(4001, 'Unknown opcode')
      })
    })
    return {
      port: (http.address() as AddressInfo).port,
      close: () => {
        for (const line of wss.clients) line.terminate()
        wss.close()
        http.close()
      },
    }
  }

  return fake
}
