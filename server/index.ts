import { existsSync } from 'node:fs'
import { createServer } from 'node:https'
import { resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { WebSocketServer } from 'ws'
import { createApp } from './app.ts'
import { readConfig } from './config.ts'
import { ZodError } from 'zod'
import { inner, m, type Text } from '../shared/speech.ts'
import { reasonOf, textOf } from './errors.ts'
import { problemsOf } from './input.ts'
import { inOwn } from './speech.ts'
import { createNodeApp } from './nodeapi.ts'
import { stepDown } from './owner.ts'
import { createPanel } from './panel.ts'
import { serverWire } from './wire.ts'

const say = (text: Text) => console.log(inOwn(text))
const giveUp = (text: Text): never => {
  console.error(inOwn(text))
  process.exit(1)
}

const demo = process.argv.includes('--demo') ? await (await import('./demo/index.ts')).createDemo() : null
const { HOST, PORT, TZ } = process.env
const config = (() => {
  try {
    return readConfig(demo ? { HOST, PORT, TZ, ...demo.env } : process.env)
  } catch (error) {
    if (!(error instanceof ZodError)) throw error
    const [[name, problem] = ['', '']] = Object.entries(problemsOf(error))
    return giveUp(m`${name} stimmt nicht: ${inner(problem)}`)
  }
})()
stepDown(config)
const panel = createPanel(config)
const app = config.nodeKey ? createNodeApp(panel) : createApp(panel, resolve(import.meta.dirname, '../dist'))

const listen = () => {
  const server = serve(
    {
      fetch: app.fetch,
      port: config.port,
      hostname: config.host,
      websocket: { server: new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 }) },
      ...(config.nodeKey ? { createServer, serverOptions: serverWire(config.nodeKey) } : {}),
    },
    ({ port }) => {
      const at = String((existsSync('/.dockerenv') && process.env.APP_PORT) || port)
      if (config.nodeKey) return say(m`Headland ${config.version} läuft als Node auf Port ${at}`)
      say(m`Headland ${config.version} läuft auf Port ${at}`)
      if (demo) return say(m`Das ist die Demo. Alles darin ist erfunden und nach dem Beenden wieder weg.`)
      const code = panel.auth.setupCode()
      if (code) say(m`Zum Einrichten diese Seite öffnen: ${`http://localhost:${at}/einrichten?code=${code}`}`)
    },
  )
  server.on('error', (error: NodeJS.ErrnoException) =>
    giveUp(
      error.code === 'EADDRINUSE'
        ? m`Port ${String(config.port)} ist schon belegt. Beende das andere Programm oder nimm mit PORT einen anderen.`
        : textOf(error),
    ),
  )
  return server
}

let server: ReturnType<typeof listen> | null = null
if (demo) {
  say(m`Die Demo wird vorbereitet, das dauert ein paar Sekunden.`)
  await panel.open()
  await demo.begin(panel, app)
  server = listen()
} else {
  server = listen()
  panel.open().catch((error: unknown) => console.error('Docker:', reasonOf(error)))
}

let stopping = false
const stop = async () => {
  if (stopping) return
  stopping = true
  await panel.close().catch(() => undefined)
  await demo?.close().catch(() => undefined)
  if (!server) process.exit(0)
  server.close(() => process.exit(0))
  if ('closeAllConnections' in server) server.closeAllConnections()
  setTimeout(() => process.exit(0), 3000).unref()
}
process.on('SIGTERM', () => void stop())
process.on('SIGINT', () => void stop())
process.on('unhandledRejection', (error) => console.error('Unerwartet:', error))
