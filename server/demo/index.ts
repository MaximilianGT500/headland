import { mkdtemp, rm } from 'node:fs/promises'
import type { Server } from 'node:https'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import type { Hono } from 'hono'
import { WebSocketServer } from 'ws'
import { readConfig } from '../config.ts'
import type { Env } from '../kit.ts'
import { createNodeApp } from '../nodeapi.ts'
import { createPanel, type Panel } from '../panel.ts'
import { serverWire } from '../wire.ts'
import { demoBrain } from './brain.ts'
import { startDocker } from './docker.ts'
import { createLife } from './life.ts'
import { seedDemo } from './seed.ts'
import { createServices } from './services.ts'

export type Demo = Awaited<ReturnType<typeof createDemo>>

export async function createDemo() {
  const folder = await mkdtemp(join(tmpdir(), 'headland-demo-'))
  const services = await createServices({ weight: 30, brain: demoBrain, everyone: true })
  services.minds.pause = 18
  globalThis.fetch = services.fetch
  const me = `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`
  const life = createLife()
  const machine = async (name: string) => {
    const docker = await startDocker(join(folder, `${name}.sock`), { play: life })
    const data = join(folder, name)
    return {
      env: { DATA_DIR: data, DATA_HOST_DIR: data, DOCKER_HOST: `unix://${join(folder, `${name}.sock`)}`, RUN_AS: me, DEMO: '1' },
      close: docker.close,
    }
  }
  const main = await machine('daten')
  const cellar = await machine('keller')
  let far: { panel: Panel; server: Server } | null = null

  const node = {
    address: '127.0.0.1',
    port: 0,
    async join(secret: string) {
      const panel = createPanel(readConfig({ ...cellar.env, NODE_KEY: secret, PORT_RANGE: '26565-26664' }))
      await panel.open()
      const server = serve({
        fetch: createNodeApp(panel).fetch,
        port: node.port,
        hostname: node.address,
        createServer,
        serverOptions: serverWire(secret),
        websocket: { server: new WebSocketServer({ noServer: true }) },
      }) as Server
      far = { panel, server }
      return panel
    },
  }

  return {
    env: main.env,
    async begin(panel: Panel, app: Hono<Env>) {
      const probe = createServer().listen(0, node.address)
      await new Promise((done) => probe.once('listening', done))
      node.port = (probe.address() as AddressInfo).port
      await new Promise((done) => probe.close(done))
      await seedDemo(panel, app, node, services.discord)
    },
    async close() {
      await far?.panel.close().catch(() => undefined)
      far?.server.closeAllConnections()
      far?.server.close()
      life.close()
      await services.discord.close()
      await main.close()
      await cellar.close()
      await rm(folder, { recursive: true, force: true })
    },
  }
}
