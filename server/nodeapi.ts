import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { ReadableStream as NodeReadable } from 'node:stream/web'
import { upgradeWebSocket } from '@hono/node-server'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { m } from '../shared/speech.ts'
import type { NodeHello, NodeOrders } from '../shared/types.ts'
import type { Who } from './auth.ts'
import type { Place } from './depot.ts'
import { DRIVE_ACTS } from './drive.ts'
import { missing } from './errors.ts'
import * as input from './input.ts'
import { answerError, createKit, failure, type Env } from './kit.ts'
import type { StoredHook } from './notify.ts'
import type { Panel } from './panel.ts'
import { SIZE } from './mover.ts'
import { serverRoutes } from './serverapi.ts'
import { NOTES, SYSTEM, unwrap, WHO, wrap } from './wire.ts'

export function createNodeApp(panel: Panel) {
  const { config, db, jobs, live, servers } = panel
  const app = new Hono<Env>()
  const api = new Hono<Env>()
  const kit = createKit(panel, (c, note) => void c.get('notes').push(note))
  const { body } = kit

  app.onError(answerError)
  app.get('/healthz', (c) => c.json({ ok: true }))
  api.use(async (c, next) => {
    c.set('who', unwrap<Who>(c.req.header(WHO) ?? wrap(null)) ?? SYSTEM)
    c.set('notes', [])
    await next()
    if (c.get('notes').length > 0) c.header(NOTES, wrap(c.get('notes')))
  })
  const small = bodyLimit({ maxSize: 5 * 1024 * 1024 })
  api.use(async (c, next) => (/\/(?:uploads|upload|bundle)$/.test(c.req.path) ? next() : small(c, next)))

  api.get(
    '/live',
    upgradeWebSocket(() => {
      let seat: ReturnType<typeof live.join> | null = null
      return {
        onOpen: (_event, socket) => {
          seat = live.join(socket.raw!, { user: SYSTEM.id, may: () => true, sees: () => true })
        },
        onMessage: (event) => {
          if (typeof event.data === 'string') seat?.message(event.data)
        },
        onClose: () => seat?.leave(),
      }
    }),
  )

  const hostHere = () => panel.stats.host(db.readSetting<string>('address'))
  api.get('/node', async (c) =>
    c.json({ version: config.version, host: await hostHere(), hooks: panel.notify.problems() } satisfies NodeHello),
  )
  api.put('/node/settings', async (c) => {
    const orders = await c.req.json<NodeOrders>()
    db.writeSetting('name', orders.name)
    db.writeSetting('contact', Date.now())
    db.writeSetting('address', orders.address)
    db.writeSetting('news', orders.news ?? true)
    if ((orders.pictures ?? true) !== panel.pictures.on()) await panel.pictures.turn(orders.pictures)
    if (orders.curseforge !== (db.readSetting<string>('curseforge') ?? '')) {
      db.writeSetting('curseforge', orders.curseforge)
      panel.web.forget()
    }
    panel.speak(orders.language)
    panel.notify.replace(orders.hooks as StoredHook[])
    panel.courier.use(orders.depot as Place | null)
    return c.json({ ok: true })
  })
  api.post('/node/overview', async (c) => {
    const { servers: ids } = await c.req.json<{ servers: string[] }>()
    return c.json({ events: panel.history.recent(ids), visitors: panel.history.visitors(ids) })
  })

  api.get('/node/pack/:id/:sha1', async (c) => {
    const path = await panel.resources.file(c.req.param('id'), c.req.param('sha1'))
    if (!path) throw missing(m`Dieses Paket`)
    c.header('content-length', String((await stat(path)).size))
    return c.body(Readable.toWeb(createReadStream(path)) as ReadableStream)
  })
  api.get('/node/bundle/:id', async (c) => {
    const { size, body: parts } = await panel.bundles.pack(c.req.param('id'))
    c.header(SIZE, String(size))
    return c.body(Readable.toWeb(Readable.from(parts, { objectMode: false, highWaterMark: 1024 * 1024 })) as ReadableStream)
  })
  api.put('/node/bundle', async (c) => {
    if (!c.req.raw.body) throw missing(m`Diesen Server`)
    return c.json({ id: await panel.bundles.unpack(Readable.fromWeb(c.req.raw.body as NodeReadable)) }, 201)
  })

  api.put('/node/behind/:id', async (c) =>
    c.json(await panel.networks.behind(c.req.param('id'), await c.req.json<{ proxy: string; secret: string } | null>())),
  )

  api.post('/node/drive/:id/:act', async (c) => {
    const act = DRIVE_ACTS.find((name) => name === c.req.param('act'))
    if (!act) throw missing(m`Diese Adresse`)
    const drive = panel.drives.on(c.req.param('id'))
    const values = JSON.parse(c.req.query('values') ?? '[]') as never[]
    if (act === 'write') await drive.write(...(values as unknown as [string, number]), Buffer.from(await c.req.arrayBuffer()))
    else if (act === 'read')
      return c.body((await drive.read(...(values as unknown as [string, number, number]))) as never, 200, {
        'content-type': 'application/octet-stream',
      })
    else return c.json(((await (drive[act] as (...values: never[]) => Promise<unknown>)(...values)) ?? null) as never)
    return c.json(null)
  })

  api.get('/host', async (c) => c.json({ ...(await hostHere()), port: servers.nextPort() }))
  api.post('/uploads', async (c) => c.json({ id: await panel.files.keepUpload(c.req.query('name') ?? '', c.req.raw.body) }, 201))
  api.delete('/jobs/:job', (c) => {
    if (!jobs.find(c.req.param('job'))) throw missing(m`Diesen Vorgang`)
    jobs.cancel(c.req.param('job'))
    return c.json({ ok: true })
  })
  api.get('/servers', (c) => c.json(kit.visible(c.get('who'))))
  api.post('/servers', async (c) => {
    const unit = panel.creator.create(await body(c, input.newServerInput))
    live.changed('servers')
    return c.json({ id: unit.stored.id }, 201)
  })
  api.route('/servers/:id', serverRoutes(panel, kit))
  api.all('*', (c) => c.json(failure(m`Diese Adresse gibt es nicht`), 404))
  app.route('/api', api)
  return app
}
