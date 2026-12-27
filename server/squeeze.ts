import { brotliCompressSync, constants, gzipSync, zstdCompressSync } from 'node:zlib'
import type { MiddlewareHandler } from 'hono'
import { compress } from 'hono/compress'

const LEAST = 860
const MOST = 8 * 1024 * 1024
const WAYS = [
  ['zstd', (data: Uint8Array) => zstdCompressSync(data)],
  [
    'br',
    (data: Uint8Array) =>
      brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }),
  ],
  ['gzip', (data: Uint8Array) => gzipSync(data)],
] as const

const wayFor = (accepted: string) => {
  const names = new Set(
    accepted
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => !/;\s*q=0(?:\.0*)?$/.test(entry))
      .map((entry) => entry.split(';')[0]!),
  )
  return WAYS.find(([name]) => names.has(name))
}

export function squeeze(): MiddlewareHandler {
  const flowing = compress()
  return async (c, next) => {
    await next()
    const { headers, status } = c.res
    const type = headers.get('content-type') ?? ''
    if (
      !/^(?:application\/json|text\/html)\b/.test(type) ||
      headers.has('content-disposition') ||
      Number(headers.get('content-length')) > MOST
    )
      return void (await flowing(c, () => Promise.resolve()))
    if (status === 304 || headers.has('content-encoding') || !c.res.body) return
    c.header('vary', 'Accept-Encoding')
    const way = wayFor(c.req.header('accept-encoding') ?? '')
    if (!way) return
    const data = new Uint8Array(await c.res.arrayBuffer())
    const small = data.length < LEAST ? null : way[1](data)
    const answer = new Response(small ?? data, { status, headers: c.res.headers })
    answer.headers.delete('content-length')
    if (small) answer.headers.set('content-encoding', way[0])
    c.res = undefined
    c.res = answer
  }
}
