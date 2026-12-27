import type { AiMessage, AiReady, AiSettings, AiTalk } from '@shared/ai.ts'
import type { ContentState } from '@shared/types.ts'
import { topicOf } from '../../server/demo/topics.ts'
import { recording, replyOf, type Scene } from './data.ts'
import { changed, start, stop, tell } from './wire.ts'

const FIRST_ANSWER = 2
const RESTART = 2800

let timers: ReturnType<typeof setTimeout>[] = []
let made = 0

const channelOf = (id: string) => `ai:${id}`
const talkOf = (id: string) => recording.firsts[channelOf(id)]?.[0] as AiTalk | undefined

function show(id: string, frame: AiTalk) {
  const fresh = new Set(frame.messages.map((message) => message.id))
  const older = talkOf(id)?.messages.filter((message) => !fresh.has(message.id)) ?? []
  recording.firsts[channelOf(id)] = [{ ...frame, messages: [...older, ...frame.messages] }]
  tell(channelOf(id), [frame])
}

function play(id: string, server: string, scene: Scene, shift: number, change: (message: AiMessage) => AiMessage = (message) => message) {
  const now = Date.now()
  timers = scene.map(({ t, talk }) =>
    setTimeout(
      () =>
        show(id, {
          ...talk,
          id,
          server,
          messages: talk.messages.map((message) => ({ ...change(message), id: message.id + shift, at: now + t })),
        }),
      t,
    ),
  )
}

export function ask(server: string, { talk: known, text, about }: { talk: string | null; text: string; about: string }) {
  const id = known ?? `demo-${++made}`
  const shift = talkOf(id)?.messages.at(-1)?.id ?? 0
  const troubled = replyOf<ContentState>(`servers/${server}/content`)?.files.some(({ update }) => update)
  const scene = server === 'survival' && (troubled || topicOf(text) === 'slow') ? recording.talks[topicOf(text)] : recording.talks.other
  replyOf<{ ready: AiReady }>(`servers/${server}/ai`).ready.talk = id
  play(id, server, scene!, shift, (message) =>
    message.from === 'person'
      ? { ...message, parts: [{ kind: 'text', text }, ...(about ? [{ kind: 'quote' as const, text: about }] : [])] }
      : message,
  )
  return { id }
}

export function decide(server: string, id: string, { on }: { on: boolean }) {
  const talk = talkOf(id)!
  const { id: place, parts: before } = talk.messages.findLast(({ parts }) => parts.some(({ kind }) => kind === 'plan'))!
  if (!on)
    return show(id, {
      ...talk,
      messages: talk.messages.map((message) => ({
        ...message,
        parts: message.parts.map((part) => (part.kind === 'plan' ? { ...part, plan: { ...part.plan, state: 'declined' as const } } : part)),
      })),
    })
  play(id, server, recording.talks.accept!, place - FIRST_ANSWER, (message) =>
    message.id === FIRST_ANSWER
      ? {
          ...message,
          parts: before.map((part) => (part.kind === 'plan' ? (message.parts.find(({ kind }) => kind === 'plan') ?? part) : part)),
        }
      : message,
  )
  stop(server)
  setTimeout(() => {
    for (const file of replyOf<ContentState>(`servers/${server}/content`).files)
      if (file.update)
        Object.assign(file, { version: file.update.number, path: file.path.replace(file.version!, file.update.number), update: null })
    changed(`servers/${server}/content`)
    start(server)
  }, RESTART)
}

export function halt(id: string) {
  for (const timer of timers) clearTimeout(timer)
  const talk = talkOf(id)
  if (talk) show(id, { ...talk, busy: false })
}

export function drop(server: string, id: string) {
  halt(id)
  delete recording.firsts[channelOf(id)]
  replyOf<{ ready: AiReady }>(`servers/${server}/ai`).ready.talk = null
}

export function lead(id: string) {
  const settings = replyOf<AiSettings>('settings/ai')
  settings.services.sort((one, other) => Number(other.id === id) - Number(one.id === id))
}
export function forget(id: string) {
  const settings = replyOf<AiSettings>('settings/ai')
  settings.services = settings.services.filter((entry) => entry.id !== id)
}
export const rule = (rules: Pick<AiSettings, 'audience' | 'limit'>) =>
  void Object.assign(replyOf<AiSettings>('settings/ai'), { audience: rules.audience, limit: Number(rules.limit) })
