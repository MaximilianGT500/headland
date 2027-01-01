import { randomUUID } from 'node:crypto'
import { AI_INFO, type AiAudience, type AiKind, type AiModel, type AiService, type AiSettings } from '../../shared/ai.ts'
import { m, type Text } from '../../shared/speech.ts'
import type { Database } from '../db.ts'
import { missing, Refusal } from '../errors.ts'
import { inOwn } from '../speech.ts'
import { modelsOf } from './client.ts'
import type { Place } from './wires.ts'

const SHOWN_DAYS = 30
const KEPT_DAYS = 90
const USUAL_LIMIT = 50

export interface StoredService {
  id: string
  kind: AiKind
  title: string
  url: string
  key: string
  model: AiModel
  problem: Text | null
}

interface Stored {
  services: StoredService[]
  audience: AiAudience
  limit: number
}

export interface ServiceWish {
  id: string | null
  kind: AiKind
  title: string
  url: string
  key: string
}

export type AiServices = ReturnType<typeof createAiServices>

const dayOf = (at: number) => new Date(at).toLocaleDateString('sv-SE')
const dayBefore = (now: number, days: number) => {
  const day = new Date(now)
  return dayOf(new Date(day.getFullYear(), day.getMonth(), day.getDate() - days, 12).getTime())
}
const hintOf = (key: string) => (key.length > 12 ? key.slice(-4) : key && '…')
const titleOf = (kind: AiKind, title: string, url: string) => title || (kind === 'custom' ? new URL(url).host : inOwn(AI_INFO[kind].title))

export function createAiServices(db: Database) {
  const read = (): Stored => ({ services: [], audience: 'console', limit: USUAL_LIMIT, ...db.readSetting<Partial<Stored>>('ai') })
  const write = (patch: Partial<Stored>) => db.writeSetting('ai', { ...read(), ...patch })
  const find = (id: string) => {
    const found = read().services.find((entry) => entry.id === id)
    if (!found) throw missing(m`Diese KI`)
    return found
  }
  const change = (id: string, patch: Partial<StoredService>) =>
    write({ services: read().services.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)) })

  const placeFrom = ({ id, kind, title, url, key }: ServiceWish): Place => {
    const known = id ? find(id) : null
    const { url: usual, own, keyless } = AI_INFO[kind]
    const address = (own ? url || usual : usual).replace(/\/+$/, '')
    if (!/^https?:\/\//.test(address))
      throw new Refusal(400, m`Trag die Adresse ein`, { url: m`Die Adresse beginnt mit http:// oder https://` })
    const secret = key || (known?.kind === kind && known.url === address ? known.key : '')
    if (!secret && !keyless) throw new Refusal(400, m`Hier fehlt der Schlüssel`, { key: m`Hier fehlt der Schlüssel` })
    return { kind, title: titleOf(kind, title, address), url: address, key: secret }
  }

  return {
    find,
    list: () => read().services,
    first: (): StoredService | null => read().services[0] ?? null,
    after(id: string): StoredService | null {
      const { services } = read()
      const place = services.findIndex((entry) => entry.id === id)
      return place < 0 ? null : (services[place + 1] ?? null)
    },
    troubled: () => read().services.flatMap(({ title, problem }) => (problem ? [{ title, problem }] : [])),
    audience: () => read().audience,

    settings(now = Date.now()): AiSettings {
      const { services, audience, limit } = read()
      const spent = new Map(
        db
          .all<{ day: string; asks: number; input: number; output: number }>(
            'SELECT day, sum(asks) AS asks, sum(input) AS input, sum(output) AS output FROM ai_use WHERE day > ? GROUP BY day',
            dayBefore(now, SHOWN_DAYS),
          )
          .map((entry) => [entry.day, entry]),
      )
      return {
        services: services.map(({ key, ...entry }): AiService => ({ ...entry, hint: hintOf(key) })),
        audience,
        limit,
        days: Array.from({ length: SHOWN_DAYS }, (_, index) => {
          const day = dayBefore(now, SHOWN_DAYS - 1 - index)
          return spent.get(day) ?? { day, asks: 0, input: 0, output: 0 }
        }),
      }
    },
    change: (patch: Pick<Stored, 'audience' | 'limit'>) => write(patch),
    models: (wish: ServiceWish) => modelsOf(placeFrom(wish)),

    async save(wish: ServiceWish & { model: AiModel }): Promise<string> {
      const place = placeFrom(wish)
      await modelsOf(place)
      const id = wish.id ?? randomUUID()
      const next: StoredService = { ...place, id, model: wish.model, problem: null }
      const { services } = read()
      write({ services: wish.id ? services.map((entry) => (entry.id === id ? next : entry)) : [...services, next] })
      return id
    },
    lead(id: string) {
      const chosen = find(id)
      write({ services: [chosen, ...read().services.filter((entry) => entry.id !== id)] })
      return chosen.title
    },
    remove(id: string) {
      const { title } = find(id)
      write({ services: read().services.filter((entry) => entry.id !== id) })
      return title
    },
    trouble(id: string, problem: Text | null) {
      const known = read().services.find((entry) => entry.id === id)
      if (known && (known.problem !== null || problem !== null)) change(id, { problem })
    },

    count(user: string, service: string, { asks = 0, input = 0, output = 0 }, now = Date.now()) {
      db.run(
        `INSERT INTO ai_use (day, user_id, service, asks, input, output) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET asks = asks + excluded.asks, input = input + excluded.input, output = output + excluded.output`,
        dayOf(now),
        user,
        service,
        asks,
        input,
        output,
      )
    },
    left(user: string, now = Date.now()): number | null {
      const { limit } = read()
      if (limit === 0) return null
      const spent = db.get<{ asks: number | null }>('SELECT sum(asks) AS asks FROM ai_use WHERE day = ? AND user_id = ?', dayOf(now), user)
      return Math.max(0, limit - (spent?.asks ?? 0))
    },
    tidy: (now = Date.now()) => db.run('DELETE FROM ai_use WHERE day < ?', dayBefore(now, KEPT_DAYS)),
  }
}
