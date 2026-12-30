import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { resolve } from 'node:path'
import type { Hono } from 'hono'
import type { GateKey, GateState, KeyView } from '../shared/gate.ts'
import type { Bell } from '../shared/news.ts'
import type { StockFind, StockState } from '../shared/stock.ts'
import type {
  BackupsState,
  Brakes,
  ContentState,
  Hits,
  MapInfo,
  NodeInfo,
  Overview,
  PicturesState,
  PlayersState,
  Sample,
  Server,
} from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { readConfig } from '../server/config.ts'
import { createDemo, type Demo } from '../server/demo/index.ts'
import type { Env } from '../server/kit.ts'
import { createPanel, type Panel } from '../server/panel.ts'

const realFetch = globalThis.fetch
let demo: Demo
let panel: Panel
let app: Hono<Env>

const ask = async <T>(path: string): Promise<T> => {
  const response = await app.request(`/api/${path}`)
  const body = (await response.json()) as T
  assert.equal(response.status, 200, `${path}: ${JSON.stringify(body).slice(0, 200)}`)
  return body
}
const named = async (name: string) => (await ask<Server[]>('servers')).find((server) => server.name === name)!

before(async () => {
  demo = await createDemo()
  panel = createPanel(readConfig(demo.env))
  app = createApp(panel, resolve('fehlt'))
  await panel.open()
  await demo.begin(panel, app)
})

after(async () => {
  await panel.close()
  await demo.close()
  globalThis.fetch = realFetch
})

test('Die Demo öffnet sich ohne Anmeldung und zeigt laufende Server auf zwei Rechnern', async () => {
  const { me } = await ask<{ me: { name: string } }>('session')
  assert.equal(me.name, 'Emi')
  const { servers, events, days } = await ask<Overview>('overview')
  assert.equal(servers.filter(({ state }) => state === 'running').length, 4)
  assert.equal(new Set(servers.map(({ node }) => node?.name)).size, 2)
  assert.ok(events.length > 0)
  assert.ok(days.some(({ players }) => players > 0))
  assert.ok((await ask<NodeInfo[]>('nodes')).every(({ up }) => up))
})

test('Jede Seite eines Servers hat Beispieldaten', async () => {
  const { id, online, startedAt } = await named('Survival')
  assert.deepEqual(online.toSorted(), ['Emi', 'Lea', 'Mia'])
  assert.ok(Date.now() - startedAt! > 3_600_000)
  assert.equal((await ask<PlayersState>(`servers/${id}/players`)).players.length, 10)
  assert.equal((await ask<ContentState>(`servers/${id}/content`)).files.length, 4)
  assert.equal((await ask<BackupsState>(`servers/${id}/backups`)).backups.length, 5)
  assert.equal((await ask<unknown[]>(`servers/${id}/tasks`)).length, 3)
  assert.equal((await ask<{ databases: unknown[] }>(`servers/${id}/databases`)).databases.length, 2)
  const map = await ask<MapInfo>(`servers/${id}/map`)
  assert.equal(map.dimensions.length, 3)
  const samples = await ask<Sample[]>(`servers/${id}/history?minutes=60`)
  assert.equal(samples.at(-1)!.players, 3)
  assert.equal(await ask<Brakes | null>(`servers/${id}/brakes`), null)
})

test('Whitelist, Schlüssel, Glocke und Bilder sind gefüllt', async () => {
  const { id } = await named('Survival')
  const { guests, knocks, on, waiting } = await ask<GateState>(`servers/${id}/gate`)
  assert.equal(on, true)
  assert.equal(guests.length, 10)
  assert.deepEqual([knocks.length, waiting.length], [2, 1])
  assert.deepEqual(
    guests
      .filter(({ online }) => online)
      .map(({ name }) => name)
      .sort(),
    ['Emi', 'Lea', 'Mia'],
  )
  const keys = await ask<GateKey[]>(`servers/${id}/keys`)
  assert.equal(keys.length, 4)
  const view = await ask<KeyView>('doors/hafen-2026')
  assert.deepEqual([view.by, view.left, view.doors.map(({ name }) => name)], ['Emi', 8, ['Survival']])
  const bell = await ask<Bell>('account/bell')
  assert.equal(bell.unread, 3)
  assert.ok(bell.items.some(({ event, done }) => event === 'request' && done === null))
  let pictures = await ask<PicturesState>('pictures')
  while (pictures.busy) {
    await new Promise((done) => setTimeout(done, 100))
    pictures = await ask<PicturesState>('pictures')
  }
  const picture = await app.request(`/api/pictures/${pictures.stamp}/diamond_sword.png`)
  assert.equal(picture.status, 200)
  assert.equal(picture.headers.get('content-type'), 'image/png')
})

test('In der Demo lässt sich zählen, was in den Kisten liegt', async () => {
  const { id } = await named('Survival')
  assert.equal((await ask<StockState>(`servers/${id}/stock`)).at, null)
  const started = await app.request(`/api/servers/${id}/stock`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  assert.ok(started.ok, await started.text())
  let stock = await ask<StockState>(`servers/${id}/stock`)
  for (let tries = 0; stock.at === null && tries < 300; tries++) {
    await new Promise((done) => setTimeout(done, 100))
    stock = await ask<StockState>(`servers/${id}/stock`)
  }
  const diamonds = stock.lines.find((line) => line.id === 'diamond')!
  const { count, places } = await ask<StockFind>(`servers/${id}/stock/places?item=diamond`)
  assert.equal(count, diamonds.count)
  assert.equal(
    places.reduce((sum, place) => sum + place.count, 0),
    count,
  )
})

test('Der Markt der Demo kommt ohne Netz aus', async () => {
  const { hits } = await ask<Hits>('market?kind=plugin&source=modrinth')
  assert.ok(hits.length >= 5)
  assert.equal((await ask<Hits>('market?kind=modpack&source=modrinth')).hits.length, 6)
})
