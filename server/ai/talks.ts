import { randomUUID } from 'node:crypto'
import type { AiMessage, AiPart, AiPlan, AiReady, AiTalk } from '../../shared/ai.ts'
import { may, type Access } from '../../shared/rights.ts'
import { SOFTWARE_INFO } from '../../shared/software.ts'
import { createSpeech, m, type Language } from '../../shared/speech.ts'
import type { AuditEntry, Job, PlayersState, Report, ServerDetail } from '../../shared/types.ts'
import type { Auth, Who } from '../auth.ts'
import { missing, Refusal, textOf } from '../errors.ts'
import type { Live } from '../live.ts'
import { SYSTEM } from '../wire.ts'
import { ask, Unusable } from './client.ts'
import { createWorker } from './mend.ts'
import { factsText, openingText, systemPrompt } from './prompt.ts'
import type { AiServices, StoredService } from './services.ts'
import { freshContent, Hint, lookOf, PLAN_TOOL, planFrom, toolsFor, type Hands, type Order } from './tools.ts'
import { createVeil, namesIn, withoutChat, type Veil } from './veil.ts'
import type { Call, Input, Result, Turn } from './wires.ts'

const ROUNDS = 24
const FLUSH = 80
const KEPT = 12 * 60 * 60 * 1000
const MOST_TALKS = 200
const MOST_TURNS = 120
const MOST_RUNS = 3
const MOST_NAMES = 5000
const { say } = createSpeech('en')

export type Reach = <T>(who: Who, method: string, path: string, body?: unknown) => Promise<T>

interface Pending {
  call: Call
  calls: Call[]
  others: Result[]
  plan: AiPlan
  orders: Order[]
}

interface Talk {
  shown: AiTalk
  who: Who
  language: Language
  service: StoredService
  veil: Veil
  turns: Turn[]
  run: AbortController | null
  pending: Pending | null
  timer: NodeJS.Timeout | null
  usedAt: number
}

export interface Wish {
  talk: string | null
  text: string
  about: string
  language: Language
}

export type Talks = ReturnType<typeof createTalks>

const revealed = (veil: Veil, input: Input): Input =>
  Object.fromEntries(Object.entries(input).map(([key, value]) => [key, typeof value === 'string' ? veil.show(value) : value]))
const pointedAt = (veil: Veil, about: string) => (about ? withoutChat(about.split('\n'), veil.knows).join('\n') : '')

export function createTalks({
  auth,
  live,
  reach,
  services,
  jobOf,
}: {
  auth: Auth
  live: Live
  reach: Reach
  services: AiServices
  jobOf: (id: string) => Job | null
}) {
  const talks = new Map<string, Talk>()
  const { mend } = createWorker({ jobOf })

  const channel = ({ shown }: Talk) => `ai:${shown.id}`
  const publish = (talk: Talk) => {
    if (talk.timer) clearTimeout(talk.timer)
    talk.timer = null
    live.publish(channel(talk), { ...talk.shown, messages: talk.shown.messages.slice(-2) })
  }
  const touch = (talk: Talk) => {
    talk.timer ??= setTimeout(() => publish(talk), FLUSH)
  }

  const find = (who: Who, id: string) => {
    const talk = talks.get(id)
    if (!talk || talk.who.id !== who.id) throw missing(m`Diese Unterhaltung`)
    talk.usedAt = Date.now()
    return talk
  }
  const latest = (who: Who, server: string) =>
    [...talks.values()]
      .filter((talk) => talk.who.id === who.id && talk.shown.server === server)
      .sort((one, other) => other.usedAt - one.usedAt)[0]
  const forget = (talk: Talk) => {
    talk.run?.abort()
    if (talk.timer) clearTimeout(talk.timer)
    talks.delete(talk.shown.id)
  }
  const sweep = () => {
    const old = [...talks.values()].sort((one, other) => one.usedAt - other.usedAt)
    for (const talk of old) if (!talk.run && (talk.usedAt < Date.now() - KEPT || talks.size > MOST_TALKS)) forget(talk)
  }

  const accessOf = (who: Who, server: string): Access => {
    const access = auth.accessOf(who, server)
    if (!access) throw missing(m`Den Server`)
    return access
  }
  const allowed = (who: Who, server: string) => {
    const access = auth.accessOf(who, server)
    const staff = who.admin || who.rights.some((right) => right !== 'create')
    return access !== null && !who.key && may(access, 'console') && (services.audience() === 'console' || staff)
  }

  const handsOf = ({ who, shown: { server }, veil, service }: Talk): Hands => ({
    server,
    access: accessOf(who, server),
    small: service.kind === 'ollama',
    veil,
    get: (path) => reach(who, 'GET', `servers/${server}${path ? `/${path}` : ''}`),
    ask: (path, body) => reach(who, 'POST', `servers/${server}/${path}`, body),
    look: (path) => reach(who, 'GET', path),
  })

  const reply = ({ veil }: Talk, { call, calls, others }: Pending, text: string, failed = false): Turn => ({
    kind: 'results',
    results: calls.flatMap(({ id, name }) =>
      id === call.id ? [{ id, name, text: veil.hide(text), failed }] : others.filter((entry) => entry.id === id),
    ),
  })

  const speak = (talk: Talk, from: AiMessage['from'], parts: AiPart[]) => {
    const message: AiMessage = { id: (talk.shown.messages.at(-1)?.id ?? 0) + 1, from, at: Date.now(), parts }
    talk.shown.messages.push(message)
    return message
  }

  const gather = async (talk: Talk, question: string, about: string) => {
    const hands = handsOf(talk)
    const { access, get, small, veil } = hands
    const detail = await get<ServerDetail>('')
    const [report, players, content, audit] = await Promise.all([
      get<Report>('report'),
      get<PlayersState>('players').catch(() => null),
      SOFTWARE_INFO[detail.software].content && may(access, 'content') ? freshContent(hands).catch(() => null) : null,
      may(access, 'settings') ? get<AuditEntry[]>('audit').catch((): AuditEntry[] => []) : [],
    ])
    const known = (players?.players ?? []).toSorted((one, other) => (other.lastAt ?? 0) - (one.lastAt ?? 0)).slice(0, MOST_NAMES)
    veil.spare((content?.files ?? []).flatMap(({ name, id }) => [name, id ?? name]))
    veil.learn([...detail.online, ...namesIn(report.lines), ...known.map(({ name }) => name)])
    const facts = { detail, report, content, audit, now: Date.now(), knows: veil.knows }
    return veil.hide(openingText(facts, question, pointedAt(veil, about), small))
  }

  const carryOut = async (talk: Talk, hands: Hands, call: Call, message: AiMessage): Promise<Result> => {
    const answer = (text: string, failed = false): Result => ({ id: call.id, name: call.name, text: hands.veil.hide(text), failed })
    if (!call.input) return answer('The arguments were not valid JSON.', true)
    const tool = lookOf(call.name)
    if (!tool) return answer(`There is no tool ${call.name}.`, true)
    const input = tool.outside ? call.input : revealed(hands.veil, call.input)
    const part: AiPart = { kind: 'look', what: tool.shows(input), mark: 'busy' }
    message.parts.push(part)
    touch(talk)
    try {
      const text = await tool.run(hands, input)
      part.mark = 'done'
      return answer(text)
    } catch (error) {
      part.mark = 'failed'
      return answer(error instanceof Hint ? error.message : say(textOf(error)), true)
    } finally {
      touch(talk)
    }
  }

  const proposal = async (hands: Hands, { input }: Call, message: AiMessage): Promise<Pick<Pending, 'plan' | 'orders'>> => {
    const { orders, title, reason, restart } = await planFrom(hands, input ?? {})
    const plan: AiPlan = {
      id: randomUUID(),
      title,
      reason,
      restart,
      steps: orders.map(({ change }) => ({ ...change, mark: 'open', error: null })),
      state: 'open',
      stage: null,
      backup: null,
      error: null,
    }
    message.parts.push({ kind: 'plan', plan })
    return { plan, orders }
  }

  const work = async (talk: Talk, message: AiMessage, signal: AbortSignal) => {
    const hands = handsOf(talk)
    const tools = toolsFor(hands.access)
    const system = systemPrompt(talk.language)
    for (let round = 0; round < ROUNDS; round++) {
      let heard = ''
      let part: Extract<AiPart, { kind: 'text' }> | null = null
      const { raw, calls, end, input, output } = await ask(talk.service, {
        model: talk.service.model.id,
        system,
        turns: talk.turns,
        tools,
        signal,
        onText(piece) {
          heard += piece
          if (!part) {
            part = { kind: 'text', text: '' }
            message.parts.push(part)
          }
          part.text = hands.veil.show(heard)
          touch(talk)
        },
      })
      services.count(talk.who.id, talk.service.id, { input, output })
      if (raw !== null) talk.turns.push({ kind: 'model', raw })
      if (end === 'refused') throw new Refusal(409, m`${talk.service.title} möchte darauf nicht antworten`)
      if (end === 'long') throw new Refusal(409, m`Die Antwort wurde zu lang. Frag nach einem kleineren Teil.`)
      if (calls.length === 0) {
        if (!heard.trim()) throw new Refusal(502, m`${talk.service.title} hat keine Antwort geschickt`)
        return
      }
      const results: Result[] = []
      let pending: Pending | null = null
      talk.turns.push({ kind: 'results', results })
      for (const call of calls) {
        const answer = (text: string) => results.push({ id: call.id, name: call.name, text: hands.veil.hide(text), failed: true })
        if (signal.aborted) answer('The person stopped here.')
        else if (call.name !== PLAN_TOOL) results.push(await carryOut(talk, hands, call, message))
        else if (pending) answer('Only one fix at a time. The person decides about the first one now.')
        else
          try {
            pending = { call, calls, others: results, ...(await proposal(hands, call, message)) }
          } catch (error) {
            answer(error instanceof Hint ? error.message : say(textOf(error)))
          }
      }
      if (pending) {
        talk.turns.pop()
        talk.pending = pending
        return
      }
      if (signal.aborted) throw signal.reason
    }
    throw new Refusal(409, m`Das war sehr viel auf einmal. Frag nach einem kleineren Teil.`)
  }

  const persist = async (talk: Talk, message: AiMessage, signal: AbortSignal) => {
    for (;;)
      try {
        await work(talk, message, signal)
        return services.trouble(talk.service.id, null)
      } catch (error) {
        const silent = error instanceof Refusal && error.status === 502 && !message.parts.some(({ kind }) => kind === 'text')
        if (error instanceof Unusable) services.trouble(talk.service.id, error.text)
        else if (!silent) throw error
        const next = talk.turns.some(({ kind }) => kind === 'model') ? null : services.after(talk.service.id)
        if (!next) throw error
        message.parts.push({ kind: 'look', what: m`${talk.service.title} antwortet nicht, ${next.title} übernimmt`, mark: 'done' })
        talk.service = next
        talk.shown.service = next.title
        talk.shown.model = next.model.title
      }
  }

  const run = (talk: Talk, begin: (message: AiMessage, signal: AbortSignal) => Promise<void>, message = speak(talk, 'ai', [])) => {
    const stop = new AbortController()
    talk.run = stop
    talk.shown.busy = true
    talk.shown.error = null
    publish(talk)
    void (async () => {
      try {
        await begin(message, stop.signal)
        await persist(talk, message, stop.signal)
      } catch (error) {
        if (!stop.signal.aborted) talk.shown.error = textOf(error)
        if (!stop.signal.aborted && !(error instanceof Refusal)) console.error('KI:', error)
      } finally {
        for (const part of message.parts) if (part.kind === 'look' && part.mark === 'busy') part.mark = 'failed'
        talk.run = null
        talk.shown.busy = false
        talk.usedAt = Date.now()
        publish(talk)
      }
    })()
  }

  live.opens('ai', (id) => [talks.get(id)?.shown].filter(Boolean))

  return {
    allowed,
    owns: (who: Who, id: string) => talks.get(id)?.who.id === who.id,

    ready(who: Who, server: string): AiReady | null {
      const service = services.first()
      if (!service || !allowed(who, server)) return null
      const { id, kind, title, model } = service
      return { service: { id, kind, title, model }, left: services.left(who.id), talk: latest(who, server)?.shown.id ?? null }
    },

    start(who: Who, server: string, { talk: known, text, about, language }: Wish): string {
      if (!allowed(who, server)) throw new Refusal(403, m`Dafür fehlt dir das Recht`)
      if (services.left(who.id) === 0) throw new Refusal(429, m`Für heute hast du alle Fragen an die KI gestellt`)
      sweep()
      const old = known ? find(who, known) : null
      if (old && old.shown.server !== server) throw missing(m`Diese Unterhaltung`)
      if (old?.run) throw new Refusal(409, m`Die KI arbeitet noch. Warte auf die Antwort oder halt sie an.`)
      if ([...talks.values()].filter((talk) => talk.run && talk.who.id === who.id).length >= MOST_RUNS)
        throw new Refusal(409, m`Die KI arbeitet noch. Warte auf die Antwort oder halt sie an.`)
      const chosen = services.first()
      if (!chosen) throw new Refusal(409, m`Noch ist keine KI verbunden`)
      const kept = old && services.list().find(({ id, model }) => id === old.service.id && model.id === old.service.model.id)
      const goesOn = old && kept?.problem === null && old.turns.length < MOST_TURNS
      const service = goesOn ? kept : chosen
      const talk: Talk = goesOn
        ? old
        : {
            shown: { id: randomUUID(), server, service: service.title, model: service.model.title, busy: false, error: null, messages: [] },
            who,
            language,
            service,
            veil: createVeil(),
            turns: [],
            run: null,
            pending: null,
            timer: null,
            usedAt: Date.now(),
          }
      if (!goesOn) for (const past of talks.values()) if (past.who.id === who.id && past.shown.server === server && !past.run) forget(past)
      talk.who = who
      talk.language = language
      talk.service = service
      talks.set(talk.shown.id, talk)
      speak(talk, 'person', [{ kind: 'text', text }, ...(about ? [{ kind: 'quote' as const, text: about }] : [])])
      services.count(who.id, service.id, { asks: 1 })
      run(talk, async (message) => {
        if (talk.pending) {
          const { pending } = talk
          talk.pending = null
          pending.plan.state = 'declined'
          const lines = pointedAt(talk.veil, about)
          const pointed = lines ? `\n\nThey point at these lines:\n${lines}` : ''
          talk.turns.push(reply(talk, pending, `The person has not accepted this fix. They write: ${text}${pointed}`))
          return
        }
        if (talk.turns.length === 0) {
          const part: AiPart = { kind: 'look', what: m`Liest Konsole und Zustand des Servers`, mark: 'busy' }
          message.parts.push(part)
          touch(talk)
          talk.turns.push({ kind: 'person', text: await gather(talk, text, about) })
          part.mark = 'done'
          return
        }
        const detail = await handsOf(talk).get<ServerDetail>('')
        const { knows, learn } = talk.veil
        learn(detail.online)
        const now = factsText({ detail, report: null, content: null, audit: [], now: Date.now(), knows }, true)
        const lines = pointedAt(talk.veil, about)
        const asked = talk.veil.hide(
          [text, ...(lines ? [`Lines the person points at:\n${lines}`] : []), `<server>\n${now}\n</server>`].join('\n\n'),
        )
        const last = talk.turns.at(-1)
        if (last?.kind === 'person') last.text += `\n\n${asked}`
        else if (last?.kind === 'results') last.results.at(-1)!.text += `\n\nThe person writes: ${asked}`
        else talk.turns.push({ kind: 'person', text: asked })
      })
      return talk.shown.id
    },

    decide(who: Who, id: string, plan: string, accept: boolean) {
      const talk = find(who, id)
      const { pending } = talk
      if (!pending || pending.plan.id !== plan) throw new Refusal(409, m`Dieser Vorschlag ist nicht mehr offen`)
      if (talk.run) throw new Refusal(409, m`Die KI arbeitet noch. Warte auf die Antwort oder halt sie an.`)
      if (!allowed(who, talk.shown.server)) throw new Refusal(403, m`Dafür fehlt dir das Recht`)
      talk.pending = null
      talk.who = who
      if (!accept) {
        pending.plan.state = 'declined'
        talk.turns.push(reply(talk, pending, 'The person declined this fix.'))
        publish(talk)
        return
      }
      const { server } = talk.shown
      const { plan: agreed } = pending
      agreed.state = 'busy'
      run(talk, async (_message, signal) => {
        const { text, failed } = await mend({
          plan: pending.plan,
          orders: pending.orders,
          signal,
          veil: talk.veil,
          tell: () => touch(talk),
          call: (method, path, body) => reach(who, method, `servers/${server}${path ? `/${path}` : ''}`, body),
          save: (body) => reach(SYSTEM, 'POST', `servers/${server}/backups`, body),
        }).catch((error: unknown) => {
          agreed.stage = null
          agreed.error ??= textOf(error)
          if (agreed.state === 'busy') agreed.state = 'failed'
          return { text: `The person accepted the fix, but Headland could not finish or check it: ${say(textOf(error))}`, failed: true }
        })
        talk.turns.push(reply(talk, pending, text, failed))
      })
    },

    stop(who: Who, id: string) {
      find(who, id).run?.abort()
    },
    drop(who: Who, id: string) {
      const talk = find(who, id)
      if (talk.shown.messages.some(({ parts }) => parts.some((part) => part.kind === 'plan' && part.plan.state === 'busy')))
        throw new Refusal(409, m`Gerade wird ein Vorschlag übernommen. Warte, bis das fertig ist.`)
      forget(talk)
    },
    close() {
      for (const talk of [...talks.values()]) forget(talk)
    },
  }
}
