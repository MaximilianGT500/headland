import { type Contest, type Contests, type ContestWish, GAMES, ranked } from '@shared/contests.ts'
import type { PublicView } from '@shared/meeting.ts'
import { m } from '@shared/speech.ts'
import type { PlayersState, Words } from '@shared/types.ts'
import { needRunning, newId, Refused, type Work } from './base.ts'
import { recording, replyOf, serverOf, servers } from './data.ts'
import { changed } from './wire.ts'

const MINUTE = 60_000
const LUCK = 4000

const keyOf = (id: string) => `servers/${id}/contests`
const contestsOf = (id: string) => recording.replies[keyOf(id)] as Contests | undefined

function finish(id: string, counts: boolean) {
  const state = contestsOf(id)
  if (!state?.running) throw new Refused(404, m`${m`Dieser Wettbewerb`} gibt es nicht mehr`)
  const { running, past } = state
  const over: Contest = { ...running, state: 'over', endsAt: Math.min(running.endsAt, Date.now()), ranks: ranked(running.ranks) }
  recording.replies[keyOf(id)] = { running: null, past: counts ? [over, ...past] : past } satisfies Contests
  changed(keyOf(id))
}

function begin(id: string, wish: ContestWish) {
  needRunning(id)
  const state = contestsOf(id)
  if (!state) throw new Refused(409, m`Ein Proxy kann das nicht`)
  if (state.running) throw new Refused(409, m`Gerade läuft schon ein Wettbewerb`)
  const startedAt = Date.now()
  state.running = { ...wish, id: newId(), state: 'running', startedAt, endsAt: startedAt + wish.minutes * MINUTE, ranks: [] }
  return { id: state.running.id }
}

function catchSome(id: string, running: Contest) {
  const { online, state } = serverOf(id)
  if (state !== 'running' || online.length === 0 || Math.random() < 0.3) return
  const name = online[Math.floor(Math.random() * online.length)]!
  const uuid = replyOf<PlayersState>(`servers/${id}/players`).players.find((player) => player.name === name)?.uuid
  if (!uuid) return
  const more = GAMES[running.game.kind].way ? 4 + Math.round(Math.random() * 40) : 1
  const rank = running.ranks.find((entry) => entry.uuid === uuid)
  running.ranks = ranked([...running.ranks.filter((entry) => entry !== rank), { uuid, name, value: (rank?.value ?? 0) + more }])
  changed(keyOf(id))
}

export function watchContests() {
  setInterval(() => {
    for (const { id } of servers()) {
      const running = contestsOf(id)?.running
      if (!running) continue
      if (running.endsAt <= Date.now()) finish(id, true)
      else catchSome(id, running)
    }
  }, LUCK)
}

export function contestFor(id: string, words: Words | null): PublicView['contest'] {
  const running = contestsOf(id)?.running
  if (!running) return null
  const { endsAt, game, ranks, title } = running
  const { needs } = GAMES[game.kind]
  const what = needs ? (words?.[needs][game.what] ?? game.what.replaceAll('_', ' ')) : ''
  return { title, kind: game.kind, what, endsAt, ranks: serverOf(id).listed === 'names' ? ranks.slice(0, 10) : null }
}

export const CONTESTS: Record<string, Work> = {
  'POST servers/*/contests': (wish: ContestWish, id) => begin(id!, wish),
  'POST servers/*/contests/stop': ({ on }: { on: boolean }, id) => finish(id!, on),
  'DELETE servers/*/contests/*': (_: unknown, id, contest) => {
    const state = contestsOf(id!)
    if (state) state.past = state.past.filter((entry) => entry.id !== contest)
  },
}
