import { readFile, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import { getConnInfo } from '@hono/node-server/conninfo'
import type { Context, MiddlewareHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { ZodError } from 'zod'
import { may, type Area, type Right } from '../shared/rights.ts'
import { m, type Phrase, type Text } from '../shared/speech.ts'
import type { ErrorBody, Job, Source } from '../shared/types.ts'
import type { Who } from './auth.ts'
import { DockerError } from './docker.ts'
import { missing, Refusal } from './errors.ts'
import * as input from './input.ts'
import type { Panel } from './panel.ts'
import { inOwn } from './speech.ts'

export interface Note {
  action: Text
  detail: Phrase | ''
  server: string | null
}

export const QUIET = 'x-headland-quiet'
export type Env = { Variables: { who: Who; actor?: Who; secret: string; notes: Note[] } }
export type Ctx = Context<Env>
export type Kit = ReturnType<typeof createKit>

const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png' }

export const failure = (text: Text, fields?: Record<string, Text>): ErrorBody => ({
  error: inOwn(text),
  text,
  ...(fields ? { fields } : {}),
})

export function answerError(error: Error, c: Context) {
  if (error instanceof ZodError) {
    const fields = input.problemsOf(error)
    return c.json(failure(Object.values(fields).at(-1) ?? m`Die Eingabe stimmt nicht`, fields), 400)
  }
  if (error instanceof Refusal) return c.json(failure(error.text, error.fields), error.status)
  if (error instanceof SyntaxError) return c.json(failure(m`Die Anfrage war nicht lesbar`), 400)
  if (error instanceof DockerError) return c.json(failure(error.text), 503)
  if (error instanceof HTTPException)
    return c.json(failure(error.status === 413 ? m`Das ist zu viel auf einmal` : m`Die Anfrage war nicht lesbar`), error.status)
  console.error(error)
  return c.json(failure(m`Auf dem Server ist etwas schiefgegangen`), 500)
}

export function createKit(panel: Panel, write: (c: Ctx, note: Note) => void) {
  const { auth, servers, config, market } = panel
  const ipOf = (c: Context) => {
    const forwarded = config.trustProxy ? c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim() : undefined
    if (forwarded) return forwarded
    try {
      return getConnInfo(c).remote.address?.replace(/^::ffff:/, '') ?? ''
    } catch {
      return ''
    }
  }
  const body = async <T>(c: Context, schema: { parse: (value: unknown) => T }) => schema.parse(await c.req.json())
  const idOf = (c: Context) => c.req.param('id')!
  const note = (c: Ctx, action: Text, detail: Phrase | '' = '', server: string | null = null) => write(c, { action, detail, server })
  const noted = (c: Ctx, action: Text, detail: Phrase | '' = '') => note(c, action, detail, idOf(c))
  const needPerson: MiddlewareHandler<Env> = async (c, next) => {
    if (c.get('who').key) throw new Refusal(403, m`Das geht nicht mit einem API-Schlüssel`)
    await next()
  }
  const needAdmin: MiddlewareHandler<Env> = async (c, next) => {
    const who = c.get('who')
    if (!who.admin || (who.key && (who.key.level !== 'manage' || who.key.server))) throw new Refusal(403, m`Das dürfen nur Administratoren`)
    await next()
  }
  const needRight =
    (right: Right): MiddlewareHandler<Env> =>
    async (c, next) => {
      if (!auth.mayPanel(c.get('who'), right)) throw new Refusal(403, m`Dafür fehlt dir das Recht`)
      await next()
    }
  const need =
    (...areas: Area[]): MiddlewareHandler<Env> =>
    async (c, next) => {
      const own = auth.accessOf(c.get('who'), idOf(c))
      if (!own || !(servers.units.has(idOf(c)) || panel.nodes.has(idOf(c)))) throw missing(m`Den Server`)
      if (!may(own, ...areas)) throw new Refusal(403, m`Dafür fehlt dir das Recht`)
      await next()
    }

  const visible = (who: Who) =>
    [...servers.units.values()].flatMap((unit) => {
      const access = auth.accessOf(who, unit.stored.id)
      return access ? [servers.describe(unit, access)] : []
    })

  const download = (c: Context, name: string, content: Readable, size: number | null = null) => {
    c.header('content-type', 'application/octet-stream')
    c.header(
      'content-disposition',
      `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    )
    if (size !== null) c.header('content-length', String(size))
    c.header('content-encoding', 'identity')
    return c.body(Readable.toWeb(content) as ReadableStream)
  }
  const picture = async (c: Context, file: string | null, seconds: number) => {
    if (!file) return c.body(null, 204, { 'cache-control': 'private, max-age=600' })
    const info = await stat(file)
    const tag = `"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`
    if (c.req.header('if-none-match') === tag) return c.body(null, 304)
    const data = await readFile(file)
    const type =
      IMAGE_TYPES[extname(file)] ??
      (extname(file) === '.schicht' ? 'application/octet-stream' : null) ??
      (data[0] === 0x89 ? 'image/png' : data[0] === 0xff ? 'image/jpeg' : data[0] === 0x47 ? 'image/gif' : 'image/webp')
    return c.body(data as never, 200, { 'content-type': type, 'cache-control': `private, max-age=${seconds}`, etag: tag })
  }
  const drawing = async (c: Context, server: string | null, space: string) => {
    const wish = c.req.query('tint') ?? ''
    const tint = /^[\da-f]{6}$/.test(wish) ? Number.parseInt(wish, 16) : null
    const body = await panel.pictures.draw(server, space, (c.req.param('name') ?? '').replace(/\.png$/, ''), tint)
    if (!body) return c.body(null, 404, { 'cache-control': 'private, max-age=60' })
    const keep = space === 'minecraft' ? 'max-age=31536000, immutable' : 'max-age=86400'
    return c.body(body as never, 200, { 'content-type': 'image/png', 'cache-control': `private, ${keep}` })
  }
  const titleOf = async (source: Source, project: string) =>
    (await market.projects(source, [project]).catch(() => new Map<string, { title: string }>())).get(project)?.title ?? project
  const started = (c: Context, { job }: { job: Job }) => {
    if (c.req.header(QUIET)) job.quiet = true
    return c.json({ job }, 202)
  }

  const beforeOf = (c: Context) => Number(c.req.query('before')) || Number.MAX_SAFE_INTEGER

  return {
    beforeOf,
    body,
    download,
    drawing,
    idOf,
    ipOf,
    need,
    needAdmin,
    needPerson,
    needRight,
    note,
    noted,
    picture,
    started,
    titleOf,
    visible,
  }
}
