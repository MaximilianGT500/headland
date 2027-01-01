import { AI_INFO, type AiModel } from '../../shared/ai.ts'
import { m, type Text } from '../../shared/speech.ts'
import { Refusal } from '../errors.ts'
import { FAVOURITES, WIRES, type Answer, type Place, type Question } from './wires.ts'

const PATIENCE = 20_000
const SILENCE = 180_000
const LONGEST = 30 * 60 * 1000
const MOST_BYTES = 32 * 1024 * 1024
const MOST_COMPLAINT = 64 * 1024
const TRIES = 3
const FIRST_PAUSE = 1500

export class Unusable extends Refusal {}
const badKey = (text: Text, status: Refusal['status'] = 400) => new Unusable(status, text, { key: text })
const badPlace = ({ kind }: Place, text: Text, status: Refusal['status'] = 400) =>
  new Unusable(status, text, AI_INFO[kind].own ? { url: text } : undefined)

interface Complaint {
  message?: unknown
  code?: unknown
  type?: unknown
  status?: unknown
}

function complaintIn(text: string): { message: string; code: string } {
  try {
    const found = [JSON.parse(text) as unknown].flat()[0] as Complaint & { error?: Complaint | string; detail?: unknown }
    const error: Complaint = typeof found.error === 'string' ? { message: found.error } : (found.error ?? found)
    const message = error.message ?? found.detail ?? ''
    return {
      message: typeof message === 'string' ? message : JSON.stringify(message),
      code: [error.code, error.type, error.status].filter(Boolean).join(' '),
    }
  } catch {
    return { message: text.startsWith('<') ? '' : text.trim(), code: '' }
  }
}

function refusalFor({ title, key }: Place, status: number, text: string): Refusal {
  const { message: told, code } = complaintIn(text)
  const message = key ? told.replaceAll(key, '…') : told
  const all = `${code} ${message}`
  if (status === 401 || /api[ _]?key not valid|api_key_invalid|invalid[ _]api[ _]key/i.test(all))
    return badKey(m`${title} nimmt den Schlüssel nicht an`)
  if (status === 402 || /insufficient[ _](?:quota|balance)|credit balance|billing_error/i.test(all))
    return badKey(m`Bei ${title} ist kein Guthaben mehr da`)
  if (status === 429) return new Refusal(429, m`${title} bremst gerade. Versuch es in einer Minute noch einmal.`)
  if (status >= 500) return new Refusal(502, m`${title} ist gerade überlastet. Versuch es gleich noch einmal.`)
  const reason: Text = message ? m`${title} meldet: ${message.slice(0, 300)}` : m`${title} antwortet mit ${status}`
  return status === 403 || status === 404 ? new Unusable(400, reason) : new Refusal(400, reason)
}

async function textIn(response: Response, most: number): Promise<string> {
  const decoder = new TextDecoder()
  let text = ''
  for await (const chunk of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    text += decoder.decode(chunk, { stream: true })
    if (text.length > most) break
  }
  return text.slice(0, most)
}

async function reach(place: Place, address: string, init: RequestInit): Promise<Response> {
  const response = await fetch(address, init).catch((error: unknown) => {
    if (init.signal?.aborted && (init.signal.reason as Error | undefined)?.name !== 'TimeoutError') throw error
    throw badPlace(place, m`${place.title} ist unter ${new URL(address).origin} nicht erreichbar`, 502)
  })
  if (!response.ok) throw refusalFor(place, response.status, await textIn(response, MOST_COMPLAINT).catch(() => ''))
  return response
}

export async function* eventsIn(body: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  let rest = ''
  let data: string[] = []
  const take = function* (): Generator<string> {
    for (let match; (match = /\r\n|\n|\r(?!$)/.exec(rest));) {
      const line = rest.slice(0, match.index)
      rest = rest.slice(match.index + match[0].length)
      if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5))
      if (line !== '' || data.length === 0) continue
      yield data.join('\n')
      data = []
    }
  }
  for await (const chunk of body) {
    rest += decoder.decode(chunk, { stream: true })
    yield* take()
  }
  rest += `${decoder.decode()}\n\n`
  yield* take()
}

function troubleIn(place: Place, given: unknown): Refusal | null {
  const event = given as { type?: string; error?: Complaint | null; response?: { error?: Complaint | null } }
  const error =
    event.type === 'response.failed' ? (event.response?.error ?? {}) : event.type === 'error' ? (event.error ?? event) : event.error
  if (!error) return null
  const text = JSON.stringify({ error })
  const { code } = complaintIn(text)
  return refusalFor(
    place,
    /rate_limit|429/.test(code) ? 429 : /overloaded|server_error|api_error|timeout|5\d\d|UNAVAILABLE/.test(code) ? 503 : 400,
    text,
  )
}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', () => (clearTimeout(timer), done()), { once: true })
  })

export async function ask(place: Place, question: Question): Promise<Answer> {
  const wire = WIRES[place.kind]
  const { path, body } = wire.request(place, question)
  const { signal } = question
  let spoke = false
  const onText = (part: string) => {
    spoke = true
    question.onText(part)
  }
  for (let round = 1; ; round++) {
    const silence = new AbortController()
    const longest = setTimeout(() => silence.abort(), LONGEST)
    let timer = setTimeout(() => silence.abort(), SILENCE)
    const alive = async function* (body: AsyncIterable<Uint8Array>) {
      let bytes = 0
      for await (const chunk of body) {
        clearTimeout(timer)
        timer = setTimeout(() => silence.abort(), SILENCE)
        if ((bytes += chunk.length) > MOST_BYTES) throw new Refusal(502, m`${place.title} hat etwas Unlesbares geschickt`)
        yield chunk
      }
    }
    try {
      const response = await reach(place, `${place.url}/${path}`, {
        method: 'POST',
        headers: { ...wire.headers(place), 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal: AbortSignal.any([signal, silence.signal]),
      })
      const reader = wire.reader(onText)
      if (wire.whole && response.headers.get('content-type')?.includes('application/json')) {
        reader.take(wire.whole(JSON.parse(await textIn(response, MOST_BYTES))))
        return reader.finish()
      }
      let heard = false
      for await (const data of eventsIn(alive(response.body as unknown as AsyncIterable<Uint8Array>))) {
        if (signal.aborted) throw signal.reason
        if (data === '[DONE]') break
        const event = JSON.parse(data) as unknown
        const trouble = troubleIn(place, event)
        if (trouble) throw trouble
        reader.take(event)
        heard = true
      }
      if (!heard) throw new Refusal(502, m`${place.title} hat keine Antwort geschickt`)
      const answer = reader.finish()
      if (answer.end === 'cut') throw new Refusal(502, m`Die Verbindung zu ${place.title} ist abgerissen`)
      return answer
    } catch (error) {
      if (signal.aborted) throw signal.reason
      if (silence.signal.aborted) throw new Refusal(502, m`${place.title} antwortet nicht mehr`)
      if (error instanceof SyntaxError) throw new Refusal(502, m`${place.title} hat etwas Unlesbares geschickt`)
      if (error instanceof TypeError) throw new Refusal(502, m`Die Verbindung zu ${place.title} ist abgerissen`)
      if (!(error instanceof Refusal) || (error.status !== 429 && error.status !== 502) || spoke || round >= TRIES) throw error
      await pause(FIRST_PAUSE * 3 ** (round - 1), signal)
      if (signal.aborted) throw signal.reason
    } finally {
      clearTimeout(longest)
      clearTimeout(timer)
    }
  }
}

export async function modelsOf(place: Place): Promise<{ models: AiModel[]; favourite: string }> {
  const wire = WIRES[place.kind]
  const init = { headers: wire.headers(place), signal: AbortSignal.timeout(PATIENCE) }
  if (place.kind === 'openrouter') await reach(place, `${place.url}/key`, init)
  const listed = await reach(place, `${place.url}/${wire.listing}`, init).catch((error: unknown) => {
    if (AI_INFO[place.kind].own && error instanceof Unusable && !error.fields)
      throw badPlace(place, m`Unter dieser Adresse antwortet kein Dienst, den Headland versteht. Oft fehlt am Ende /v1.`)
    throw error
  })
  const answer = (await textIn(listed, MOST_BYTES)
    .then((text) => JSON.parse(text) as unknown)
    .catch(() => null)) as Record<string, unknown> | null
  if (!Array.isArray(answer?.data ?? answer?.models))
    throw badPlace(place, m`Unter dieser Adresse antwortet kein Dienst, den Headland versteht`)
  const models = wire.models(answer).sort((one, other) => other.at - one.at || one.title.localeCompare(other.title))
  if (models.length === 0) throw new Unusable(400, m`${place.title} bietet mit diesem Schlüssel kein passendes Modell an`)
  const favourite = models.find(({ id }) => FAVOURITES[place.kind]?.test(id)) ?? models[0]!
  return { models: models.map(({ id, title }) => ({ id, title })), favourite: favourite.id }
}
