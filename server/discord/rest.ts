import { m, type Text } from '../../shared/speech.ts'
import { Refusal, Spoken } from '../errors.ts'

const HOME = 'https://discord.com/api/v10'
const TRIES = 5
const LONGEST_WAIT = 60

export const CODE = {
  channel: 10003,
  member: 10007,
  user: 10013,
  message: 10008,
  webhook: 10015,
  crowded: 30007,
  answered: 40060,
  access: 50001,
  permission: 50013,
}

export class DiscordError extends Spoken {
  readonly status: number
  readonly code: number

  constructor(status: number, code: number, text: Text) {
    super(text)
    this.status = status
    this.code = code
  }
}

const explain = (status: number, code: number, message: string): Text => {
  if (status === 401) return m`Discord kennt diesen Token nicht`
  if (code === CODE.access) return m`Der Bot sieht diesen Kanal nicht`
  if (code === CODE.permission) return m`Dem Bot fehlt in diesem Kanal ein Recht`
  if (code === CODE.channel) return m`Diesen Kanal gibt es auf Discord nicht mehr`
  return m`Discord antwortet mit ${status}: ${message}`
}

const readJson = (text: string): unknown => {
  try {
    return text ? JSON.parse(text) : null
  } catch {
    return null
  }
}

export type Rest = ReturnType<typeof createRest>

export function createRest({ token, home, version }: { token: string; home: string; version: string }) {
  const lines = new Map<string, Promise<unknown>>()
  let closed = false

  const once = async (method: string, path: string, body: unknown): Promise<Response> =>
    fetch(`${HOME}/${path}`, {
      method,
      headers: {
        authorization: `Bot ${token}`,
        'user-agent': `DiscordBot (${home}, ${version})`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {
      throw new Refusal(502, m`${'discord.com'} ist gerade nicht erreichbar`)
    })
  const pause = (seconds: number) => new Promise((done) => setTimeout(done, Math.min(LONGEST_WAIT, Math.max(0.05, seconds)) * 1000).unref())

  const run = async <T>(method: string, path: string, body: unknown): Promise<T> => {
    for (let attempt = 0; attempt < TRIES && !closed; attempt++) {
      const answer = await once(method, path, body)
      if (answer.status === 429) {
        const { retry_after: wait } = (await answer.json().catch(() => ({}))) as { retry_after?: number }
        await pause(Number(wait ?? answer.headers.get('retry-after') ?? 1) || 1)
        continue
      }
      if (answer.headers.get('x-ratelimit-remaining') === '0' && answer.status < 400) {
        const left = Number(answer.headers.get('x-ratelimit-reset-after') ?? 0)
        if (left > 0 && left < LONGEST_WAIT) await pause(left)
      }
      const text = await answer.text()
      const given = readJson(text) as T & { code?: number; message?: string }
      if (answer.ok) return given
      throw new DiscordError(answer.status, given?.code ?? 0, explain(answer.status, given?.code ?? 0, given?.message ?? answer.statusText))
    }
    throw new Refusal(502, m`Discord bremst uns gerade`)
  }

  return {
    ask: <T>(method: string, path: string, body?: unknown): Promise<T> => {
      const line = path.split('/').slice(0, 2).join('/')
      if (line.startsWith('interactions/')) return run<T>(method, path, body)
      const work = (lines.get(line) ?? Promise.resolve()).then(() => run<T>(method, path, body))
      const settled = work.catch(() => undefined)
      lines.set(line, settled)
      void settled.then(() => lines.get(line) === settled && lines.delete(line))
      return work
    },
    close: () => void (closed = true),
  }
}
