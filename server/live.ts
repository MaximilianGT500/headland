import type { WebSocketLike } from '@hono/node-server'

const FLUSH = 40
const FULL = 4 * 1024 * 1024
const MOST_CHANNELS = 5000
const PERSONAL = new Set(['jobs', 'changed', 'news', 'bell'])

export interface Guest {
  user: string
  may: (channel: string) => boolean
  sees: (channel: string, item: unknown) => boolean
}

interface Client extends Guest {
  socket: WebSocketLike & { bufferedAmount?: number }
  channels: Set<string>
}

export type Live = ReturnType<typeof createLive>

export function createLive() {
  const clients = new Set<Client>()
  const waiting = new Map<string, unknown[]>()
  const openers = new Map<string, (rest: string) => unknown>()
  const watched = new Map<string, number>()
  let timer: NodeJS.Timeout | null = null

  const tooSlow = ({ socket }: Client) => {
    if ((socket.bufferedAmount ?? 0) <= FULL) return false
    socket.close(1013, 'zu langsam')
    return true
  }
  const flush = () => {
    timer = null
    for (const [channel, items] of waiting) {
      const personal = PERSONAL.has(channel)
      const frame = personal ? '' : JSON.stringify({ ch: channel, d: items })
      for (const client of clients) {
        if (!client.channels.has(channel) || client.socket.readyState !== 1) continue
        if (tooSlow(client)) continue
        const own = personal ? items.filter((item) => client.sees(channel, item)) : items
        if (own.length > 0) client.socket.send(personal ? JSON.stringify({ ch: channel, d: own }) : frame)
      }
    }
    waiting.clear()
  }

  const count = (channel: string, by: number) => {
    const next = (watched.get(channel) ?? 0) + by
    if (next > 0) watched.set(channel, next)
    else watched.delete(channel)
  }

  return {
    publish(channel: string, item: unknown) {
      if (!watched.has(channel)) return
      const items = waiting.get(channel)
      if (items) items.push(item)
      else waiting.set(channel, [item])
      timer ??= setTimeout(flush, FLUSH)
    },
    changed(...areas: string[]) {
      for (const area of areas) this.publish('changed', area)
    },
    opens(kind: string, first: (rest: string) => unknown) {
      openers.set(kind, first)
    },
    peek: (kind: string, rest: string) => (openers.get(kind)?.(rest) as unknown[] | undefined)?.[0],
    watchers: (channel: string) => watched.get(channel) ?? 0,
    join(socket: WebSocketLike, guest: Guest) {
      const client: Client = { ...guest, socket, channels: new Set() }
      clients.add(client)
      return {
        message(text: string) {
          let call: { sub?: unknown; unsub?: unknown }
          try {
            call = JSON.parse(text) as typeof call
          } catch {
            return
          }
          const channel = call.sub ?? call.unsub
          if (typeof channel !== 'string' || channel.length > 80) return
          if (call.unsub !== undefined) {
            if (client.channels.delete(channel)) count(channel, -1)
            return
          }
          if (client.channels.has(channel) || client.channels.size >= MOST_CHANNELS || !client.may(channel)) return
          if (socket.readyState !== 1 || tooSlow(client)) return
          const [kind, rest = ''] = channel.split(':')
          const first = openers.get(kind!)?.(rest)
          client.channels.add(channel)
          count(channel, 1)
          if (first === undefined) return
          const own = PERSONAL.has(channel) && Array.isArray(first) ? first.filter((item) => client.sees(channel, item)) : first
          socket.send(JSON.stringify({ ch: channel, first: own }))
        },
        leave() {
          clients.delete(client)
          for (const channel of client.channels) count(channel, -1)
          client.channels.clear()
        },
      }
    },
    drop(user: string) {
      for (const client of clients) if (client.user === user) client.socket.close(4001, 'Neu anmelden')
    },
    close() {
      if (timer) clearTimeout(timer)
      for (const client of clients) client.socket.close(1001, 'Neustart')
    },
  }
}
