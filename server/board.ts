import { hash } from 'node:crypto'
import { SOFTWARE_INFO } from '../shared/software.ts'
import { inner, m } from '../shared/speech.ts'
import { SERVER_STATE, type Server } from '../shared/types.ts'
import type { Database } from './db.ts'
import type { Notify, StoredHook } from './notify.ts'
import { inOwn } from './speech.ts'

const EVERY = 30_000
const MOST_FIELDS = 25
const GREEN = 0x12a37f
const GREY = 0x8c8c8c

interface Posted {
  message: string
  look: string
}

function lineOf(server: Server): string {
  const { title } = SERVER_STATE[server.state]
  if (server.state !== 'running') return inOwn(title)
  const count = inOwn(m`${inner(title)}, ${server.online.length} von ${server.slots} online`)
  const names = server.online.slice(0, 20).join(', ')
  return names ? `${count}\n${names.replace(/([*_~`|>\\])/g, '\\$1')}` : count
}

export function createBoard({ db, notify, fleet }: { db: Database; notify: Notify; fleet: () => Promise<Server[]> }) {
  const posted = new Map(Object.entries(db.readSetting<Record<string, Posted>>('boards') ?? {}))
  let busy = false

  const refresh = async (hook: StoredHook, servers: Server[]) => {
    const shown = servers.filter(({ id }) => hook.servers.length === 0 || hook.servers.includes(id)).slice(0, MOST_FIELDS)
    const fields = shown.map((server) => ({
      name: `${server.name} (${inOwn(SOFTWARE_INFO[server.software].title)} ${server.version})`.slice(0, 256),
      value: lineOf(server).slice(0, 1024),
    }))
    const body = {
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: inOwn(m`Unsere Server`),
          color: shown.some(({ state }) => state === 'running') ? GREEN : GREY,
          fields,
        },
      ],
    }
    const look = hash('sha256', JSON.stringify(body), 'hex').slice(0, 16)
    const before = posted.get(hook.id)
    if (before?.look === look) return
    const send = (url: string, method: string, rest: object = {}) =>
      fetch(url, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, ...rest }),
        signal: AbortSignal.timeout(10_000),
      })
    const edited = before && (await send(`${hook.target}/messages/${before.message}`, 'PATCH'))
    if (edited?.ok) return void posted.set(hook.id, { ...before!, look })
    if (edited && edited.status !== 404) return
    const made = await send(`${hook.target}?wait=true`, 'POST', { username: 'Headland' })
    if (made.ok) posted.set(hook.id, { message: ((await made.json()) as { id: string }).id, look })
  }

  const tick = async () => {
    const hooks = notify.all().filter(({ kind, board }) => kind === 'discord' && board)
    if (busy || hooks.length === 0) return
    busy = true
    try {
      const servers = await fleet()
      await Promise.all(hooks.map((hook) => refresh(hook, servers).catch(() => undefined)))
      db.writeSetting('boards', Object.fromEntries([...posted].filter(([id]) => hooks.some((hook) => hook.id === id))))
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void tick(), EVERY)
  timer.unref()

  return { tick, close: () => clearInterval(timer) }
}
