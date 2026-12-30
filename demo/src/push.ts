import { say } from '../../web/src/lib/i18n.ts'
import { send } from '../../web/src/lib/api.ts'
import { NOTE } from './base.ts'

import type { PushWish } from '../../web/src/lib/push.ts'

export type { PushWish }
export type Reach = 'ready' | 'insecure' | 'phone' | 'missing'
export const reachOf = (): Reach => 'ready'
export const ownDevice = () => Promise.resolve(null)
export const turnOn = (): Promise<{ id: string }> => Promise.reject(new Error(say(NOTE)))
export const changeDevice = (id: string, wish: PushWish) => send('PUT', `account/push/${encodeURIComponent(id)}`, wish)
export const turnOff = (id: string) => send('DELETE', `account/push/${encodeURIComponent(id)}`)
