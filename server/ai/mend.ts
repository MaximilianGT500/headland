import type { AiChange, AiPlan } from '../../shared/ai.ts'
import { createSpeech, m } from '../../shared/speech.ts'
import {
  SERVER_STATE,
  STOPPED,
  type ContentState,
  type FileContent,
  type Job,
  type Report,
  type ServerDetail,
  type ServerState,
} from '../../shared/types.ts'
import { Refusal, textOf } from '../errors.ts'
import { inOwn } from '../speech.ts'
import { condense } from './condense.ts'
import { swap, type Order } from './tools.ts'
import { namesIn, withoutChat, type Veil } from './veil.ts'

const LOOK = 250
const JOB_UNKNOWN = 15_000
const STOP_WAIT = 4 * 60 * 1000
const START_WAIT = 10 * 60 * 1000
const AFTERMATH = 2500
const TOUCHES_FILES: ReadonlySet<AiChange['kind']> = new Set(['edit', 'rename', 'remove', 'update', 'install', 'software'])
const NEEDS_GAME: ReadonlySet<AiChange['kind']> = new Set(['rule', 'command'])
const UP: ReadonlySet<ServerState> = new Set(['running', 'starting', 'stopping'])
const { say } = createSpeech('en')

export interface MendCall {
  plan: AiPlan
  orders: Order[]
  signal: AbortSignal
  veil: Pick<Veil, 'learn' | 'knows'>
  tell: () => void
  call: <T>(method: string, path: string, body?: unknown) => Promise<T>
  save: (body: unknown) => Promise<{ job: Job }>
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

const among = (shown: string, lines: string) => `\n${shown}\n`.includes(`\n${lines}\n`)

export function linesSince(before: string[], now: string[]): string[] {
  for (let gone = 0; gone < before.length; gone++) {
    const left = before.length - gone
    if (left <= now.length && before[gone] === now[0] && before.slice(gone).every((line, index) => line === now[index]))
      return now.slice(left)
  }
  return now
}

export function createWorker({ jobOf }: { jobOf: (id: string) => Job | null }) {
  const finished = async ({ job }: { job: Job | null }) => {
    if (!job) return
    let seenAt = Date.now()
    let seen = false
    for (;;) {
      const found = jobOf(job.id)
      if (found) [seen, seenAt] = [true, Date.now()]
      if (found?.state === 'failed') throw new Refusal(409, found.error ?? m`Der Schritt ist gescheitert`)
      if (found?.state === 'done') return
      if (Date.now() - seenAt > JOB_UNKNOWN) {
        if (seen) throw new Refusal(409, m`Der Schritt ist gescheitert`)
        return
      }
      await sleep(LOOK)
    }
  }

  const carry = async ({ change, find, replace }: Order, call: MendCall['call']) => {
    const detail = () => call<ServerDetail>('GET', '')
    switch (change.kind) {
      case 'memory':
        return call('PUT', '', { ...(await detail()).settings, memory: change.memory })
      case 'java':
        return call('PUT', '', { ...(await detail()).settings, java: change.java })
      case 'flags':
        return call('PUT', '', { ...(await detail()).settings, flags: change.flags })
      case 'property':
        return call('PUT', 'properties', { [change.key]: change.value })
      case 'rule':
        return call('PUT', 'rules', { name: change.key, value: change.value })
      case 'edit': {
        const { path, fresh } = change
        if (fresh) return call('PUT', 'files/text', { path, text: replace, changedAt: null })
        const now = await call<FileContent>('GET', `files/text?${new URLSearchParams({ path })}`)
        const windows = now.text.includes('\r\n')
        const next = swap(now.text.replaceAll('\r\n', '\n'), find, replace, 0)
        if (!next || !among(change.before, next.before) || !among(change.after, next.after))
          throw new Refusal(409, m`${path} hat sich inzwischen geändert`)
        return call('PUT', 'files/text', { path, text: windows ? next.text.replaceAll('\n', '\r\n') : next.text, changedAt: now.changedAt })
      }
      case 'rename':
        return call('POST', 'files/move', {
          paths: [change.path],
          target: change.path.split('/').slice(0, -1).join('/'),
          name: change.name,
        })
      case 'toggle':
        return call('POST', 'content/toggle', { paths: [change.path], on: change.on })
      case 'remove':
        return call('POST', 'content/remove', { paths: [change.path] })
      case 'update': {
        const { files } = await call<ContentState>('GET', 'content')
        if (files.find(({ path }) => path === change.path)?.update?.number !== change.to)
          throw new Refusal(409, m`${change.path} hat sich inzwischen geändert`)
        return finished(await call<{ job: Job }>('POST', 'content/update', { paths: [change.path] }))
      }
      case 'install':
        return finished(
          await call<{ job: Job }>('POST', 'content', { source: 'modrinth', project: change.project, release: change.release }),
        )
      case 'software': {
        const { software } = await detail()
        return finished(
          await call<{ job: Job }>('POST', 'software', { software, version: change.version, loader: change.loader, backup: false }),
        )
      }
      case 'command':
        return call('POST', 'command', { text: change.text })
    }
  }

  return {
    async mend({ plan, orders, signal, veil, tell, call, save }: MendCall): Promise<{ text: string; failed: boolean }> {
      const detail = () => call<ServerDetail>('GET', '')
      const stage = (text: AiPlan['stage']) => {
        plan.stage = text
        tell()
      }
      const settled = async (wait: number, there: (state: ServerState) => boolean, patient = false) => {
        const until = Date.now() + wait
        for (;;) {
          const now = await detail()
          if (there(now.state) || Date.now() > until || (signal.aborted && !patient)) return now
          await sleep(LOOK * 2)
        }
      }
      const start = async () => {
        tried = true
        stage(m`Der Server startet`)
        await call('POST', 'power', { action: 'start' })
        return settled(START_WAIT, (state) => state !== 'starting')
      }

      const before = await detail()
      const wasUp = UP.has(before.state)
      const { lines: seen } = await call<Report>('GET', 'report')
      const software = orders.some(({ change }) => change.kind === 'software')
      const pause = wasUp && (plan.restart || software)
      const later = plan.restart || pause
      const indexed = orders.map((order, index) => ({ order, step: plan.steps[index]! }))
      const first = indexed.filter(({ order }) => !NEEDS_GAME.has(order.change.kind))
      const inGame = indexed.filter(({ order }) => NEEDS_GAME.has(order.change.kind))
      const begun = Date.now()
      let last = before
      let running = wasUp
      let tried = false

      const go = async (part: typeof indexed) => {
        for (const { order, step } of part) {
          step.mark = 'busy'
          stage(null)
          try {
            await carry(order, call)
            step.mark = 'done'
          } catch (error) {
            step.mark = 'failed'
            step.error = textOf(error)
            throw error
          } finally {
            tell()
          }
        }
      }

      plan.state = 'busy'
      try {
        if (pause || before.state === 'crashed') {
          if (pause) stage(m`Der Server wird gestoppt`)
          await call('POST', 'power', { action: 'stop' }).catch((error: unknown) => {
            if (pause) throw error
          })
          running = false
          if (pause && UP.has((await settled(STOP_WAIT, (state) => !UP.has(state), true)).state))
            throw new Refusal(409, m`Der Server ließ sich nicht stoppen`)
        }
        if (first.some(({ order }) => TOUCHES_FILES.has(order.change.kind))) {
          stage(m`Ein Backup wird angelegt`)
          const { job } = await save({ note: inOwn(m`Vor der Reparatur durch die KI`) })
          await finished({ job })
          plan.backup = job.id
        }
        if (signal.aborted) throw new Refusal(409, STOPPED)
        await go(first)
        if (later) {
          last = await start()
          running = last.state === 'running'
        }
        if (inGame.length > 0) await go(inGame)
        plan.state = 'done'
      } catch (error) {
        plan.state = 'failed'
        plan.error = textOf(error)
        if (wasUp && !running && !tried) await start().catch(() => undefined)
      }
      stage(null)

      await sleep(AFTERMATH)
      last = await detail()
      if (last.state === 'crashed' || last.state === 'broken') plan.state = 'failed'
      if (last.state === 'crashed') plan.error ??= last.problem?.title ?? m`Der Server ist wieder abgestürzt`
      const { lines, crash } = await call<Report>('GET', 'report')
      const fresh = later ? lines : linesSince(seen, lines)
      veil.learn([...last.online, ...namesIn(fresh)])
      const told = plan.steps.map(({ kind, mark, error }, index) => `Step ${index + 1} (${kind}): ${mark}${error ? `, ${say(error)}` : ''}`)
      return {
        failed: plan.state === 'failed',
        text: [
          'The person accepted the fix.',
          ...told,
          ...(plan.error ? [`Problem: ${say(plan.error)}`] : []),
          `State of the server now: ${say(SERVER_STATE[last.state].title)}`,
          ...(last.problem ? [`Headland noticed: ${say(last.problem.title)}. ${say(last.problem.text)}`] : []),
          `<console>\n${condense(withoutChat(fresh, veil.knows), 200, 25_000) || 'nothing new'}\n</console>`,
          ...(crash && crash.at > begun && last.state === 'crashed'
            ? [`<crash_report>\n${crash.text.slice(0, 16_000)}\n</crash_report>`]
            : []),
          'Tell the person in one or two sentences whether it worked. If a problem is left, go on looking for it.',
        ].join('\n'),
      }
    },
  }
}
