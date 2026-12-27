import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { signed } from '../server/s3.ts'

const PAGE = 7
const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')

export type Storage = Awaited<ReturnType<typeof startStorage>>

export async function startStorage({ bucket = 'eimer', user = 'AKIDEXAMPLE', secret = 'geheim/+==', region = 'eu-central-1' } = {}) {
  const objects = new Map<string, Buffer>()
  const calls: string[] = []
  const state = { down: false }

  const server = createServer((request, response) => {
    const parts: Buffer[] = []
    request.on('data', (part: Buffer) => parts.push(part))
    request.on('end', () => {
      const body = Buffer.concat(parts)
      const url = new URL(request.url!, `http://${request.headers.host}`)
      const [, first = '', ...rest] = decodeURIComponent(url.pathname).split('/')
      const key = rest.join('/')
      const answer = (status: number, text: string | Buffer = '') => {
        response.writeHead(status)
        response.end(text)
      }
      const refuse = (status: number, code: string) => answer(status, `<?xml version="1.0"?><Error><Code>${code}</Code></Error>`)
      calls.push(`${request.method} ${key || '?'}`)
      if (state.down) return refuse(503, 'SlowDown')
      const stamp = String(request.headers['x-amz-date'])
      const at = new Date(stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'))
      if (!(Math.abs(at.getTime() - Date.now()) < 15 * 60 * 1000)) return refuse(403, 'RequestTimeTooSkewed')
      const [, id, scope] = /Credential=([^/]+)\/([^,]+),/.exec(request.headers.authorization ?? '') ?? []
      if (id !== user) return refuse(403, 'InvalidAccessKeyId')
      if (scope !== `${stamp.slice(0, 8)}/${region}/s3/aws4_request`) return refuse(400, 'AuthorizationHeaderMalformed')
      const payload = createHash('sha256').update(body).digest('hex')
      const right = signed({
        method: request.method!,
        host: request.headers.host!,
        path: decodeURIComponent(url.pathname),
        query: [...url.searchParams],
        payload,
        region,
        user,
        secret,
        at,
      })
      if (request.headers['x-amz-content-sha256'] !== payload || request.headers.authorization !== right.headers.authorization)
        return refuse(403, 'SignatureDoesNotMatch')
      if (first !== bucket) return refuse(404, 'NoSuchBucket')
      if (request.method === 'PUT') {
        objects.set(key, body)
        return answer(200)
      }
      if (request.method === 'DELETE') {
        objects.delete(key)
        return answer(204)
      }
      if (key) return objects.has(key) ? answer(200, objects.get(key)) : refuse(404, 'NoSuchKey')
      if (url.searchParams.get('list-type') !== '2') return refuse(400, 'InvalidArgument')
      const prefix = url.searchParams.get('prefix') ?? ''
      const delimiter = url.searchParams.get('delimiter')
      const names = [...objects.keys()].filter((name) => name.startsWith(prefix)).sort()
      const groups = new Set<string>()
      const plain = names.filter((name) => {
        const cut = delimiter ? name.indexOf(delimiter, prefix.length) : -1
        if (cut >= 0) groups.add(name.slice(0, cut + 1))
        return cut < 0
      })
      const from = Number(Buffer.from(url.searchParams.get('continuation-token') ?? '', 'base64').toString() || 0)
      const more = from + PAGE < plain.length
      return answer(
        200,
        `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${bucket}</Name>${
          more ? `<NextContinuationToken>${Buffer.from(String(from + PAGE)).toString('base64')}</NextContinuationToken>` : ''
        }<IsTruncated>${more}</IsTruncated>${plain
          .slice(from, from + PAGE)
          .map((name) => `<Contents><Key>${escape(name)}</Key><Size>${objects.get(name)!.length}</Size></Contents>`)
          .join(
            '',
          )}${[...groups].map((name) => `<CommonPrefixes><Prefix>${escape(name)}</Prefix></CommonPrefixes>`).join('')}</ListBucketResult>`,
      )
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    objects,
    calls,
    state,
    wish: { kind: 's3', endpoint: `http://127.0.0.1:${port}`, region, bucket, folder: 'werk/bank', user, secret, phrase: '' },
    names: (server: string) => [...objects.keys()].filter((name) => name.startsWith(`werk/bank/${server}/`)),
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done())
        server.closeAllConnections()
      }),
  }
}
