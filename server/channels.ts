import { createHmac } from 'node:crypto'
import { forDiscord } from '../shared/discord.ts'
import { m, type Text } from '../shared/speech.ts'
import type { Hook, NotifyEvent } from '../shared/types.ts'
import { Refusal, Spoken } from './errors.ts'
import { inOwn } from './speech.ts'

export interface Message {
  event: NotifyEvent
  server: { id: string; name: string } | null
  title: string
  text: string
  player: string | null
}

export interface Target {
  kind: Hook['kind']
  target: string
  token: string | null
  secret: string | null
}

interface Parcel {
  url: string
  body: string
  headers?: Record<string, string>
}

const COLORS: Record<NotifyEvent, number> = {
  start: 0x12a37f,
  stop: 0x8c8c8c,
  crash: 0xff5147,
  lag: 0xf5a524,
  newcomer: 0x12a37f,
  knock: 0xf5a524,
  gate: 0x8f73ff,
  task: 0xff5147,
  update: 0x5bb4ff,
  node: 0xff5147,
  login: 0xf5a524,
  join: 0x12a37f,
  leave: 0x8c8c8c,
  chat: 0xd6d6d6,
  death: 0xff5147,
  feat: 0xf5c542,
  backup: 0x12a37f,
  resources: 0xf5a524,
  date: 0x8f73ff,
  request: 0x35b5c4,
  weekly: 0xd6d6d6,
}
const TRIES = 3
const MOST_EMBEDDED = 5400

export const TOGETHER: Record<Hook['kind'], number> = { discord: 10, telegram: 10, slack: 10, ntfy: 10, json: 1 }

const clean = (text: string) => text.replace(/§./g, '').replace(/@(everyone|here)/g, '@\u200b$1')
const clip = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text)
const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const headOf = ({ title, server }: Message) => clean(server && !title.includes(server.name) ? `${server.name}: ${title}` : title)
const plain = (message: Message) => [headOf(message), clean(message.text)].filter(Boolean).join('\n')

const PACKERS: Record<Hook['kind'], (to: Target, messages: Message[]) => Parcel> = {
  discord: ({ target }, messages) => ({
    url: target,
    body: JSON.stringify({
      username: 'Headland',
      allowed_mentions: { parse: [] },
      embeds: messages.map((message) => ({
        title: clip(forDiscord(clean(message.title)), 256),
        ...(message.text
          ? { description: clip(forDiscord(clean(message.text)), Math.min(2000, Math.floor(MOST_EMBEDDED / messages.length) - 256)) }
          : {}),
        color: COLORS[message.event],
        timestamp: new Date().toISOString(),
        ...(message.server ? { footer: { text: clip(message.server.name, 200) } } : {}),
      })),
    }),
  }),
  telegram: ({ target, token }, messages) => ({
    url: `https://api.telegram.org/bot${token}/sendMessage`,
    body: JSON.stringify({
      chat_id: target,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      text: messages
        .map(
          (message) =>
            `<b>${escapeHtml(clip(headOf(message), 300))}</b>${message.text ? `\n${escapeHtml(clip(clean(message.text), 2000))}` : ''}`,
        )
        .reduce((all, part) => (all.length + part.length > 3900 ? all : `${all}\n${part}`)),
    }),
  }),
  slack: ({ target }, messages) => ({
    url: target,
    body: JSON.stringify({
      text: clip(escapeHtml(headOf(messages[0]!)), 300),
      blocks: messages.map((message) => ({ type: 'section', text: { type: 'plain_text', text: clip(plain(message), 2900) } })),
    }),
  }),
  ntfy: ({ target, token }, messages) => {
    const address = new URL(target)
    const topic = decodeURIComponent(address.pathname.replace(/^\/+|\/+$/g, ''))
    const alone = messages.length === 1
    return {
      url: address.origin,
      body: JSON.stringify({
        topic,
        title: clip(alone ? headOf(messages[0]!) : inOwn(m`${messages.length} Meldungen`), 200),
        message: clip(alone ? clean(messages[0]!.text) || headOf(messages[0]!) : messages.map(headOf).join('\n'), 3500),
        priority: messages.some(({ event }) => event === 'crash' || event === 'resources') ? 4 : 3,
      }),
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
    }
  },
  json: ({ target, secret }, [message]) => {
    const body = JSON.stringify({ ...message, at: new Date().toISOString() })
    return {
      url: target,
      body,
      ...(secret ? { headers: { 'x-headland-signature': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` } } : {}),
    }
  },
}

const local = (host: string) => host === 'localhost' || host === '127.0.0.1'

export function checkTarget(kind: Hook['kind'], target: string, token: string | null) {
  const refuse = (text: Text) => new Refusal(400, text, { target: text })
  if (kind === 'telegram') {
    if (!/^(?:-?\d{3,20}|@\w{4,32})$/.test(target)) throw refuse(m`Eine Chat-ID ist eine Zahl, ein Kanalname beginnt mit @`)
    if (!token || !/^\d{5,20}:[\w-]{20,}$/.test(token))
      throw new Refusal(400, m`Der Bot-Token sieht so aus: 123456:ABC…`, { token: m`Der Bot-Token sieht so aus: 123456:ABC…` })
    return
  }
  const address = URL.canParse(target) ? new URL(target) : null
  if (!address || !/^https?:$/.test(address.protocol)) throw refuse(m`Trag eine vollständige Adresse ein, die mit https:// beginnt`)
  if (kind === 'discord' && !/^(?:(?:ptb|canary)\.)?discord(?:app)?\.com$/.test(address.hostname) && !local(address.hostname))
    throw refuse(m`Sie beginnt mit https://discord.com/api/webhooks/`)
  if (kind === 'slack' && address.hostname !== 'hooks.slack.com' && !local(address.hostname))
    throw refuse(m`Sie beginnt mit https://hooks.slack.com/services/`)
  if (kind === 'ntfy' && !/^\/[\w-]{1,64}$/.test(address.pathname)) throw refuse(m`Sie sieht so aus: https://ntfy.sh/dein-thema`)
}

const waitOf = async (response: Response) => {
  const { retry_after: discord, parameters } = (await response.json().catch(() => ({}))) as {
    retry_after?: number
    parameters?: { retry_after?: number }
  }
  return Math.min(30, Number(discord ?? parameters?.retry_after ?? response.headers.get('retry-after') ?? 2) || 2) * 1000
}

export async function deliver(to: Target, messages: Message[]): Promise<void> {
  const { url, body, headers } = PACKERS[to.kind](to, messages)
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
      signal: AbortSignal.timeout(10_000),
    })
    if (response.status === 429) {
      const wait = await waitOf(response)
      await new Promise((done) => setTimeout(done, wait))
      continue
    }
    await response.body?.cancel()
    if (!response.ok) throw new Spoken(m`Der Empfänger antwortet mit ${response.status}`)
    return
  }
  throw new Spoken(m`Der Empfänger bremst uns`)
}
