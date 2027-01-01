import { createHash, createHmac } from 'node:crypto'
import { m, type Text } from '../shared/speech.ts'
import type { Shelf } from './depot.ts'
import { Refusal } from './errors.ts'

export interface S3Place {
  kind: 's3'
  endpoint: string
  region: string
  bucket: string
  folder: string
  user: string
  secret: string
}

const PATIENCE = 60_000
const MOST = 512 * 1024 * 1024
const MOST_PAGE = 32 * 1024 * 1024
const MOST_PAGES = 20_000
const REASONS: Record<string, Text> = {
  NoSuchBucket: m`Diesen Bucket gibt es dort nicht`,
  InvalidAccessKeyId: m`Der Speicher kennt diesen Zugangsschlüssel nicht`,
  SignatureDoesNotMatch: m`Der geheime Schlüssel stimmt nicht`,
  AccessDenied: m`Der Zugangsschlüssel darf in diesem Bucket nicht schreiben, lesen und löschen`,
  AuthorizationHeaderMalformed: m`Die Region stimmt nicht`,
  PermanentRedirect: m`Der Bucket liegt in einer anderen Region`,
  RequestTimeTooSkewed: m`Die Uhr dieses Rechners geht falsch`,
}

const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const mac = (key: string | Buffer, text: string) => createHmac('sha256', key).update(text).digest()
const encode = (text: string) =>
  encodeURIComponent(text).replace(/[!'()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`)
const unescape = (text: string) =>
  text.replace(/&(?:amp|lt|gt|quot|apos|#(\d+));/g, (all, code: string | undefined) =>
    code ? String.fromCodePoint(Number(code)) : ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' }[all] ?? "'"),
  )

async function bodyOf(answer: Response, most: number, host: string): Promise<Buffer> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of answer.body ?? []) {
    size += part.length
    if (size > most) throw new Refusal(409, m`${host} hat etwas Unlesbares geschickt`)
    parts.push(part)
  }
  return Buffer.concat(parts)
}

export function signed(input: {
  method: string
  host: string
  path: string
  query: [string, string][]
  payload: string
  region: string
  user: string
  secret: string
  at: Date
}) {
  const { method, host, path, query, payload, region, user, secret, at } = input
  const stamp = at.toISOString().replace(/[-:]|\.\d{3}/g, '')
  const day = stamp.slice(0, 8)
  const uri = path.split('/').map(encode).join('/')
  const search = query
    .map(([key, value]) => `${encode(key)}=${encode(value)}`)
    .sort()
    .join('&')
  const headers = { host, 'x-amz-content-sha256': payload, 'x-amz-date': stamp }
  const names = Object.keys(headers).join(';')
  const request = [method, uri, search, ...Object.entries(headers).map(([key, value]) => `${key}:${value}`), '', names, payload].join('\n')
  const scope = `${day}/${region}/s3/aws4_request`
  const key = mac(mac(mac(mac(`AWS4${secret}`, day), region), 's3'), 'aws4_request')
  const signature = mac(key, ['AWS4-HMAC-SHA256', stamp, scope, sha(request)].join('\n')).toString('hex')
  return {
    address: `${uri}${search ? `?${search}` : ''}`,
    headers: {
      'x-amz-content-sha256': payload,
      'x-amz-date': stamp,
      authorization: `AWS4-HMAC-SHA256 Credential=${user}/${scope}, SignedHeaders=${names}, Signature=${signature}`,
    },
  }
}

export function openS3({ endpoint, region, bucket, folder, user, secret }: S3Place): Shelf {
  const base = new URL(endpoint)
  const root = `${base.pathname.replace(/\/$/, '')}/${bucket}`
  const place = folder ? `${folder}/` : ''

  const once = async (method: string, key: string, query: [string, string][], data?: Buffer) => {
    const { address, headers } = signed({
      method,
      host: base.host,
      path: key ? `${root}/${key}` : root,
      query,
      payload: sha(data ?? ''),
      region: region || 'us-east-1',
      user,
      secret,
      at: new Date(),
    })
    return fetch(`${base.origin}${address}`, {
      method,
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(PATIENCE),
      ...(data ? { body: data as never } : {}),
    }).catch(() => {
      throw new Refusal(502, m`${base.host} ist gerade nicht erreichbar`)
    })
  }

  const ask = async (method: string, key: string, query: [string, string][] = [], data?: Buffer): Promise<Response | null> => {
    const response = await once(method, key, query, data)
    if (response.ok) return response
    const text = await response.text().catch(() => '')
    const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? ''
    if (response.status === 404 && code !== 'NoSuchBucket') return null
    if (REASONS[code]) throw new Refusal(400, REASONS[code])
    if (response.status === 403) throw new Refusal(400, REASONS.AccessDenied!)
    if (response.status >= 300 && response.status < 400) throw new Refusal(400, REASONS.PermanentRedirect!)
    throw new Refusal(502, m`${base.host} antwortet mit ${response.status}`)
  }

  const page = async function* (query: [string, string][]) {
    let token = ''
    for (let count = 0; count < MOST_PAGES; count++) {
      const answer = await ask('GET', '', [
        ['list-type', '2'],
        ...query,
        ...(token ? [['continuation-token', token] as [string, string]] : []),
      ])
      if (!answer) throw new Refusal(502, m`${base.host} antwortet mit ${404}`)
      const text = (await bodyOf(answer, MOST_PAGE, base.host)).toString('utf8')
      yield text
      token = /<NextContinuationToken>([^<]+)</.exec(text)?.[1] ?? ''
      if (!/<IsTruncated>true</.test(text) || !token) return
      token = unescape(token)
    }
  }

  return {
    async list(path) {
      const found = new Map<string, number>()
      const start = `${place}${path}/`
      for await (const text of page([['prefix', start]]))
        for (const entry of text.split('<Contents>').slice(1)) {
          const key = unescape(/<Key>([^<]+)</.exec(entry)?.[1] ?? '')
          if (key.startsWith(start)) found.set(key.slice(start.length), Number(/<Size>(\d+)</.exec(entry)?.[1] ?? 0))
        }
      return found
    },
    async folders() {
      const found: string[] = []
      for await (const text of page([
        ['delimiter', '/'],
        ['prefix', place],
      ]))
        for (const [, key] of text.matchAll(/<CommonPrefixes>\s*<Prefix>([^<]+)</g))
          found.push(unescape(key!).slice(place.length).replace(/\/$/, ''))
      return found
    },
    put: async (path, data) => void (await ask('PUT', place + path, [], data)),
    async get(path) {
      const answer = await ask('GET', place + path)
      return answer && bodyOf(answer, MOST, base.host)
    },
    remove: async (path) => void (await ask('DELETE', place + path)),
    print: () => null,
    close: () => undefined,
  }
}
