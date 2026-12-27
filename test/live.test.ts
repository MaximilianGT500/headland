import assert from 'node:assert/strict'
import { once } from 'node:events'
import { after, before, test } from 'node:test'
import { WebSocket } from 'ws'
import type { ConsoleLine, Job, Server, User } from '../shared/types.ts'
import { openBench, PASSWORD, sleep, until, type Bench } from './werkzeug.ts'

interface Frame {
  ch: string
  d?: unknown[]
  first?: unknown[]
}

let bench: Bench
let door: Awaited<ReturnType<Bench['listen']>>
let survival = ''
let creative = ''
before(async () => {
  bench = await openBench()
  survival = await bench.make()
  creative = await bench.make({ name: 'Kreativ' })
  door = await bench.listen()
})
after(async () => {
  await door.close()
  await bench.close()
})

const connect = async (headers: Record<string, string>) => {
  const socket = new WebSocket(`ws://${door.address}/api/live`, { headers })
  const frames: Frame[] = []
  socket.on('message', (data) => frames.push(JSON.parse(String(data)) as Frame))
  await Promise.race([
    once(socket, 'open'),
    once(socket, 'unexpected-response').then(([, response]) => {
      throw new Error(String((response as { statusCode: number }).statusCode))
    }),
  ])
  return {
    socket,
    frames,
    send: (call: object) => socket.send(JSON.stringify(call)),
    items: <T>(channel: string) => frames.filter(({ ch, d }) => ch === channel && d).flatMap(({ d }) => d as T[]),
  }
}
const start = async (id: string) => {
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
}
const stop = async (id: string) => {
  await bench.emi.post(`servers/${id}/power`, { action: 'stop' })
  await bench.reach(id, 'stopped')
}

test('ohne Anmeldung und von fremden Seiten kommt keine Verbindung zustande', async () => {
  await assert.rejects(connect({}), /401/)
  await assert.rejects(connect({ cookie: bench.emi.cookie(), origin: 'https://fremd.example' }), /403/)
})

test('die Konsole kommt gebündelt an, mit dem Verlauf zuerst', async () => {
  await start(survival)
  const emi = await connect({ cookie: bench.emi.cookie() })
  emi.send({ sub: `console:${survival}` })
  const first = await until(() => emi.frames.find((frame) => frame.first), 'der Verlauf')
  assert.ok((first.first as ConsoleLine[]).some(({ text }) => text.includes('Done')))
  for (let line = 0; line < 200; line++) bench.panel.servers.send(survival, `testline Zeile ${line}`)
  await until(() => emi.items<ConsoleLine>(`console:${survival}`).length >= 200, 'alle Zeilen')
  const lines = emi.items<ConsoleLine>(`console:${survival}`)
  assert.deepEqual(
    lines.map(({ seq }) => seq),
    lines.map((_, index) => lines[0]!.seq + index),
  )
  assert.ok(emi.frames.length < 60, `${emi.frames.length} Pakete`)
  emi.send({ unsub: `console:${survival}` })
  await sleep(60)
  const before = emi.frames.length
  bench.panel.servers.send(survival, 'testline Niemand schaut zu')
  await sleep(120)
  assert.equal(emi.frames.length, before)
  emi.socket.close()
  await stop(survival)
})

test('jeder sieht live nur, was zu seinen Servern gehört', async () => {
  await bench.emi.post('users', { name: 'Mia', password: PASSWORD, admin: false, servers: [{ id: survival, level: 'view' }] })
  const visitor = bench.visitor()
  await visitor.post('session', { name: 'Mia', password: PASSWORD })
  const mia = await connect({ cookie: visitor.cookie() })
  for (const channel of [`console:${survival}`, `server:${creative}`, `server:${survival}`, 'jobs', 'changed']) mia.send({ sub: channel })
  await until(() => mia.frames.some(({ ch }) => ch === 'jobs'), 'die erste Antwort')
  await start(creative)
  await start(survival)
  await bench.finished(await bench.emi.post<{ job: Job }>(`servers/${creative}/backups`, { note: '' }))
  await until(() => mia.items<Server>(`server:${survival}`).some(({ state }) => state === 'running'), 'der Zustand')
  await sleep(100)
  assert.deepEqual(
    [...new Set(mia.frames.map(({ ch }) => ch))].filter((channel) => /console|kreativ/.test(channel) || channel.includes(creative)),
    [],
  )
  assert.deepEqual(mia.items('jobs'), [])
  assert.ok(!mia.items<string>('changed').some((area) => area.includes(creative)))

  const closed = once(mia.socket, 'close')
  const { id } = (await bench.emi.get<User[]>('users')).find(({ name }) => name === 'Mia')!
  await bench.emi.call('PUT', `users/${id}`, { admin: false, servers: [] })
  assert.equal((await closed)[0], 4001)
  await stop(creative)
  await stop(survival)
})

test('Unsinn auf der Leitung stört niemanden', async () => {
  const emi = await connect({ cookie: bench.emi.cookie() })
  emi.socket.send('kein JSON')
  emi.send({ sub: 5 })
  emi.send({ sub: 'x'.repeat(500) })
  emi.send({ unsub: 'nie abonniert' })
  emi.send({ sub: 'jobs' })
  await until(() => emi.frames.some(({ ch }) => ch === 'jobs'), 'die Antwort')
  emi.socket.close()
})
