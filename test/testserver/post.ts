import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto'

const RECORD = 4096
const DAY = 24 * 3600

export interface Phone {
  endpoint: string
  keys: { p256dh: string; auth: string }
  open: (body: Buffer) => string
}

export function newPhone(endpoint: string, own?: { private: string; auth: string }): Phone {
  const pair = createECDH('prime256v1')
  if (own) pair.setPrivateKey(Buffer.from(own.private, 'base64url'))
  else pair.generateKeys()
  const auth = own ? Buffer.from(own.auth, 'base64url') : randomBytes(16)
  const ours = pair.getPublicKey()
  return {
    endpoint,
    keys: { p256dh: ours.toString('base64url'), auth: auth.toString('base64url') },
    open(body) {
      const [salt, size, length] = [body.subarray(0, 16), body.readUInt32BE(16), body[20]!]
      if (size !== RECORD || length !== 65) throw new Error('Kopf')
      const theirs = body.subarray(21, 21 + length)
      const derive = (from: Buffer, secret: Buffer, info: Buffer, bytes: number) =>
        Buffer.from(hkdfSync('sha256', secret, from, info, bytes))
      const secret = derive(auth, pair.computeSecret(theirs), Buffer.concat([Buffer.from('WebPush: info\0'), ours, theirs]), 32)
      const cipher = createDecipheriv(
        'aes-128-gcm',
        derive(salt, secret, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
        derive(salt, secret, Buffer.from('Content-Encoding: nonce\0'), 12),
      )
      const sealed = body.subarray(21 + length)
      cipher.setAuthTag(sealed.subarray(-16))
      const plain = Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()])
      const end = plain.lastIndexOf(2)
      if (end < 0 || plain.subarray(end + 1).some((byte) => byte !== 0)) throw new Error('Rand')
      return plain.subarray(0, end).toString('utf8')
    },
  }
}

export function refusalOf(url: URL, headers: Headers, key: string, now = Date.now()): number | null {
  const [, token = '', given = ''] = /^vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)$/.exec(headers.get('authorization') ?? '') ?? []
  const [head = '', claims = '', signature = ''] = token.split('.')
  if (given !== key) return 403
  const read = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>
  const { aud, exp, sub } = read(claims)
  const point = Buffer.from(given, 'base64url')
  const publicKey = createPublicKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') },
  })
  const right = verify(
    'sha256',
    Buffer.from(`${head}.${claims}`),
    { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(signature, 'base64url'),
  )
  if (!right || read(head).alg !== 'ES256' || aud !== url.origin) return 403
  if (typeof exp !== 'number' || exp * 1000 < now || exp * 1000 > now + DAY * 1000) return 403
  if (typeof sub !== 'string' || !/^(?:mailto:|https:\/\/)/.test(sub)) return 403
  if (headers.get('content-encoding') !== 'aes128gcm' || !/^\d+$/.test(headers.get('ttl') ?? '')) return 400
  return null
}
