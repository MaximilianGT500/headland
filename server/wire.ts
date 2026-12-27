import { createHash, randomBytes } from 'node:crypto'
import type { ServerOptions } from 'node:https'
import type { ConnectionOptions } from 'node:tls'
import { WHOLE } from '../shared/rights.ts'
import type { Who } from './auth.ts'

const SHAPE = { ciphers: 'ECDHE-PSK-CHACHA20-POLY1305', minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' } as const
const NAME = 'headland'

export const WHO = 'x-headland-who'
export const NOTES = 'x-headland-notes'
export const SYSTEM: Who = { id: 'headland', name: 'Headland', admin: true, rights: [], every: null, owes: false, key: null, given: WHOLE }

const keyFrom = (secret: string) => createHash('sha256').update(secret).digest()

export const newSecret = () => randomBytes(32).toString('base64url')

export function serverWire(secret: string): ServerOptions {
  const psk = keyFrom(secret)
  return { ...SHAPE, pskCallback: (_socket, identity) => (identity === NAME ? psk : null) }
}

export function clientWire(secret: string): ConnectionOptions {
  const psk = keyFrom(secret)
  return { ...SHAPE, pskCallback: () => ({ identity: NAME, psk }), checkServerIdentity: () => undefined }
}

export const wrap = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
export const unwrap = <T>(text: string) => JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as T
