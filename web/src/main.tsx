import type { Session } from '@shared/types.ts'
import './app.css'
import { get, queries } from './lib/api.ts'
import { preferred, speak, speech } from './lib/i18n.ts'

const RELOADED = 'neu-geladen'

window.addEventListener('vite:preloadError', (event) => {
  if (Date.now() - Number(sessionStorage.getItem(RELOADED)) < 10_000) return
  sessionStorage.setItem(RELOADED, String(Date.now()))
  event.preventDefault()
  location.reload()
})

const given = document.getElementById('anfang')
const known = given ? (JSON.parse(given.textContent) as Record<string, unknown>) : {}
given?.remove()
for (const [path, data] of Object.entries(known)) queries.setQueryData([path, {}], data)

const session = (known.session as Session | undefined) ?? (await get<Session>('session').catch(() => null))
if (session) queries.setQueryData(['session', {}], session)
const [{ start }] = await Promise.all([
  import('./start.tsx'),
  speak(preferred(session?.me?.language, session?.language ?? 'de')).then(() => (document.documentElement.lang = speech.language)),
])
start()
