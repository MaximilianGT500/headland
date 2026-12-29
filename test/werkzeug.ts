import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import type { Server } from 'node:http'
import { createServer } from 'node:https'
import { createServer as createProbe, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { WebSocketServer } from 'ws'
import { createApp } from '../server/app.ts'
import { readConfig } from '../server/config.ts'
import { createNodeApp } from '../server/nodeapi.ts'
import { createPanel } from '../server/panel.ts'
import { serverWire } from '../server/wire.ts'
import { createSpeech } from '../shared/speech.ts'
import type { ErrorBody, Job, NewServer, ServerDetail, ServerState } from '../shared/types.ts'
import { createServices } from '../server/demo/services.ts'
import { startDocker } from '../server/demo/docker.ts'
import { accepts } from './testserver/richter.ts'

export const { say: german } = createSpeech('de')
export const PASSWORD = 'geheim-genug-1'
export const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

export async function until<T>(
  look: () => T | null | undefined | false | Promise<T | null | undefined | false>,
  what: string,
  ms = 5000,
): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const found = await look()
    if (found) return found
    if (Date.now() > end) throw new Error(`${what} kam nicht`)
    await sleep(10)
  }
}

export const freePort = () =>
  new Promise<number>((done) => {
    const probe = createProbe().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => done(port))
    })
  })

export async function emptyFolder() {
  const path = await mkdtemp(join(tmpdir(), 'headland-test-'))
  return { path, remove: () => rm(path, { recursive: true, force: true }) }
}

export async function openBench(env: Record<string, string> = {}, images?: string[]) {
  const folder = await emptyFolder()
  const docker = await startDocker(join(folder.path, 'docker.sock'), { judge: accepts, ...(images ? { images } : {}) })
  const services = await createServices()
  const realFetch = globalThis.fetch
  globalThis.fetch = services.fetch
  const config = readConfig({
    DATA_DIR: join(folder.path, 'data'),
    DATA_HOST_DIR: join(folder.path, 'data'),
    DOCKER_HOST: `unix://${join(folder.path, 'docker.sock')}`,
    RUN_AS: `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
    ...env,
  })
  const appFor = () => (config.nodeKey ? createNodeApp(panel) : createApp(panel, join(folder.path, 'keine-oberflaeche')))
  let panel = createPanel(config)
  let app = appFor()
  await panel.open()

  const visitor = (headers: Record<string, string> = {}) => {
    let cookie = ''
    const raw = async (method: string, path: string, body?: unknown) => {
      const response = await app.request(`/api/${path}`, {
        method,
        headers: { ...headers, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      const set = response.headers.get('set-cookie')
      if (set) cookie = set.split(';')[0]!
      return response
    }
    const upload = async <T>(method: string, path: string, data: Buffer | string): Promise<T> => {
      const response = await app.request(`/api/${path}`, { method, headers: { ...headers, cookie }, body: new Blob([data as never]) })
      const answer = (await response.json()) as T & ErrorBody
      if (!response.ok) throw Object.assign(new Error(answer.error), { status: response.status })
      return answer
    }
    const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
      const response = await raw(method, path, body)
      const answer = (await response.json()) as T & ErrorBody
      if (!response.ok) throw Object.assign(new Error(answer.error), { status: response.status, fields: answer.fields ?? {} })
      return answer
    }
    return {
      cookie: () => cookie,
      raw,
      call,
      upload,
      get: <T>(path: string) => call<T>('GET', path),
      post: <T>(path: string, body?: unknown) => call<T>('POST', path, body ?? {}),
    }
  }

  const emi = visitor()
  if (!config.nodeKey) await emi.post('setup', { code: panel.auth.setupCode(), name: 'Emi', password: PASSWORD })

  const finished = async (started: { job: Job }) => {
    const job = await until(() => {
      const found = panel.jobs.find(started.job.id)
      return found && found.state !== 'running' && found
    }, german(started.job.title))
    if (job.state === 'failed') throw new Error(german(job.error ?? 'gescheitert'))
    return job
  }
  const reach = (server: string, ...states: ServerState[]) =>
    until(async () => {
      const detail = await emi.get<ServerDetail>(`servers/${server}`)
      return states.includes(detail.state) && detail
    }, states.join(' oder '))
  const make = async (wish: Partial<NewServer> = {}) => {
    const { id } = await emi.post<{ id: string }>('servers', {
      name: 'Survival',
      software: 'paper',
      version: '26.4.1',
      memory: 2048,
      port: panel.servers.freePort(),
      eula: true,
      start: false,
      whitelist: false,
      ...wish,
    })
    await reach(id, 'stopped', 'broken', 'running')
    await until(async () => (await emi.get<ServerDetail>(`servers/${id}`)).task === null, 'das Ende der Einrichtung')
    return id
  }

  return {
    get panel() {
      return panel
    },
    get app() {
      return app
    },
    config,
    docker,
    services,
    emi,
    visitor,
    finished,
    reach,
    make,
    folderOf: (server: string) => join(config.folders.servers, server),
    async listen(port = 0) {
      const server = serve({
        fetch: app.fetch,
        port,
        ...(config.nodeKey ? { createServer, serverOptions: serverWire(config.nodeKey) } : {}),
        hostname: '127.0.0.1',
        websocket: { server: new WebSocketServer({ noServer: true }) },
      }) as Server
      const sockets = new Set<Socket>()
      server.on('connection', (socket: Socket) => sockets.add(socket))
      await once(server, 'listening')
      const { port: taken } = server.address() as AddressInfo
      return {
        port: taken,
        address: `127.0.0.1:${taken}`,
        close: () => {
          for (const socket of sockets) socket.destroy()
          return new Promise<void>((done) => void server.close(() => done()))
        },
      }
    },
    async restart() {
      await panel.close()
      panel = createPanel(config)
      app = appFor()
      await panel.open()
    },
    async close() {
      await panel.close()
      if (process.env.ABGELEHNT) for (const line of new Set(docker.refused)) console.log(`ABGELEHNT ${line}`)
      globalThis.fetch = realFetch
      await services.discord.close()
      await docker.close()
      await folder.remove()
    },
  }
}

export type Bench = Awaited<ReturnType<typeof openBench>>
