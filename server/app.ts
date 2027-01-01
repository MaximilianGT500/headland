import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import type { ReadableStream as NodeReadable } from 'node:stream/web'
import { upgradeWebSocket } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { secureHeaders } from 'hono/secure-headers'
import type { z } from 'zod'
import { BRAND_FILES, type Brand } from '../shared/look.ts'
import type { DiscordWish } from '../shared/discord.ts'
import type { KeyView } from '../shared/gate.ts'
import type { PublicPage, PublicView } from '../shared/meeting.ts'
import { may, WHOLE, type Access, type Area, type Quota } from '../shared/rights.ts'
import { SOFTWARE, SOFTWARE_INFO, type Software } from '../shared/software.ts'
import { inner, m, packText, unpackText } from '../shared/speech.ts'
import {
  type AdminOverview,
  doorOf,
  type ErrorBody,
  type FarMember,
  type GameEvent,
  type Job,
  type HostPast,
  LEVEL_ORDER,
  type MainState,
  type Network,
  type Overview,
  type PanelSettings,
  type PublicServer,
  type SecondRule,
  type Server,
  type ServerDetail,
  type Session,
  type TemplateSource,
} from '../shared/types.ts'
import { createTalks } from './ai/talks.ts'
import { SCRIPTS } from './parcel.ts'
import { createLines, isStaff, netOf, type Who } from './auth.ts'
import { readUpTo, type Sign } from './brand.ts'
import { findChecks } from './checks.ts'
import { missing, Refusal } from './errors.ts'
import { streamIn } from './fence.ts'
import { badge, metrics } from './figures.ts'
import * as input from './input.ts'
import { answerError, createKit, type Ctx, type Env, failure, type Note, QUIET } from './kit.ts'
import type { Fresh } from './news.ts'
import type { Panel } from './panel.ts'
import { ACTS, serverRoutes } from './serverapi.ts'
import { createShell, spokenIn } from './shell.ts'
import { inOwn, ownLanguage } from './speech.ts'
import { squeeze } from './squeeze.ts'
import { NOTES, unwrap } from './wire.ts'

const COOKIE = 'headland'
const TRIP = 'headland-weg'
const SAID = 'headland-hinweis'
const SENT = ['content-type', 'content-length', 'if-none-match', QUIET]
const BACK = ['content-type', 'content-length', 'content-disposition', 'content-encoding', 'cache-control', 'etag']
const MONTH = 30 * 24 * 60 * 60
const SAFE = {
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'x-content-type-options': 'nosniff',
}
const AUTO = 'auto'
const HOUR = 3_600_000
const MOST_WISHES = 5
const MOST_MISSES = 10
const MOST_ENTRIES = 30
const MOST_KNOWN = 5000
const EVERYONE = '*'
const WATCH = 30_000
const FREIGHT = /^\/api\/(?:uploads|brand\/[^/]+\/upload|servers\/[^/]+\/(?:uploads|(?:files|resourcepack|databases\/[^/]+)\/upload))$/
const CHANNEL = /^(ai|console|events|server|stats):([\w-]{1,40})$/
const LOOKERS = /bot|whatsapp|facebookexternalhit|telegram|slack|signal|preview|embed/i
const GUEST: Who = {
  id: 'gast',
  name: 'Gast',
  admin: false,
  rights: [],
  every: null,
  owes: false,
  key: null,
  given: { level: 'view', areas: [], owner: false },
}

type Link = NonNullable<ReturnType<Panel['nodes']['holder']>>
type Part = { events: (GameEvent & { server: string })[]; visitors: { day: string; players: string[] }[] }

function keepRecent(known: Map<string, number[]>, key: string, times: number[]) {
  known.delete(key)
  known.set(key, times)
  if (known.size <= MOST_KNOWN) return
  const since = Date.now() - HOUR
  for (const [old, at] of known) if ((at.at(-1) ?? 0) < since) known.delete(old)
  for (const old of known.keys()) {
    if (known.size <= MOST_KNOWN) break
    known.delete(old)
  }
}

function readCall(text: string): { sub?: string; unsub?: string } | null {
  try {
    const call = JSON.parse(text) as { sub?: unknown; unsub?: unknown }
    return typeof (call.sub ?? call.unsub) === 'string' ? (call as { sub?: string; unsub?: string }) : null
  } catch {
    return null
  }
}

export function createApp(panel: Panel, webRoot: string) {
  const { auth, servers, jobs, live, config, db, market, nodes } = panel
  const app = new Hono<Env>()
  const api = new Hono<Env>()
  const audit = (c: Ctx, note: Note) => {
    const { name, key } = c.get('who')
    panel.audit.write({ ...note, user: key ? `${name} (API)` : name, ip: kit.ipOf(c) })
  }
  const nameOf = (server: string) => servers.units.get(server)?.stored.name ?? nodes.nameOf(server)
  const kit = createKit(panel, audit)
  const { beforeOf, body, drawing, idOf, ipOf, need, needAdmin, needPerson, needRight, note, picture, started } = kit

  const signedIn = (c: Context, secret: string) =>
    setCookie(c, COOKIE, secret, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: MONTH,
      secure: c.req.header('x-forwarded-proto') === 'https' || new URL(c.req.url).protocol === 'https:',
    })

  const isSecure = (c: Context) => {
    const { protocol, hostname } = new URL(c.req.url)
    return (
      protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https' || /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(hostname)
    )
  }
  const acting = new WeakMap<Request, Who>()
  const bearerOf = (c: Context) => /^Bearer ([a-z]{2}_[\w-]+)$/.exec(c.req.header('authorization') ?? '')?.[1]
  const whoIs = (c: Context): Who | null => {
    if (config.demo) return auth.first()
    const bearer = bearerOf(c)
    if (bearer) return auth.byKey(bearer)
    const secret = getCookie(c, COOKIE)
    return secret ? auth.bySession(secret) : null
  }

  const sameSite: MiddlewareHandler = async (c, next) => {
    if (!/^(?:GET|HEAD|OPTIONS)$/.test(c.req.method) || c.req.header('upgrade')) {
      const origin = c.req.header('origin')
      const site = c.req.header('sec-fetch-site')
      const from = origin && URL.canParse(origin) ? new URL(origin).host : null
      const foreign = Boolean(origin) && (!from || (from !== c.req.header('host') && from !== c.req.header('x-forwarded-host')))
      if (!bearerOf(c) && ((site && site !== 'same-origin' && site !== 'none') || (foreign && site !== 'same-origin')))
        throw new Refusal(403, m`Diese Anfrage kam von einer fremden Seite`)
    }
    await next()
  }

  const needUser: MiddlewareHandler<Env> = async (c, next) => {
    const who = c.get('actor') ?? whoIs(c)
    if (!who) throw new Refusal(401, m`Melde dich an`)
    if (who.owes && c.req.path !== '/api/account/second') throw new Refusal(403, m`Richte zuerst den zweiten Faktor ein`)
    c.set('who', who)
    await next()
  }
  app.onError(answerError)

  app.get('/brand/style.css', (c) =>
    c.body(panel.brand.css(), 200, { ...SAFE, 'content-type': 'text/css; charset=utf-8', 'cache-control': 'public, max-age=31536000' }),
  )
  app.get('/brand/:file', async (c) => {
    const file = await panel.brand.file(c.req.param('file'))
    if (!file) return c.text(inOwn(m`Nicht gefunden`), 404)
    return c.body(file.data as never, 200, {
      ...SAFE,
      'content-type': file.type,
      'cache-control': c.req.query('v') ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
  })

  app.use('/api/*', async (c, next) => {
    await next()
    c.res.headers.set('content-security-policy', SAFE['content-security-policy'])
    if (/^\/api\/status\/[^/]+\.svg$/.test(c.req.path)) c.res.headers.set('cross-origin-resource-policy', 'cross-origin')
  })
  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    }),
  )
  app.get('/manifest.webmanifest', (c) =>
    c.body(JSON.stringify(panel.brand.manifest()), 200, {
      'content-type': 'application/manifest+json; charset=utf-8',
      'cache-control': 'no-cache',
    }),
  )
  app.get('/healthz', (c) => c.json({ ok: true }))
  for (const name of SCRIPTS)
    app.get(`/${name}`, async (c) => c.text(await panel.parcel.script(name), 200, { 'cache-control': 'no-cache' }))
  const needNode: MiddlewareHandler<Env> = async (c, next) => {
    if (!nodes.knows(c.req.header('x-headland-node') ?? '')) throw new Refusal(403, m`Dieser Schlüssel gehört zu keinem Node`)
    await next()
  }
  app.get('/paket.txt', needNode, (c) => c.text(config.version))
  app.get('/paket.tar.gz', needNode, async (c) => {
    const { size, stream } = await panel.parcel.open()
    return c.body(Readable.toWeb(stream) as ReadableStream, 200, {
      'content-type': 'application/gzip',
      'content-length': String(size),
      'content-encoding': 'identity',
      'x-headland-version': config.version,
    })
  })

  api.use(async (c, next) => {
    c.set('actor', acting.get(c.req.raw))
    await next()
  })
  api.use(sameSite)
  const small = bodyLimit({ maxSize: 5 * 1024 * 1024 })
  api.use(async (c, next) => (FREIGHT.test(c.req.path) ? next() : small(c, next)))
  api.use(async (c, next) => {
    await next()
    if (!c.res.headers.has('cache-control')) c.header('cache-control', 'no-store')
  })

  const sessionOf = (c: Context): Session => {
    const who = whoIs(c)
    const me = who && !who.key ? auth.me(who.id) : null
    return {
      setUp: auth.setupCode() === null,
      me: me && { ...me, owes: who!.owes },
      entries: panel.providers.open(),
      said: unpackText(getCookie(c, SAID) ?? null),
      language: ownLanguage(),
      brand: panel.brand.read(),
      notices: panel.notices.shown(who ? 'panel' : 'door'),
    }
  }
  api.get('/session', (c) => c.json(sessionOf(c)))
  api.post('/setup', async (c) => {
    const { code, name, password, language } = await body(c, input.setUpInput)
    signedIn(c, await auth.setUp(code, name, password, ipOf(c), c.req.header('user-agent') ?? ''))
    if (language) panel.speak(language)
    return c.json({ ok: true }, 201)
  })
  api.post('/session', async (c) => {
    const { name, password, code } = await body(c, input.signInInput)
    signedIn(c, await auth.signIn(name, password, code, ipOf(c), c.req.header('user-agent') ?? ''))
    return c.json({ ok: true })
  })
  api.delete('/session', (c) => {
    const secret = getCookie(c, COOKIE)
    const who = secret ? auth.bySession(secret) : null
    if (secret) auth.signOut(secret)
    if (who) live.drop(who.id)
    deleteCookie(c, COOKIE, { path: '/' })
    return c.json({ ok: true })
  })

  const hostsOf = (c: Context) => [c.req.header('host'), c.req.header('x-forwarded-host')].flatMap((host) => host ?? [])
  const originOf = (c: Context) => {
    const { protocol, host } = new URL(c.req.url)
    const secure = protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https'
    return `${secure ? 'https' : 'http'}://${c.req.header('x-forwarded-host') ?? c.req.header('host') ?? host}`
  }
  const agentOf = (c: Context) => c.req.header('user-agent') ?? ''
  const setOff = async (c: Context, kind: string, user: string | null) => {
    const { id, to } = await panel.providers.leave(kind, `${originOf(c)}/api/session/back/${kind}`, user)
    setCookie(c, TRIP, id, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/api/session/back',
      maxAge: 600,
      secure: isSecure(c) && originOf(c).startsWith('https'),
    })
    return c.json({ to })
  }
  api.post('/session/passkey/ask', (c) => c.json(panel.passkeys.challenge()))
  api.post('/session/passkey', async (c) => {
    signedIn(c, panel.passkeys.enter(await body(c, input.passkeyAnswer), hostsOf(c), ipOf(c), agentOf(c)))
    return c.json({ ok: true })
  })
  api.post('/session/with/:entry', (c) => setOff(c, c.req.param('entry'), null))
  api.post('/session/ticket', async (c) => {
    const { ticket, code } = await body(c, input.ticketInput)
    signedIn(c, panel.providers.finish(ticket, code, ipOf(c), agentOf(c)))
    return c.json({ ok: true })
  })
  api.get('/session/back/:entry', async (c) => {
    const id = getCookie(c, TRIP) ?? ''
    deleteCookie(c, TRIP, { path: '/api/session/back' })
    const known = whoIs(c)
    try {
      const { state = '', code = '' } = c.req.query()
      const found = await panel.providers.arrive(c.req.param('entry'), id, state, code, ipOf(c), agentOf(c))
      if (found.kind === 'bound') return c.redirect('/konto')
      if (found.kind === 'code') return c.redirect(`/?ticket=${found.ticket}`)
      signedIn(c, found.secret)
      return c.redirect('/')
    } catch (error) {
      if (!(error instanceof Refusal)) console.error(error)
      const text = error instanceof Refusal ? error.text : m`Die Anmeldung hat nicht geklappt`
      setCookie(c, SAID, packText(text), { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 60 })
      return c.redirect(known ? '/konto' : '/')
    }
  })

  api.get('/invites/:code', (c) => c.json({ valid: auth.isInvited(c.req.param('code'), ipOf(c)) }))
  api.post('/invites/accept', async (c) => {
    const { code, name, password } = await body(c, input.acceptInput)
    signedIn(c, await auth.accept(code, name, password, ipOf(c), c.req.header('user-agent') ?? ''))
    return c.json({ ok: true }, 201)
  })
  api.get('/resets/:code', (c) => c.json({ name: auth.isReset(c.req.param('code'), ipOf(c)) }))
  api.post('/resets', async (c) => {
    const { code, password } = await body(c, input.resetInput)
    panel.dismiss(await auth.reset(code, password, ipOf(c)))
    return c.json({ ok: true })
  })
  api.get('/notices', (c) => c.json(panel.notices.shown('status')))
  api.get('/status', async (c) => {
    const shown = (await panel.fleet()).filter(({ listed }) => listed !== 'no')
    return c.json(
      shown.map(({ id, name, software, version, state, online, slots, address, port, proxy, listed, page }): PublicServer => ({
        id,
        name,
        software: `${inOwn(SOFTWARE_INFO[software].title)} ${version}`,
        state,
        online: online.length,
        slots,
        players: listed === 'names' ? online : null,
        address: doorOf({ address, port, proxy }),
        page,
      })),
      200,
      { 'cache-control': 'public, max-age=10' },
    )
  })
  api.get('/status/:file', async (c) => {
    const id = /^([a-z0-9]{8})\.svg$/.exec(c.req.param('file'))?.[1]
    const server = (await panel.fleet()).find((entry) => entry.id === id && entry.listed !== 'no')
    if (!server) throw missing(m`Den Server`)
    return c.body(badge(server), 200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=30' })
  })

  const openServer = async (slug: string) => {
    const server = (await panel.fleet()).find((entry) => entry.page !== null && entry.page === slug)
    if (!server) throw missing(m`Diese Seite`)
    return server
  }
  const asGuest = async (method: string, path: string, sent?: unknown): Promise<Response> => {
    const request = new Request(`http://headland/api/${path}`, {
      method,
      ...(sent === undefined ? {} : { body: JSON.stringify(sent), headers: { 'content-type': 'application/json' } }),
    })
    acting.set(request, GUEST)
    return app.request(request)
  }
  const passOn = async (answer: Response, seconds: number) => {
    if (!answer.ok && answer.status !== 304) {
      const given = (await answer.json().catch(() => null)) as Partial<ErrorBody> | null
      throw new Refusal(answer.status as Refusal['status'], given?.text ?? m`Das hat nicht geklappt`, given?.fields)
    }
    answer.headers.set('cache-control', `public, max-age=${seconds}`)
    return answer
  }
  const hourly = (most: number) => {
    const known = new Map<string, number[]>()
    return (ip: string) => {
      const now = Date.now()
      const net = netOf(ip)
      const recent = (known.get(net) ?? []).filter((at) => at > now - HOUR)
      if (recent.length >= most) throw new Refusal(429, m`Das waren viele Anfragen. Versuch es in einer Stunde noch einmal.`)
      keepRecent(known, net, [...recent, now])
    }
  }
  const slowDown = hourly(MOST_WISHES)
  const inTurn = hourly(MOST_ENTRIES)
  api.get('/public/:slug', async (c) => {
    const server = await openServer(c.req.param('slug'))
    const answer = await passOn(await asGuest('GET', `servers/${server.id}/public`), 10)
    return c.json({ ...((await answer.json()) as PublicView), address: doorOf(server) }, 200, { 'cache-control': 'public, max-age=10' })
  })
  api.get('/public/:slug/dates.ics', async (c) => {
    const server = await openServer(c.req.param('slug'))
    return passOn(await asGuest('GET', `servers/${server.id}/public/dates?address=${encodeURIComponent(doorOf(server))}`), 300)
  })
  api.get('/public/:slug/icon', async (c) =>
    passOn(await asGuest('GET', `servers/${(await openServer(c.req.param('slug'))).id}/icon`), 300),
  )
  api.get('/public/:slug/modpack.mrpack', async (c) =>
    passOn(await asGuest('GET', `servers/${(await openServer(c.req.param('slug'))).id}/public/pack`), 60),
  )
  api.get('/public/:slug/map', async (c) =>
    passOn(await asGuest('GET', `servers/${(await openServer(c.req.param('slug'))).id}/public/map`), 30),
  )
  api.get('/public/:slug/map/:world/:dimension/:place', async (c) => {
    const { slug, world, dimension, place } = c.req.param()
    const { id } = await openServer(slug)
    const path = [world, dimension, place].map(encodeURIComponent).join('/')
    return passOn(await asGuest('GET', `servers/${id}/public/map/${path}${new URL(c.req.url).search}`), 31536000)
  })
  api.post('/public/:slug/requests', async (c) => {
    const wish = await body(c, input.requestInput)
    const server = await openServer(c.req.param('slug'))
    slowDown(ipOf(c))
    return passOn(await asGuest('POST', `servers/${server.id}/public/requests`, wish), 0)
  })

  const misses = new Map<string, number[]>()
  const missesOf = (net: string) => (misses.get(net) ?? []).filter((at) => at > Date.now() - HOUR)
  const guessing = async <T>(ip: string, work: () => Promise<T>): Promise<T> => {
    const net = netOf(ip)
    const most = missesOf(EVERYONE).length >= MOST_MISSES * 50 ? 1 : MOST_MISSES
    if (missesOf(net).length >= most) throw new Refusal(429, m`Das waren viele falsche Schlüssel. Versuch es in einer Stunde noch einmal.`)
    return work().catch((error: unknown) => {
      if (error instanceof Refusal && error.status === 404 && error.fields?.code)
        for (const key of [net, EVERYONE]) keepRecent(misses, key, [...missesOf(key), Date.now()].slice(-MOST_MISSES * 50))
      throw error
    })
  }
  api.get('/doors/:code', async (c) => c.json(await guessing(ipOf(c), () => panel.gateKeys.view(c.req.param('code')))))
  api.post('/doors/:code', async (c) => {
    const { name, agreed } = await body(c, input.keyUseInput)
    inTurn(ipOf(c))
    return c.json(await guessing(ipOf(c), () => panel.gateKeys.use(c.req.param('code'), name, agreed, 'web')))
  })

  api.use('*', needUser)
  api.get('/account/push', needPerson, (c) => c.json({ key: panel.pushes.key(), devices: panel.pushes.list(c.get('who').id) }))
  api.post('/account/push', needPerson, async (c) => {
    const id = panel.pushes.add(c.get('who').id, await body(c, input.pushInput))
    return c.json({ id }, 201)
  })
  api.put('/account/push/:device', needPerson, async (c) => {
    panel.pushes.change(c.get('who').id, c.req.param('device'), await body(c, input.pushChange))
    return c.json({ ok: true })
  })
  api.post('/account/push/:device/test', needPerson, async (c) => {
    await panel.pushes.test(c.get('who').id, c.req.param('device'))
    return c.json({ ok: true })
  })
  api.delete('/account/push/:device', needPerson, (c) => {
    panel.pushes.remove(c.get('who').id, c.req.param('device'))
    return c.json({ ok: true })
  })
  api.get('/account/bell', needPerson, (c) => c.json(panel.news.bell(c.get('who'), beforeOf(c))))
  api.put('/account/bell', needPerson, async (c) => {
    panel.news.choose(c.get('who'), await body(c, input.bellInput))
    return c.json({ ok: true })
  })
  api.post('/account/bell/seen', needPerson, (c) => {
    panel.news.seen(c.get('who'))
    return c.json({ ok: true })
  })
  api.get('/metrics', needAdmin, async (c) =>
    c.text(metrics(await panel.fleet(), [{ name: '', host: await panel.stats.host('') }, ...nodes.list()], config.version), 200, {
      'content-type': 'text/plain; version=0.0.4; charset=utf-8',
    }),
  )

  const forward = async (c: Ctx, link: Link, access: Access) => {
    const { pathname, search } = new URL(c.req.url)
    const { body: sent } = c.req.raw
    const answer = await nodes.call(link, c.req.method, pathname.replace(/^\/(?:api\/)?/, '') + search, {
      who: { ...c.get('who'), given: access },
      body: sent ? Readable.fromWeb(sent as NodeReadable) : null,
      headers: Object.fromEntries(SENT.flatMap((name) => (c.req.header(name) ? [[name, c.req.header(name)!]] : []))),
    })
    const notes = answer.headers[NOTES]
    if (typeof notes === 'string') for (const entry of unwrap<Note[]>(notes)) audit(c, entry)
    const status = answer.statusCode ?? 502
    const empty = status === 204 || status === 304
    if (empty) answer.resume()
    return new Response(empty ? null : (Readable.toWeb(answer) as ReadableStream), {
      status,
      headers: BACK.flatMap((name): [string, string][] => (answer.headers[name] ? [[name, String(answer.headers[name])]] : [])),
    })
  }

  const reach = async <T>(who: Who, method: string, path: string, sent?: unknown): Promise<T> => {
    const request = new Request(`http://headland/api/${path}`, {
      method,
      ...(sent === undefined ? {} : { body: JSON.stringify(sent), headers: { 'content-type': 'application/json', [QUIET]: '1' } }),
    })
    acting.set(request, who)
    const answer = await app.request(request)
    const text = await answer.text()
    const given = (text ? JSON.parse(text) : null) as T & Partial<ErrorBody>
    if (!answer.ok) throw new Refusal(answer.status as Refusal['status'], given?.text ?? given?.error ?? m`Das hat nicht geklappt`)
    return given
  }
  const talks = createTalks({
    auth,
    live,
    reach,
    services: panel.ai,
    jobOf: (id) => jobs.find(id) ?? nodes.jobHolder(id)?.jobs.get(id) ?? null,
  })
  panel.onClose(talks.close)
  panel.discord?.serve(reach)
  panel.gateKeys.serve(reach)

  api.get(
    '/live',
    upgradeWebSocket((c) => {
      let who = (c as unknown as Ctx).get('who')
      const mayHear = (channel: string) => {
        if (channel === 'jobs' || channel === 'changed') return true
        if (channel === 'news' || channel === 'bell') return !who.key
        const [, kind, rest] = CHANNEL.exec(channel) ?? []
        if (!kind || !rest) return false
        if (kind === 'ai') return talks.owns(who, rest)
        const access = auth.accessOf(who, rest)
        return access !== null && (kind !== 'console' || LEVEL_ORDER[access.level] >= LEVEL_ORDER.moderate || may(access, 'console'))
      }
      const sees = (channel: string, item: unknown) => {
        if (channel === 'bell') return item === who.id
        if (channel === 'news') return panel.news.shows(who, item as Fresh)
        const server = channel === 'jobs' ? (item as Job).server : /^servers\/([a-z0-9]{8})/.exec(item as string)?.[1]
        if (!server) return channel !== 'jobs' || who.admin
        const access = auth.accessOf(who, server)
        return access !== null && (channel !== 'jobs' || access.level === 'manage' || access.areas.length > 0)
      }
      let seat: ReturnType<typeof live.join> | null = null
      let relay: ReturnType<typeof nodes.relay> | null = null
      let watch: NodeJS.Timeout | null = null
      const heard = new Map<string, Link | null>()
      const tell = (link: Link | null, call: { sub?: string; unsub?: string }) =>
        link ? relay?.message(link, call) : seat?.message(JSON.stringify(call))
      const quit = (channel: string) => {
        const link = heard.get(channel)
        if (heard.delete(channel)) tell(link ?? null, { unsub: channel })
      }
      return {
        onOpen: (_event, socket) => {
          seat = live.join(socket.raw!, { user: who.id, may: mayHear, sees })
          relay = nodes.relay(socket.raw!)
          watch = setInterval(() => {
            const now = whoIs(c)
            if (!now || now.owes) return socket.close(4001, 'Neu anmelden')
            who = now
            for (const channel of heard.keys()) if (!mayHear(channel)) quit(channel)
          }, WATCH)
          watch.unref()
        },
        onMessage: (event) => {
          const call = typeof event.data === 'string' ? readCall(event.data) : null
          if (call?.unsub !== undefined) return quit(call.unsub)
          if (call?.sub === undefined || heard.has(call.sub) || !mayHear(call.sub)) return
          const link = nodes.holder(CHANNEL.exec(call.sub)?.[2] ?? '')
          heard.set(call.sub, link)
          tell(link, { sub: call.sub })
        },
        onClose: () => {
          if (watch) clearInterval(watch)
          seat?.leave()
          relay?.close()
        },
      }
    }),
  )

  const ownAddress = () => db.readSetting<string>('address') ?? ''
  const everything = async (who: Who): Promise<Server[]> =>
    (await panel.fleet()).flatMap((server) => {
      const access = auth.accessOf(who, server.id)
      return access ? [{ ...server, ...access }] : []
    })

  api.get('/overview', async (c) => {
    const list = await everything(c.get('who'))
    const names = new Map(list.map(({ id, name }) => [id, name]))
    const own = list.filter(({ node }) => node === null).map(({ id }) => id)
    const parts = await Promise.all(
      nodes.up().map((link) =>
        nodes
          .json<Part>(link, 'POST', 'node/overview', {
            servers: list.filter(({ node }) => node?.id === link.row.id).map(({ id }) => id),
          })
          .catch((): Part => ({ events: [], visitors: [] })),
      ),
    )
    parts.push({ events: panel.history.recent(own), visitors: panel.history.visitors(own) })
    return c.json({
      hosts: [
        ...(panel.main().alone && own.length === 0 ? [] : [await panel.stats.host(ownAddress())]),
        ...nodes.list().flatMap(({ host }) => (host ? [host] : [])),
      ],
      servers: list,
      events: parts
        .flatMap(({ events }) => events)
        .sort((a, b) => b.at - a.at)
        .slice(0, 12)
        .map((event) => ({ ...event, serverName: names.get(event.server) ?? '' })),
      days: parts.at(-1)!.visitors.map(({ day }, index) => ({
        day,
        players: new Set(parts.flatMap(({ visitors }) => visitors[index]?.players ?? [])).size,
      })),
    } satisfies Overview)
  })
  const quotaOf = (who: Who): Quota | null =>
    who.key && (who.key.level !== 'manage' || who.key.server) ? null : auth.mayPanel(who, 'create') ? null : auth.quotaOf(who.id)
  const spent = async (user: string) => {
    const owned = new Set(auth.owned(user))
    const list = (await panel.fleet()).filter(({ id }) => owned.has(id))
    return { servers: list.length, memory: list.reduce((sum, { memory }) => sum + memory, 0) }
  }
  const roomiest = async (memory: number) => {
    const list = await panel.fleet()
    const free = (host: { memory: number } | null, cap: number, node: string | null) =>
      host
        ? (cap || host.memory / 1024 ** 2) - list.reduce((sum, server) => sum + ((server.node?.id ?? null) === node ? server.memory : 0), 0)
        : -1
    const main = panel.main()
    const places = [
      ...(main.open && !main.paused && !main.alone ? [{ node: null, free: free(await panel.stats.host(''), main.cap, null) }] : []),
      ...nodes
        .list()
        .flatMap(({ id, up, open, paused, cap, host }) => (up && open && !paused ? [{ node: id, free: free(host, cap, id) }] : [])),
    ].sort((one, other) => other.free - one.free)
    const best = places[0]
    if (!best && main.alone && nodes.list().length === 0) throw new Refusal(409, m`Noch ist kein Rechner für Minecraft-Server verbunden`)
    if (!best || best.free < memory) throw new Refusal(409, m`Gerade hat kein Rechner genug Arbeitsspeicher frei`)
    return best.node
  }
  const isOpen = (node: string | null) => {
    if (node === null && panel.main().alone) return false
    const { open, paused } = node ? nodes.find(node).row : panel.main()
    return Boolean(open) && !paused
  }
  const needRoomHere = () => {
    if (panel.main().alone)
      throw new Refusal(409, m`Auf diesem Rechner läuft nur das Panel. Wähl einen Node.`, { node: m`Wähl einen Node` })
  }
  const needCreator: MiddlewareHandler<Env> = async (c, next) => {
    if (!auth.mayPanel(c.get('who'), 'create') && !quotaOf(c.get('who'))) throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    await next()
  }
  const checkQuota = async (who: Who, wanted: { servers: number; memory: number }) => {
    const quota = auth.quotaOf(who.id)
    if (!quota) return
    const used = await spent(who.id)
    if (used.servers + wanted.servers > quota.servers)
      throw new Refusal(409, m`Du hast schon ${used.servers} von ${quota.servers} Servern angelegt`)
    if (used.memory + wanted.memory > quota.memory) {
      const left = { bytes: Math.max(0, quota.memory - used.memory) * 1024 ** 2 }
      throw new Refusal(409, m`Dafür reicht dein Arbeitsspeicher nicht`, { memory: m`Frei sind noch ${left}` })
    }
  }
  api.get('/quota', async (c) => c.json({ quota: auth.quotaOf(c.get('who').id), used: await spent(c.get('who').id) }))
  api.get('/place', needCreator, async (c) => {
    const node = await roomiest(input.placeInput.parse(c.req.query()).memory)
    return c.json({ node })
  })
  api.get('/host', async (c) => {
    const node = c.req.query('node')
    if (node) {
      if (!['create', 'nodes'].some((right) => auth.mayPanel(c.get('who'), right as 'create' | 'nodes')) && !quotaOf(c.get('who')))
        throw new Refusal(403, m`Dafür fehlt dir das Recht`)
      return c.json(await nodes.json(nodes.find(node), 'GET', 'host'))
    }
    return c.json({
      ...(await panel.stats.host(ownAddress())),
      port: auth.mayPanel(c.get('who'), 'create') || quotaOf(c.get('who')) ? servers.nextPort() : null,
    })
  })
  api.delete('/jobs/:job', async (c) => {
    const id = c.req.param('job')
    const link = nodes.jobHolder(id)
    const job = jobs.find(id) ?? link?.jobs.get(id)
    if (!job) throw missing(m`Diesen Vorgang`)
    const access = job.server ? auth.accessOf(c.get('who'), job.server) : c.get('who').admin ? WHOLE : null
    if (access?.level !== 'manage') throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    if (link) await nodes.json(link, 'DELETE', `jobs/${id}`)
    else jobs.cancel(id)
    return c.json({ ok: true })
  })
  api.post('/uploads', needCreator, needPerson, async (c) => {
    const node = c.req.query('node')
    if (node) return forward(c, nodes.find(node), WHOLE)
    needRoomHere()
    return c.json({ id: await panel.files.keepUpload(c.req.query('name') ?? '', c.req.raw.body) }, 201)
  })
  api.post('/say', async (c) => {
    const { text, servers: wanted } = await body(c, input.sayInput)
    const who = c.get('who')
    const reached = (await everything(who)).filter(
      (server) =>
        server.state === 'running' &&
        !SOFTWARE_INFO[server.software].proxy &&
        LEVEL_ORDER[server.level] >= 1 &&
        (wanted.length === 0 || wanted.includes(server.id)),
    )
    await Promise.all(
      reached.map(async ({ id }) => {
        const link = nodes.holder(id)
        if (link) await nodes.json(link, 'POST', `servers/${id}/command`, { text: `say ${text}` }).catch(() => undefined)
        else servers.send(id, `say ${text}`)
      }),
    )
    note(c, m`Nachricht an alle geschickt`, m`${text}`)
    return c.json({ count: reached.length })
  })

  api.post('/players', async (c) => {
    const { action, name, reason, until } = await body(c, input.everywhereInput)
    const reached = (await everything(c.get('who'))).filter(
      ({ level, software, state }) =>
        LEVEL_ORDER[level] >= 1 && !SOFTWARE_INFO[software].proxy && state !== 'away' && state !== 'installing',
    )
    const results = await Promise.allSettled(
      reached.map(({ id }) => {
        const link = nodes.holder(id)
        return link
          ? nodes.json(link, 'POST', `servers/${id}/players`, { action, name, reason, until })
          : panel.records.act(id, action, name, reason, c.get('who').name, until)
      }),
    )
    const failed = reached.filter((_, index) => results[index]!.status === 'rejected').map((server) => server.name)
    if (failed.length === reached.length && results[0]?.status === 'rejected') throw results[0].reason
    note(c, m`Auf allen Servern: ${inner(ACTS[action])}`, reason ? m`${name}: ${reason}` : m`${name}`)
    return c.json({ count: reached.length - failed.length, failed })
  })

  api.get('/catalog/:software/versions', async (c) => c.json(await panel.software.versions(knownSoftware(c.req.param('software')))))
  api.get('/catalog/:software/loaders', async (c) =>
    c.json(await panel.software.loaders(knownSoftware(c.req.param('software')), c.req.query('version') ?? '')),
  )
  const knownSoftware = (name: string): Software => {
    if (!(SOFTWARE as readonly string[]).includes(name)) throw missing(m`Diese Software`)
    return name as Software
  }
  api.get('/market', async (c) => c.json(await market.search(input.marketInput.parse(c.req.query()))))
  api.get('/market/:source/:project', async (c) => {
    const source = c.req.param('source') === 'curseforge' ? 'curseforge' : 'modrinth'
    const found = (await market.projects(source, [c.req.param('project')])).get(c.req.param('project'))
    if (!found) throw missing(m`Dieses Projekt`)
    return c.json(found)
  })
  api.get('/market/:source/:project/releases', async (c) => {
    const software = c.req.query('software')
    const list = await market.releases(c.req.param('source') === 'curseforge' ? 'curseforge' : 'modrinth', c.req.param('project'), {
      software: software ? knownSoftware(software) : null,
      version: c.req.query('version') || null,
    })
    return c.json(list.slice(0, 200).map(({ file: _file, needs: _needs, ...release }) => release))
  })
  const needContent: MiddlewareHandler<Env> = async (c, next) => {
    const who = c.get('who')
    if (!auth.mayPanel(who, 'create') && !quotaOf(who) && !(await everything(who)).some((server) => may(server, 'content')))
      throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    await next()
  }
  api.post('/packs/preview', needContent, async (c) => c.json(await panel.packs.preview(await body(c, input.packInput))))
  api.get('/icons/:source/:project', async (c) =>
    picture(c, await market.icon(c.req.param('source') === 'curseforge' ? 'curseforge' : 'modrinth', c.req.param('project')), 86400),
  )
  api.get('/skins/:uuid', async (c) => picture(c, await panel.players.skin(c.req.param('uuid')), 3600))
  api.get('/pictures', async (c) => c.json(await panel.pictures.state()))
  api.put('/pictures', needRight('settings'), async (c) => {
    const { on } = await body(c, input.switchInput)
    await panel.pictures.turn(on)
    nodes.pushAll()
    note(c, on ? m`Bilder aus Minecraft eingeschaltet` : m`Bilder aus Minecraft ausgeschaltet`)
    return c.json({ ok: true })
  })
  api.get('/pictures/:stamp/:name{.+\\.png}', (c) => drawing(c, null, 'minecraft'))

  api.use('/account/*', needPerson)
  api.put('/account/password', async (c) => {
    const { before, next } = await body(c, input.passwordInput)
    await auth.changePassword(c.get('who').id, before, next, getCookie(c, COOKIE) ?? '')
    panel.dismiss(c.get('who').id)
    note(c, m`Passwort geändert`)
    return c.json({ ok: true })
  })
  api.put('/account/language', async (c) => {
    const { language } = await body(c, input.languageInput)
    auth.setLanguage(c.get('who').id, language)
    return c.json({ ok: true })
  })
  api.put('/account/look', async (c) => {
    auth.setLook(c.get('who').id, await body(c, input.lookInput))
    return c.json({ ok: true })
  })
  api.get('/account/sessions', (c) => c.json(auth.sessions(c.get('who').id, getCookie(c, COOKIE) ?? '')))
  api.delete('/account/sessions', (c) => {
    const count = auth.endSessions(c.get('who').id, getCookie(c, COOKIE) ?? '')
    panel.dismiss(c.get('who').id)
    note(c, m`Überall sonst abgemeldet`)
    return c.json({ count })
  })
  api.delete('/account/sessions/:session', (c) => {
    if (!auth.endSession(c.get('who').id, c.req.param('session'))) throw missing(m`Diese Anmeldung`)
    live.drop(c.get('who').id)
    note(c, m`Ein Gerät abgemeldet`)
    return c.json({ ok: true })
  })
  api.get('/account/second', (c) => c.json(auth.prepareTwoFactor(c.get('who').id)))
  api.post('/account/second', async (c) => {
    const { secret, code } = await body(c, input.twoFactorInput)
    const codes = auth.enableTwoFactor(c.get('who').id, secret, code)
    note(c, m`Zweiten Faktor eingeschaltet`)
    return c.json({ codes })
  })
  api.post('/account/second/off', async (c) => {
    await auth.disableTwoFactor(c.get('who').id, (await body(c, input.confirmInput)).password)
    note(c, m`Zweiten Faktor ausgeschaltet`)
    return c.json({ ok: true })
  })
  api.get('/account/keys', (c) => c.json(auth.keys(c.get('who').id)))
  api.post('/account/keys', async (c) => {
    const wish = await body(c, input.keyInput)
    if (wish.server && !auth.levelOf(c.get('who'), wish.server)) throw missing(m`Den Server`)
    const secret = auth.addKey(c.get('who').id, wish)
    note(c, m`API-Schlüssel angelegt`, m`${wish.name}`)
    return c.json({ secret }, 201)
  })
  api.delete('/account/keys/:key', (c) => {
    if (!auth.removeKey(c.get('who').id, c.req.param('key'))) throw missing(m`Den Schlüssel`)
    live.drop(c.get('who').id)
    note(c, m`API-Schlüssel gelöscht`)
    return c.json({ ok: true })
  })

  api.get('/account/passkeys', (c) => c.json(panel.passkeys.list(c.get('who').id)))
  api.post('/account/passkeys/ask', (c) => c.json(panel.passkeys.invite(c.get('who'))))
  api.post('/account/passkeys', async (c) => {
    const wish = await body(c, input.passkeyInput)
    panel.passkeys.add(c.get('who').id, wish, hostsOf(c))
    note(c, m`Passkey hinzugefügt`, m`${wish.name}`)
    return c.json({ ok: true }, 201)
  })
  api.delete('/account/passkeys/:passkey', (c) => {
    if (!panel.passkeys.remove(c.get('who').id, c.req.param('passkey'))) throw missing(m`Diesen Passkey`)
    note(c, m`Passkey gelöscht`)
    return c.json({ ok: true })
  })
  api.get('/account/bonds', (c) => c.json(panel.providers.bonds(c.get('who').id)))
  api.post('/account/bonds/:entry', (c) => setOff(c, c.req.param('entry'), c.get('who').id))
  api.delete('/account/bonds/:entry', (c) => {
    if (!panel.providers.unbind(c.get('who').id, c.req.param('entry'))) throw missing(m`Diese Verbindung`)
    note(c, m`Verbindung gelöst`)
    return c.json({ ok: true })
  })
  api.get('/account/doors', (c) => c.json(auth.doorKeys(c.get('who').id)))
  api.post('/account/doors', async (c) => {
    const { name, key } = await body(c, input.doorKeyInput)
    auth.addDoorKey(c.get('who').id, name || key.comment || key.kind, key)
    note(c, m`SSH-Schlüssel hinzugefügt`, m`${name || key.comment || key.kind}`)
    return c.json({ ok: true }, 201)
  })
  api.delete('/account/doors/:door', (c) => {
    if (!auth.removeDoorKey(c.get('who').id, c.req.param('door'))) throw missing(m`Den Schlüssel`)
    panel.sftp.drop(c.get('who').id)
    note(c, m`SSH-Schlüssel gelöscht`)
    return c.json({ ok: true })
  })
  api.get('/sftp', needPerson, (c) => c.json(panel.sftp.state()))
  api.put('/sftp', needPerson, needRight('settings'), async (c) => {
    const { on } = await body(c, input.switchInput)
    await panel.sftp.turn(on)
    note(c, on ? m`SFTP eingeschaltet` : m`SFTP ausgeschaltet`)
    return c.json(panel.sftp.state())
  })

  const known = <T extends { servers: { id: string }[] }>(wish: T): T => ({
    ...wish,
    servers: wish.servers.filter(({ id }) => nameOf(id) !== null),
  })
  const personOf = (c: Context) => c.req.param('user')!
  const calledBy = (c: Context) => m`${auth.me(personOf(c))?.name ?? ''}`
  api.use('/users/*', needRight('people'), needPerson)
  api.get('/users/invites', (c) => c.json(auth.invites()))
  api.post('/users/invites', async (c) => {
    const wish = known(await body(c, input.inviteInput))
    auth.checkWish(c.get('who'), wish)
    const made = auth.invite(wish)
    note(c, m`Einladung verschickt`)
    return c.json(made, 201)
  })
  api.delete('/users/invites/:invite', (c) => {
    if (!auth.revoke(c.req.param('invite'))) throw missing(m`Diese Einladung`)
    note(c, m`Einladung zurückgezogen`)
    return c.json({ ok: true })
  })
  api.get('/users', (c) => c.json(auth.users()))
  api.post('/users', async (c) => {
    const wish = known(await body(c, input.userInput))
    auth.checkWish(c.get('who'), wish)
    const id = await auth.add(wish.name, wish.password, wish.admin)
    await auth.change(id, { ...wish, password: undefined })
    note(c, m`Person angelegt`, m`${wish.name}`)
    return c.json({ id }, 201)
  })
  api.put('/users/:user', async (c) => {
    const wish = known(await body(c, input.userChange))
    await auth.change(personOf(c), wish, c.get('who'))
    panel.dismiss(personOf(c))
    note(c, m`Rechte geändert`, calledBy(c))
    return c.json({ ok: true })
  })
  api.put('/users/:user/block', async (c) => {
    const { on } = await body(c, input.switchInput)
    auth.block(personOf(c), on, c.get('who'))
    panel.dismiss(personOf(c))
    note(c, on ? m`Konto gesperrt` : m`Konto entsperrt`, calledBy(c))
    return c.json({ ok: true })
  })
  api.post('/users/:user/reset', (c) => {
    const code = auth.resetLink(personOf(c), c.get('who'))
    note(c, m`Link für ein neues Passwort erzeugt`, calledBy(c))
    return c.json({ code }, 201)
  })
  api.delete('/users/:user/second', (c) => {
    auth.dropTwoFactor(personOf(c), c.get('who'))
    note(c, m`Zweiten Faktor zurückgesetzt`, calledBy(c))
    return c.json({ ok: true })
  })
  api.get('/users/:user/sessions', (c) => {
    auth.checkTarget(personOf(c), c.get('who'))
    return c.json(auth.sessions(personOf(c), getCookie(c, COOKIE) ?? ''))
  })
  api.delete('/users/:user/sessions', (c) => {
    auth.checkTarget(personOf(c), c.get('who'))
    const count = auth.endSessions(personOf(c), personOf(c) === c.get('who').id ? (getCookie(c, COOKIE) ?? '') : '')
    panel.dismiss(personOf(c))
    note(c, m`Person überall abgemeldet`, calledBy(c))
    return c.json({ count })
  })
  api.delete('/users/:user', (c) => {
    const name = calledBy(c)
    if (personOf(c) === c.get('who').id) throw new Refusal(409, m`Dein eigenes Konto kannst du nicht löschen`)
    const gone = personOf(c)
    auth.remove(gone, c.get('who'))
    panel.news.forget(gone)
    panel.dismiss(personOf(c))
    note(c, m`Person gelöscht`, name)
    return c.json({ ok: true })
  })

  api.get('/roles', needRight('people'), (c) => c.json(auth.roles()))
  const forgetRole = (id: string) => {
    for (const user of auth.withRole(id)) panel.dismiss(user)
    live.changed('session', 'users', 'roles')
  }
  api.post('/roles', needAdmin, needPerson, async (c) => {
    const wish = await body(c, input.roleInput)
    const id = auth.saveRole(null, wish)
    note(c, m`Rolle angelegt`, m`${wish.name}`)
    return c.json({ id }, 201)
  })
  api.put('/roles/:role', needAdmin, needPerson, async (c) => {
    const wish = await body(c, input.roleInput)
    auth.saveRole(c.req.param('role'), wish)
    forgetRole(c.req.param('role'))
    note(c, m`Rolle geändert`, m`${wish.name}`)
    return c.json({ ok: true })
  })
  api.delete('/roles/:role', needAdmin, needPerson, (c) => {
    forgetRole(c.req.param('role'))
    note(c, m`Rolle gelöscht`, m`${auth.removeRole(c.req.param('role'))}`)
    return c.json({ ok: true })
  })

  api.use('/brand/*', needRight('look'), needPerson)
  api.get('/brand', (c) => c.json({ brand: panel.brand.read(), css: panel.brand.css() }))
  api.put('/brand', async (c) => {
    const { brand, css } = await body(c, input.brandInput)
    panel.brand.write({ ...panel.brand.read(), ...brand } satisfies Brand, css)
    live.changed('session', 'brand')
    note(c, m`Aussehen geändert`)
    return c.json({ ok: true })
  })
  const fileOf = (c: Context) => {
    const kind = BRAND_FILES.find((entry) => entry === c.req.param('file'))
    if (!kind) throw missing(m`Diese Adresse`)
    return kind
  }
  api.put('/brand/:file/upload', async (c) => {
    await panel.brand.keep(fileOf(c), await readUpTo(c.req.raw.body, 5 * 1024 * 1024))
    live.changed('session', 'brand')
    note(c, m`Aussehen geändert`)
    return c.json({ ok: true })
  })
  api.delete('/brand/:file', async (c) => {
    await panel.brand.drop(fileOf(c))
    live.changed('session', 'brand')
    note(c, m`Aussehen geändert`)
    return c.json({ ok: true })
  })

  api.use('/board/*', needRight('look'))
  api.get('/board', (c) => c.json(panel.notices.list()))
  api.post('/board', async (c) => {
    const wish = await body(c, input.noticeInput)
    panel.notices.save(null, wish)
    live.changed('session', 'notices', 'board')
    note(c, m`Hinweis veröffentlicht`, m`${wish.title}`)
    return c.json({ ok: true }, 201)
  })
  api.put('/board/:notice', async (c) => {
    const wish = await body(c, input.noticeInput)
    panel.notices.save(c.req.param('notice'), wish)
    live.changed('session', 'notices', 'board')
    note(c, m`Hinweis geändert`, m`${wish.title}`)
    return c.json({ ok: true })
  })
  api.delete('/board/:notice', (c) => {
    const title = panel.notices.remove(c.req.param('notice'))
    live.changed('session', 'notices', 'board')
    note(c, m`Hinweis gelöscht`, m`${title}`)
    return c.json({ ok: true })
  })

  api.get('/admin', async (c) => {
    const who = c.get('who')
    if (!isStaff(who) || who.key?.server) throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    const now = Date.now()
    const users = auth.users()
    const staffRoles = new Set(auth.roles().flatMap(({ id, rights }) => (rights.length > 0 ? [id] : [])))
    const latest = (sql: string) => new Map(db.all<{ id: string; at: number }>(sql).map(({ id, at }) => [id, at]))
    return c.json({
      checks: findChecks(
        {
          now,
          version: config.version,
          main: { name: panel.mainName(), alone: panel.main().alone, host: await panel.stats.host('') },
          nodes: nodes.list(),
          servers: await everything(who),
          lastBackups: latest('SELECT server_id AS id, max(at) AS at FROM backups GROUP BY server_id'),
          lastVisits: latest('SELECT server_id AS id, max(joined_at) AS at FROM visits GROUP BY server_id'),
          hooks: panel.notify.list().map(({ id, name, lastError }) => ({ name, problem: lastError ?? nodes.hookProblem(id) })),
          ai: panel.ai.troubled(),
          depot: panel.courier.info() !== null,
          open: users.flatMap(({ name, admin, role, twoFactor }) =>
            !twoFactor && (admin || (role && staffRoles.has(role))) ? [name] : [],
          ),
          secure: config.demo || isSecure(c),
          news: panel.releases.news(),
        },
        (right) => auth.mayPanel(who, right),
      ),
      days: Object.fromEntries(['', ...nodes.list().map(({ id }) => id)].map((id) => [id, panel.hosts.days(id, now)])),
      people: {
        all: users.length,
        week: users.filter(({ seenAt }) => (seenAt ?? 0) > now - 7 * 24 * 60 * 60 * 1000).length,
        blocked: auth.blocked(),
      },
      news: panel.releases.news(),
    } satisfies AdminOverview)
  })

  api.get('/audit', needRight('audit'), (c) => c.json(panel.audit.list(null, beforeOf(c))))

  api.use('/settings/*', needRight('settings'))
  api.get('/settings', (c) =>
    c.json({
      address: db.readSetting<string>('address') ?? '',
      version: config.version,
      language: ownLanguage(),
      curseforge: market.hasCurse(),
      second: db.readSetting<SecondRule>('second') ?? 'none',
      news: db.readSetting<boolean>('news') ?? true,
      sftp: panel.sftp.state(),
      depot: panel.courier.info(),
      hooks: panel.notify.list().map((hook) => ({ ...hook, lastError: hook.lastError ?? nodes.hookProblem(hook.id) })),
    } satisfies PanelSettings),
  )
  api.put('/settings', async (c) => {
    const wish = await body(c, input.panelInput)
    if (wish.curseforge && !(await market.acceptsCurse(wish.curseforge).catch(() => true)))
      throw new Refusal(400, m`CurseForge nimmt diesen Schlüssel nicht an`, { curseforge: m`CurseForge nimmt diesen Schlüssel nicht an` })
    db.writeSetting('address', wish.address)
    if (wish.language) panel.speak(wish.language)
    if (wish.news !== undefined) db.writeSetting('news', wish.news)
    if (wish.second) {
      if (wish.second !== 'none' && !c.get('who').key && !auth.me(c.get('who').id)?.twoFactor)
        throw new Refusal(409, m`Richte zuerst deinen eigenen zweiten Faktor ein`, {
          second: m`Richte zuerst deinen eigenen zweiten Faktor ein`,
        })
      db.writeSetting('second', wish.second)
    }
    if (wish.curseforge !== undefined) {
      db.writeSetting('curseforge', wish.curseforge)
      panel.web.forget()
    }
    nodes.pushAll()
    note(c, m`Einstellungen geändert`)
    return c.json({ ok: true })
  })
  api.get('/settings/entries', (c) => c.json({ entries: panel.providers.entries(), back: `${originOf(c)}/api/session/back/` }))
  api.put('/settings/entries', needPerson, async (c) => {
    const wish = await body(c, input.entryInput)
    auth.checkWish(c.get('who'), { admin: false, role: wish.join ? wish.role : null, quota: wish.join ? wish.quota : null, servers: [] })
    if (!c.get('who').admin && panel.providers.takesOver(wish)) throw new Refusal(403, m`Das dürfen nur Administratoren`)
    await panel.providers.test(wish)
    panel.providers.save(wish)
    live.changed('session', 'settings')
    note(c, m`Anmeldung geändert`, m`${wish.title}`)
    return c.json({ ok: true })
  })
  api.delete('/settings/entries/:entry', needPerson, (c) => {
    const title = panel.providers.remove(c.req.param('entry'))
    live.changed('session', 'settings')
    note(c, m`Anmeldung entfernt`, m`${title}`)
    return c.json({ ok: true })
  })
  const bot = () => {
    if (!panel.discord) throw missing(m`Diese Adresse`)
    return panel.discord
  }
  const checkSteering = (who: Who, server: string, wish: DiscordWish) => {
    const before = bot()
      .info()
      .links.find((link) => link.server === server)
    const access = auth.accessOf(who, server)
    const gives = (kind: 'crew' | 'chiefs' | 'players', ...areas: Area[]) =>
      wish[kind].some((role) => before?.guild !== wish.guild || !before[kind].includes(role)) &&
      !(access && areas.every((area) => may(access, area)))
    if (gives('crew', 'power', 'players') || gives('chiefs', 'console') || gives('players', 'players'))
      throw new Refusal(403, m`Du kannst niemandem mehr Rechte geben, als du selbst hast`)
  }
  api.get('/discord', needRight('settings'), (c) => c.json(bot().info()))
  api.put('/discord', needRight('settings'), needPerson, async (c) => {
    const { token } = await body(c, input.discordInput)
    const { name } = await bot().connect(token)
    note(c, m`Discord verbunden`, m`${name}`)
    return c.json({ ok: true })
  })
  api.delete('/discord', needRight('settings'), needPerson, async (c) => {
    await bot().forget()
    note(c, m`Discord getrennt`)
    return c.json({ ok: true })
  })
  api.put('/discord/links/:id', needRight('settings'), needPerson, async (c) => {
    const id = idOf(c)
    const name = nameOf(id)
    if (name === null) throw missing(m`Den Server`)
    const wish = await body(c, input.discordLinkInput)
    checkSteering(c.get('who'), id, wish)
    bot().link(id, wish)
    note(c, m`Server mit Discord verbunden`, '', id)
    return c.json({ ok: true })
  })
  api.delete('/discord/links/:id', needRight('settings'), needPerson, async (c) => {
    await bot().unlink(idOf(c))
    note(c, m`Server von Discord getrennt`, '', idOf(c))
    return c.json({ ok: true })
  })
  api.post('/settings/hooks', async (c) => {
    const { hook, secret } = panel.notify.add(await body(c, input.hookInput))
    nodes.pushAll()
    note(c, m`Benachrichtigung angelegt`, m`${hook.name}`)
    return c.json({ id: hook.id, secret }, 201)
  })
  api.put('/settings/hooks/:hook', async (c) => {
    panel.notify.change(c.req.param('hook'), await body(c, input.hookInput))
    nodes.pushAll()
    return c.json({ ok: true })
  })
  api.delete('/settings/hooks/:hook', (c) => {
    panel.notify.remove(c.req.param('hook'))
    nodes.pushAll()
    note(c, m`Benachrichtigung gelöscht`)
    return c.json({ ok: true })
  })
  api.post('/settings/hooks/:hook/test', async (c) => {
    await panel.notify.test(c.req.param('hook'))
    return c.json({ ok: true })
  })

  api.get('/settings/ai', (c) => c.json(panel.ai.settings()))
  api.put('/settings/ai', async (c) => {
    panel.ai.change(await body(c, input.aiRulesInput))
    live.changed('settings', 'servers')
    note(c, m`Einstellungen der KI geändert`)
    return c.json({ ok: true })
  })
  api.post('/settings/ai/models', needPerson, async (c) => c.json(await panel.ai.models(await body(c, input.aiPlaceInput))))
  api.put('/settings/ai/services', needPerson, async (c) => {
    const wish = await body(c, input.aiServiceInput)
    const id = await panel.ai.save(wish)
    live.changed('settings', 'servers')
    note(c, wish.id ? m`KI geändert` : m`KI verbunden`, m`${panel.ai.find(id).title}`)
    return c.json({ id })
  })
  api.post('/settings/ai/services/:service/first', (c) => {
    note(c, m`KI ausgewählt`, m`${panel.ai.lead(c.req.param('service'))}`)
    live.changed('settings', 'servers')
    return c.json({ ok: true })
  })
  api.delete('/settings/ai/services/:service', (c) => {
    note(c, m`KI entfernt`, m`${panel.ai.remove(c.req.param('service'))}`)
    live.changed('settings', 'servers')
    return c.json({ ok: true })
  })

  api.put('/settings/depot', needPerson, async (c) => {
    const { phrase, ...wish } = await body(c, input.depotInput)
    await panel.courier.set({ ...wish, key: null }, phrase)
    nodes.pushAll()
    note(c, m`Fernsicherung eingerichtet`, m`${wish.kind === 's3' ? wish.bucket : wish.host}`)
    return c.json({ ok: true })
  })
  api.delete('/settings/depot', needPerson, (c) => {
    panel.courier.use(null)
    nodes.pushAll()
    note(c, m`Fernsicherung ausgeschaltet`)
    return c.json({ ok: true })
  })
  api.get('/settings/depot/servers', async (c) => c.json(await panel.courier.list((id) => nameOf(id) !== null)))
  api.post('/settings/depot/servers/:server', needPerson, (c) => {
    const id = c.req.param('server')
    if (nameOf(id) !== null) throw new Refusal(409, m`Den Server gibt es hier schon. Seine Backups stehen bei ihm.`)
    needRoomHere()
    const job = panel.courier.bringBack(id)
    note(c, m`Server aus der Fernsicherung geholt`, m`${id}`)
    return started(c, job)
  })
  api.delete('/settings/depot/servers/:server', needPerson, (c) => {
    const id = c.req.param('server')
    if (nameOf(id) !== null) throw new Refusal(409, m`Den Server gibt es noch. Lösch ihn zuerst hier.`)
    const job = panel.courier.remove(id, c.req.query('name') ?? id)
    note(c, m`Backups aus der Fernsicherung gelöscht`, m`${c.req.query('name') ?? id}`)
    return started(c, job)
  })

  api.get('/nodes', async (c) => {
    if (!auth.mayPanel(c.get('who'), 'nodes') && !auth.mayPanel(c.get('who'), 'create'))
      throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    return c.json(nodes.list())
  })
  api.use('/nodes/*', async (c, next) => (c.req.method === 'GET' && c.req.path.endsWith('/nodes') ? next() : needRight('nodes')(c, next)))
  api.get('/main', (c) => {
    if (!isStaff(c.get('who')) && !auth.mayPanel(c.get('who'), 'create')) throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    return c.json({ ...panel.main(), name: panel.mainName(), version: config.version, fixed: config.alone } satisfies MainState)
  })
  api.put('/main', needRight('nodes'), async (c) => {
    await panel.changeMain(await body(c, input.mainInput))
    live.changed('main', 'servers', 'admin')
    note(c, m`Node geändert`, m`${panel.mainName()}`)
    return c.json({ ok: true })
  })
  api.get('/nodes/:node/past', (c) => {
    const id = c.req.param('node')
    const hours = Math.min(24 * 30, Math.max(1, Number(c.req.query('hours')) || 24))
    return c.json(panel.hosts.past(id === 'haupt' ? '' : nodes.find(id).row.id, hours) satisfies HostPast)
  })
  api.post('/nodes', needPerson, async (c) => {
    const wish = await body(c, input.nodeInput)
    const made = nodes.add(wish)
    note(c, m`Node hinzugefügt`, m`${wish.name}`)
    return c.json(made, 201)
  })
  api.put('/nodes/:node', async (c) => {
    const wish = await body(c, input.nodeInput)
    nodes.change(c.req.param('node'), wish)
    note(c, m`Node geändert`, m`${wish.name}`)
    return c.json({ ok: true })
  })
  api.post('/nodes/:node/key', needPerson, (c) => {
    const { name } = nodes.find(c.req.param('node')).row
    const secret = nodes.renew(c.req.param('node'))
    note(c, m`Neuer Schlüssel für einen Node`, m`${name}`)
    return c.json({ id: c.req.param('node'), secret })
  })
  api.delete('/nodes/:node', (c) => {
    const { name } = nodes.find(c.req.param('node')).row
    nodes.remove(c.req.param('node'))
    panel.hosts.forget(c.req.param('node'))
    note(c, m`Node entfernt`, m`${name}`)
    return c.json({ ok: true })
  })

  api.get('/templates', needCreator, (c) => c.json(panel.templates.list()))
  api.post('/templates', needRight('create'), async (c) => {
    const { name, text, server, newest } = await body(c, input.templateInput)
    if (auth.levelOf(c.get('who'), server) !== 'manage') throw missing(m`Den Server`)
    const link = nodes.holder(server)
    const source = link ? await nodes.json<TemplateSource>(link, 'GET', `servers/${server}/plan`) : await panel.templates.planOf(server)
    const id = panel.templates.add(name, text, { ...source, version: newest ? null : source.version })
    note(c, m`Vorlage angelegt`, m`${name}`, server)
    return c.json({ id }, 201)
  })
  api.put('/templates/:template', needRight('create'), async (c) => {
    const { name, text, newest } = await body(c, input.templateChange)
    panel.templates.change(c.req.param('template'), name, text, newest)
    note(c, m`Vorlage geändert`, m`${name}`)
    return c.json({ ok: true })
  })
  api.delete('/templates/:template', needRight('create'), (c) => {
    note(c, m`Vorlage gelöscht`, m`${panel.templates.remove(c.req.param('template'))}`)
    return c.json({ ok: true })
  })

  api.get('/servers', async (c) => c.json(await everything(c.get('who'))))
  const own = (who: Who, server: string) => {
    if (!who.admin) auth.setOwner(server, who.id)
  }
  const counted = createLines()
  api.post('/servers', needCreator, async (c) => {
    const who = c.get('who')
    const wish = await body(c, input.newServerInput)
    return auth.mayPanel(who, 'create') ? build(c, wish, true) : counted(who.id, () => build(c, wish, false))
  })
  const build = async (c: Ctx, { node: wanted, template, ...wish }: z.output<typeof input.newServerInput>, free: boolean) => {
    const who = c.get('who')
    if (template) wish.plan = input.planInput.parse(panel.templates.get(template).plan)
    const page = wish.plan?.settings.page
    if (page?.on && (await panel.fleet()).some((server) => server.page === page.slug)) page.on = false
    if (!free) await checkQuota(who, { servers: 1, memory: wish.memory })
    const picked = wish.upload && wanted !== AUTO
    if (picked && !free && !isOpen(wanted)) throw new Refusal(409, m`Dort entstehen gerade keine neuen Server`)
    const node = !picked && (wanted === AUTO || !free) ? await roomiest(wish.memory) : wanted
    if (node === null) needRoomHere()
    if (wanted === AUTO || !free) {
      const next = node ? (await nodes.json<{ port: number | null }>(nodes.find(node), 'GET', 'host')).port : servers.nextPort()
      if (next === null) throw new Refusal(409, m`Gerade ist kein Port frei`)
      wish.port = next
    }
    if (node) {
      const link = nodes.find(node)
      const { id } = await nodes.json<{ id: string }>(link, 'POST', 'servers', wish)
      nodes.adopt(link, await nodes.json<Server>(link, 'GET', `servers/${id}`))
      own(who, id)
      note(c, m`Server angelegt`, m`${wish.name}`, id)
      return c.json({ id }, 201)
    }
    const unit = panel.creator.create(wish)
    own(who, unit.stored.id)
    note(c, m`Server angelegt`, m`${unit.stored.name}`, unit.stored.id)
    live.changed('servers')
    return c.json({ id: unit.stored.id }, 201)
  }
  api.use('/servers/:id/clone', async (c, next) => {
    await next()
    if (c.res.status === 200 || c.res.status === 201) own(c.get('who'), ((await c.res.clone().json()) as { id: string }).id)
  })
  api.put('/servers/:id', async (c, next) => {
    const who = c.get('who')
    const access = auth.accessOf(who, c.req.param('id'))
    if (!access || !may(access, 'settings')) return next()
    const { memory, page } = ((await c.req.raw.clone().json()) ?? {}) as { memory?: unknown; page?: Partial<PublicPage> }
    const fleet = await panel.fleet()
    const slug = page?.on ? String(page.slug).trim().toLowerCase() : null
    if (slug && fleet.some((server) => server.page === slug) && fleet.find(({ id }) => id === c.req.param('id'))?.page !== slug)
      throw new Refusal(409, m`Diese Adresse benutzt schon ein anderer Server`, {
        'page.slug': m`Diese Adresse benutzt schon ein anderer Server`,
      })
    const owner = auth.ownerOf(c.req.param('id'))
    if (!owner || auth.mayPanel(who, 'create') || !auth.quotaOf(owner)) return next()
    await counted(owner, async () => {
      const before = (await panel.fleet()).find(({ id }) => id === c.req.param('id'))?.memory ?? 0
      if (Number(memory) > before) await checkQuota({ ...who, id: owner }, { servers: 0, memory: Number(memory) - before })
      await next()
    })
  })
  api.put('/servers/:id/owner', need(), needRight('people'), needPerson, async (c) => {
    const { user } = await body(c, input.ownerInput)
    if (!auth.mayOwn(c.get('who'), idOf(c))) throw new Refusal(403, m`Du kannst niemandem mehr Rechte geben, als du selbst hast`)
    if (user) auth.checkTarget(user, c.get('who'))
    const before = auth.ownerOf(idOf(c))
    auth.setOwner(idOf(c), user)
    for (const person of new Set([before, user])) if (person) panel.dismiss(person)
    live.changed('servers', 'users')
    note(c, m`Besitzer geändert`, user ? m`${auth.me(user)?.name ?? ''}` : '', idOf(c))
    return c.json({ ok: true })
  })
  api.get('/servers/:id/audit', need('settings'), (c) => c.json(panel.audit.list(idOf(c), beforeOf(c))))
  api.get('/servers/:id/ai', need('console'), (c) => c.json({ ready: talks.ready(c.get('who'), idOf(c)) }))
  api.post('/servers/:id/ai', need('console'), needPerson, async (c) => {
    const wish = await body(c, input.aiQuestionInput)
    const id = talks.start(c.get('who'), idOf(c), wish)
    note(c, m`KI gefragt`, m`${wish.text.slice(0, 200)}`, idOf(c))
    return c.json({ id }, 202)
  })
  api.post('/servers/:id/ai/:talk/plans/:plan', need('console'), needPerson, async (c) => {
    const { on } = await body(c, input.switchInput)
    talks.decide(c.get('who'), c.req.param('talk')!, c.req.param('plan')!, on)
    if (on) note(c, m`Vorschlag der KI übernommen`, '', idOf(c))
    return c.json({ ok: true }, 202)
  })
  api.post('/servers/:id/ai/:talk/stop', need('console'), needPerson, (c) => {
    talks.stop(c.get('who'), c.req.param('talk')!)
    return c.json({ ok: true })
  })
  api.delete('/servers/:id/ai/:talk', need('console'), needPerson, (c) => {
    talks.drop(c.get('who'), c.req.param('talk')!)
    return c.json({ ok: true })
  })
  const mayKeys = (who: Who, wish: { servers: string[]; commands: string }) => {
    for (const server of wish.servers) {
      const access = auth.accessOf(who, server)
      if (!access || nameOf(server) === null) throw missing(m`Den Server`)
      if (!may(access, 'players') || (wish.commands && !may(access, 'console'))) throw new Refusal(403, m`Dafür fehlt dir das Recht`)
    }
  }
  const keyOf = (c: Ctx, using = true) => {
    const key = panel.gateKeys.find(c.req.param('key')!)
    if (!key.servers.includes(idOf(c))) throw missing(m`Diesen Schlüssel`)
    mayKeys(c.get('who'), { servers: key.servers.filter((server) => nameOf(server) !== null), commands: using ? key.commands : '' })
    return key
  }
  api.get('/servers/:id/keys', need('players'), (c) => {
    const console = may(auth.accessOf(c.get('who'), idOf(c))!, 'console')
    return c.json(panel.gateKeys.list(idOf(c)).map((key) => (console ? key : { ...key, commands: '' })))
  })
  api.post('/servers/:id/keys', need('players'), async (c) => {
    const { count, ...wish } = await body(c, input.newKeyInput)
    mayKeys(c.get('who'), wish)
    const keys = panel.gateKeys.add(wish, count, c.get('who').name)
    note(c, m`Schlüssel angelegt`, m`${wish.title}`, idOf(c))
    return c.json(keys, 201)
  })
  api.put('/servers/:id/keys/:key', need('players'), async (c) => {
    const { id } = keyOf(c)
    const wish = await body(c, input.gateKeyInput)
    mayKeys(c.get('who'), wish)
    panel.gateKeys.change(id, wish)
    note(c, m`Schlüssel geändert`, m`${wish.title}`, idOf(c))
    return c.json({ ok: true })
  })
  api.put('/servers/:id/keys/:key/on', need('players'), async (c) => {
    const { on } = await body(c, input.switchInput)
    const { id, title } = keyOf(c, on)
    panel.gateKeys.turn(id, !on)
    note(c, on ? m`Schlüssel eingeschaltet` : m`Schlüssel ausgeschaltet`, m`${title}`, idOf(c))
    return c.json({ ok: true })
  })
  api.delete('/servers/:id/keys/:key', need('players'), (c) => {
    const { id, title } = keyOf(c, false)
    panel.gateKeys.remove(id)
    note(c, m`Schlüssel gelöscht`, m`${title}`, idOf(c))
    return c.json({ ok: true })
  })
  api.post('/servers/:id/move', need(), needRight('nodes'), async (c) => {
    const { node } = await body(c, input.moveServerInput)
    const from = nodes.holder(idOf(c))
    const to = node ? nodes.find(node) : null
    if (from === to) throw new Refusal(409, m`Der Server liegt schon dort`)
    if (to && !to.up) throw new Refusal(409, m`${to.row.name} ist gerade nicht erreichbar`)
    if (!to) needRoomHere()
    const name = nameOf(idOf(c)) ?? ''
    note(c, m`Server zieht um`, to ? m`Nach ${to.row.name}` : inner(m`Auf den Hauptrechner`), idOf(c))
    return started(c, panel.move(idOf(c), name, from, to))
  })
  const networkOf = async (id: string) => {
    const link = nodes.holder(id)
    const network = link ? await nodes.json<Network>(link, 'GET', `servers/${id}/network`) : await panel.networks.read(id)
    return { link, network: { ...network, servers: network.servers.filter((member) => nameOf(member.id) !== null) } }
  }
  const putBehind = (id: string, order: { proxy: string; secret: string } | null) => {
    const link = nodes.holder(id)
    return link
      ? nodes.json<Pick<FarMember, 'name' | 'port' | 'hint'>>(link, 'PUT', `node/behind/${id}`, order)
      : panel.networks.behind(id, order)
  }
  api.get('/servers/:id/network', need('settings'), async (c) => {
    const { link, network } = await networkOf(idOf(c))
    const elsewhere = (await everything(c.get('who'))).filter(
      ({ node, proxy, software, state }) =>
        (node?.id ?? null) !== (link?.row.id ?? null) && !proxy && !SOFTWARE_INFO[software].proxy && state !== 'away',
    )
    return c.json({
      ...network,
      free: [...network.free, ...elsewhere.map(({ id, name, node }) => ({ id, name, node: node?.name ?? '' }))],
    } satisfies Network)
  })
  api.put('/servers/:id/network', need('settings'), needAdmin, async (c) => {
    const id = idOf(c)
    const { servers: members, first } = await body(c, input.networkInput)
    const { link, network } = await networkOf(id)
    const near = members.filter((member) => nodes.holder(member) === link)
    const others = members.filter((member) => nodes.holder(member) !== link)
    if (others.some((member) => !nodes.holder(member)) && !ownAddress())
      throw new Refusal(409, m`Trag unter Einstellungen zuerst die Adresse dieses Rechners ein`)
    const secret = link
      ? (await nodes.json<{ secret: string }>(link, 'GET', `servers/${id}/network/secret`)).secret
      : await panel.networks.secret(id)
    const far: FarMember[] = []
    for (const member of others) {
      const at = nodes.holder(member)
      far.push({
        ...(await putBehind(member, { proxy: id, secret })),
        id: member,
        address: at ? at.row.address : ownAddress(),
        node: at?.row.name ?? '',
      })
    }
    for (const { id: member, node } of network.servers) if (node !== null && !members.includes(member)) await putBehind(member, null)
    if (link) await nodes.json(link, 'PUT', `servers/${id}/network`, { servers: near, first, far })
    else await panel.networks.write(id, near, first, far)
    note(c, m`Netzwerk geändert`, '', id)
    return c.json({ ok: true })
  })
  const settles = (
    event: 'request' | 'knock',
    refsOf: (c: Ctx, sent: { yes?: unknown; names?: unknown }) => [ref: string, yes: boolean][],
  ) => {
    const watch: MiddlewareHandler<Env> = async (c, next) => {
      const sent =
        c.req.method === 'POST'
          ? ((await c.req.raw
              .clone()
              .json()
              .catch(() => null)) as { yes?: unknown; names?: unknown } | null)
          : null
      await next()
      if (sent && c.res.ok) for (const [ref, yes] of refsOf(c, sent)) panel.news.settle(event, idOf(c), ref, yes ? 'yes' : 'no')
    }
    return watch
  }
  api.use(
    '/servers/:id/meeting/requests/:request',
    settles('request', (c, { yes }) => [[c.req.param('request')!, yes === true]]),
  )
  api.use(
    '/servers/:id/gate/guests',
    settles('knock', (_c, { names }) => (Array.isArray(names) ? names.map((name) => [String(name), true]) : [])),
  )
  api.use('/servers/:id/*', async (c, next) => {
    const id = c.req.param('id')
    const link = nodes.holder(id)
    if (!link) return next()
    const access = auth.accessOf(c.get('who'), id)
    if (!access) throw missing(m`Den Server`)
    const whole = c.req.path.endsWith(`/servers/${id}`)
    if (whole && c.req.method === 'GET') {
      const detail = await nodes.json<ServerDetail>(link, 'GET', `servers/${id}`, undefined, { who: { ...c.get('who'), given: access } })
      const { node, address, held } = nodes.describe(link, detail, access)
      return c.json({ ...detail, ...access, held, node, address })
    }
    const answer = await forward(c, link, access)
    link.freshAt = 0
    if (c.req.path.endsWith('/lock') && answer.ok) await nodes.refresh(link)
    if (whole && c.req.method === 'DELETE' && answer.ok) nodes.forget(id)
    return answer
  })

  api.route('/servers/:id', serverRoutes(panel, kit))
  api.all('*', (c) => c.json(failure(m`Diese Adresse gibt es nicht`), 404))
  app.use('/api/*', squeeze())
  app.route('/api', api)

  app.get('/pack/:id/:file', async (c) => {
    const { id } = c.req.param()
    const sha1 = /^([\da-f]{40})\.zip$/.exec(c.req.param('file'))?.[1]
    if (!sha1) return c.text(inOwn(m`Nicht gefunden`), 404)
    const headers = { 'content-type': 'application/zip', 'cache-control': 'public, max-age=86400' }
    const link = nodes.holder(id)
    if (link) {
      const answer = await nodes.call(link, 'GET', `node/pack/${id}/${sha1}`)
      if (answer.statusCode === 200)
        return c.body(Readable.toWeb(answer) as ReadableStream, 200, {
          ...headers,
          'content-length': String(answer.headers['content-length']),
        })
      answer.resume()
      return c.text(inOwn(m`Nicht gefunden`), 404)
    }
    const path = await panel.resources.file(id, sha1)
    const file = path && (await streamIn(dirname(path), basename(path)).catch(() => null))
    if (!file) return c.text(inOwn(m`Nicht gefunden`), 404)
    return c.body(Readable.toWeb(file.body) as ReadableStream, 200, { ...headers, 'content-length': String(file.size) })
  })

  if (!existsSync(join(webRoot, 'index.html'))) {
    app.get('*', (c) => c.text(inOwn(m`Die Oberfläche ist noch nicht gebaut. Führ „npm run build“ aus.`), 503))
    return app
  }

  const signFor = async (c: Context): Promise<Sign | null> => {
    const [, kind, rest = ''] = /^\/([sk])\/([^/]+)$/.exec(c.req.path) ?? []
    if (!kind || !LOOKERS.test(c.req.header('user-agent') ?? '')) return null
    const ask = async (path: string) => api.request(path, { headers: { 'x-forwarded-for': c.req.header('x-forwarded-for') ?? '' } }, c.env)
    const read = async <T>(path: string) => {
      const answer = await ask(path)
      return answer.ok ? ((await answer.json()) as T) : null
    }
    const origin = originOf(c)
    const url = `${origin}${c.req.path}`
    if (kind === 'k') {
      const view = await read<KeyView>(`/doors/${rest}`)
      const names = view?.doors.map(({ name }) => name).join(', ')
      return (
        view && {
          title: inOwn(m`Einladung auf ${names ?? ''}`),
          text: inOwn(m`${view.by} lädt dich ein. Öffne den Link, tipp deinen Namen aus Minecraft ein und spiel mit.`),
          image: `${origin}/icon-180.png`,
          url,
        }
      )
    }
    const view = await read<PublicView>(`/public/${rest}`)
    if (!view) return null
    const icon = await ask(`/public/${rest}/icon`)
    const { address, name, online, slots, software, state } = view
    return {
      title: name,
      text: inOwn(
        state === 'running'
          ? m`${software}, gerade ${online} von ${slots} online. Adresse: ${address}`
          : m`${software}. Adresse: ${address}`,
      ),
      image: icon.status === 200 ? `${origin}/api/public/${rest}/icon` : `${origin}/icon-180.png`,
      url,
    }
  }

  let shell: ReturnType<typeof createShell> | null = null
  const page = async (c: Context) => {
    shell ??= createShell(webRoot)
    const session = sessionOf(c)
    const { me } = session
    if (session.said) deleteCookie(c, SAID, { path: '/' })
    const cookie = c.req.header('cookie') ?? ''
    const ask = async (path: string) => {
      const answer = await api.request(`/${path}`, { headers: { cookie } }, c.env)
      return answer.ok ? ((await answer.json()) as unknown) : undefined
    }
    const language = me?.language ?? spokenIn(c.req.header('accept-language') ?? '') ?? session.language
    const html = await shell(c.req.path, language, session, me && !me.owes ? ask : null)
    return c.html(panel.brand.dress(html, c.req.query('schlicht') !== undefined, await signFor(c)), 200, { 'cache-control': 'no-store' })
  }
  app.use('/assets/*', async (c, next) => {
    await next()
    if (c.res.status === 200) c.header('cache-control', 'public, max-age=31536000, immutable')
  })
  app.use('*', squeeze())
  app.get('/', page)
  app.use('*', serveStatic({ root: webRoot, precompressed: true }))
  app.get('*', (c) => (/\.[a-z0-9]{2,5}$/i.test(c.req.path) ? c.text(inOwn(m`Nicht gefunden`), 404) : page(c)))
  return app
}
