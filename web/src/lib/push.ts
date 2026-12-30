import type { PushDevice } from '@shared/types.ts'
import { send } from './api.ts'
import { t } from './i18n.ts'

export type PushWish = Pick<PushDevice, 'events' | 'servers' | 'quiet'>
export type Reach = 'ready' | 'insecure' | 'phone' | 'missing'

const APPLE = /iPhone|iPad/

export function reachOf(): Reach {
  if (!isSecureContext) return 'insecure'
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ready'
  return APPLE.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'phone' : 'missing'
}

export const idOf = (endpoint: string) => endpoint.slice(-24)

const subscription = async () => (await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription()) ?? null

export async function ownDevice(): Promise<string | null> {
  if (reachOf() !== 'ready') return null
  const known = await subscription()
  return known && idOf(known.endpoint)
}

const placed = (wish: PushWish) => ({ ...wish, zone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? '' })
export const changeDevice = (id: string, wish: PushWish) => send('PUT', `account/push/${encodeURIComponent(id)}`, placed(wish))

export async function turnOn(key: string, wish: PushWish) {
  const answer = await Notification.requestPermission()
  if (answer !== 'granted')
    throw new Error(t`Dein Browser erlaubt hier keine Benachrichtigungen. Das änderst du in den Einstellungen der Seite.`)
  await navigator.serviceWorker.register('/sw.js')
  const { pushManager } = await navigator.serviceWorker.ready
  await (await pushManager.getSubscription())?.unsubscribe()
  const made = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).catch(() => {
    throw new Error(t`Der Dienst deines Browsers für Benachrichtigungen ist nicht erreichbar`)
  })
  const { endpoint, keys } = made.toJSON()
  return send<{ id: string }>('POST', 'account/push', { endpoint, keys, agent: navigator.userAgent.slice(0, 200), ...placed(wish) })
}

export async function turnOff(id: string) {
  const known = await subscription().catch(() => null)
  if (known && idOf(known.endpoint) === id) await known.unsubscribe()
  return send('DELETE', `account/push/${encodeURIComponent(id)}`)
}
