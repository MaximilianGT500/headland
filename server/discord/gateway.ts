import { WebSocket } from 'ws'
import { m, type Text } from '../../shared/speech.ts'
import type { DiscordState } from '../../shared/discord.ts'
import { reasonOf, textOf } from '../errors.ts'
import { DiscordError, type Rest } from './rest.ts'

const OP = { event: 0, beat: 1, identify: 2, presence: 3, resume: 6, again: 7, invalid: 9, hello: 10, heard: 11 } as const
export const INTENT = { guilds: 1, messages: 1 << 9, content: 1 << 15 }
const FINAL = new Set([4010, 4011, 4012, 4013])
const LAST_DELAY = 60_000
const GONE = 4900
const MOST_MISSES = 3

interface Frame {
  op: number
  d: unknown
  s?: number | null
  t?: string | null
}

export type Gateway = ReturnType<typeof openGateway>

export function openGateway(tools: {
  rest: Rest
  token: string
  intents: number
  presence: () => object
  hear: (event: string, data: Record<string, unknown>) => void
  tell: (state: DiscordState, problem: Text | null) => void
  first: number
}) {
  const { rest, token, presence, hear, tell, first } = tools
  let { intents } = tools
  let socket: WebSocket | null = null
  let session: { id: string; url: string } | null = null
  let last: number | null = null
  let delay = first
  let beat: NodeJS.Timeout | null = null
  let retry: NodeJS.Timeout | null = null
  let ended = false
  let misses = 0
  let muted: Text | null = null

  const send = (op: number, d: unknown) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ op, d }))
  }
  const still = () => {
    if (beat) clearTimeout(beat)
    beat = null
  }
  const later = () => {
    if (ended) return
    retry = setTimeout(() => void connect(), delay * (0.8 + Math.random() * 0.4))
    retry.unref()
    delay = Math.min(LAST_DELAY, delay * 2)
  }
  const greet = () => {
    if (session) return send(OP.resume, { token, session_id: session.id, seq: last })
    send(OP.identify, {
      token,
      intents,
      properties: { os: process.platform, browser: 'headland', device: 'headland' },
      presence: presence(),
    })
  }

  async function connect() {
    retry = null
    if (ended) return
    tell('connecting', muted)
    let home = session?.url
    if (!home)
      try {
        home = (await rest.ask<{ url: string }>('GET', 'gateway/bot')).url
      } catch (error) {
        if (ended) return
        const lost = error instanceof DiscordError && error.status === 401
        tell(lost ? 'refused' : 'connecting', textOf(error))
        return lost ? undefined : later()
      }
    if (ended) return
    const line = new WebSocket(`${home.replace(/\/+$/, '')}/?v=10&encoding=json`, { handshakeTimeout: 15_000 })
    socket = line
    let heard = true
    const take = (data: string) => {
      const { op, d, s, t } = JSON.parse(data) as Frame
      if (typeof s === 'number') last = s
      switch (op) {
        case OP.hello: {
          misses = 0
          const every = (d as { heartbeat_interval: number }).heartbeat_interval
          const pulse = () => {
            if (!heard) return line.close(GONE)
            heard = false
            send(OP.beat, last)
            beat = setTimeout(pulse, every)
            beat.unref()
          }
          beat = setTimeout(pulse, every * Math.random())
          beat.unref()
          return greet()
        }
        case OP.heard:
          heard = true
          return
        case OP.beat:
          return send(OP.beat, last)
        case OP.again:
          return line.close(GONE)
        case OP.invalid:
          if (d !== true) {
            session = null
            last = null
          }
          return line.close(GONE)
        case OP.event: {
          const event = d as Record<string, unknown>
          if (t === 'READY') session = { id: String(event.session_id), url: String(event.resume_gateway_url) }
          if (t === 'READY' || t === 'RESUMED') {
            delay = first
            tell('up', muted)
          }
          if (t) hear(t, event)
        }
      }
    }
    line.on('message', (data) => {
      if (ended) return
      try {
        take(String(data))
      } catch (error) {
        console.error('Discord:', reasonOf(error))
      }
    })
    line.on('error', () => undefined)
    line.on('close', (code) => {
      still()
      if (socket === line) socket = null
      if (ended) return
      if (code === 4004) return tell('refused', m`Discord kennt diesen Token nicht`)
      if (code === 4014) {
        if (!(intents & INTENT.content)) return tell('refused', m`Discord erlaubt diesem Bot die Verbindung nicht`)
        intents &= ~INTENT.content
        muted = m`Der Bot darf Nachrichten nicht lesen. Schalte im Developer Portal unter Bot die Message Content Intent ein und verbinde ihn neu.`
      } else if (FINAL.has(code)) return tell('refused', m`Discord lehnt die Verbindung ab (${code})`)
      misses += 1
      if (code === 1000 || code === 1001 || code === 4007 || code === 4009 || misses >= MOST_MISSES) {
        session = null
        last = null
      }
      tell('connecting', muted)
      later()
    })
  }
  void connect()

  return {
    show: () => send(OP.presence, presence()),
    close() {
      ended = true
      still()
      if (retry) clearTimeout(retry)
      socket?.close(1000)
      socket = null
    },
  }
}
