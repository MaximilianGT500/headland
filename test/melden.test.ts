import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { PanelSettings, PublicServer, ServerDetail, ServerSettings } from '../shared/types.ts'
import { openBench, until, type Bench } from './werkzeug.ts'

let bench: Bench
let id = ''
before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Rathaus' })
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  await bench.emi.post(`servers/${id}/command`, { text: 'testjoin Emi' })
  await until(async () => (await bench.reach(id, 'running')).online.length === 1, 'Emi')
})
after(() => bench.close())

const hook = { events: ['chat'], servers: [], board: false }
const add = (wish: object) => bench.emi.post<{ id: string }>('settings/hooks', { ...hook, name: 'Kanal', ...wish })
const change = async (patch: Partial<ServerSettings>) => {
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await bench.emi.call('PUT', `servers/${id}`, { ...settings, ...patch })
}
const sent = (host: string) => bench.services.received.filter(({ url }) => url.includes(host))

test('Telegram, Slack und ntfy bekommen Nachrichten in ihrer Form', async () => {
  await assert.rejects(add({ kind: 'telegram', target: 'mein Kanal', token: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ' }), /Chat-ID/)
  await assert.rejects(add({ kind: 'telegram', target: '-1001234567890' }), /Bot-Token/)
  await assert.rejects(add({ kind: 'ntfy', target: 'https://ntfy.sh/' }), /sieht so aus/)
  await assert.rejects(add({ kind: 'slack', target: 'https://fremd.example/x' }), /hooks\.slack\.com/)
  await assert.rejects(add({ kind: 'json', target: 'https://melder.example.com/x', events: [] }), /mindestens ein Ereignis/)
  await add({ kind: 'telegram', target: '-1001234567890', token: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ' })
  await add({ kind: 'slack', target: 'https://hooks.slack.com/services/T0/B0/geheimes-ende' })
  await add({ kind: 'ntfy', target: 'https://ntfy.sh/headland-test', token: 'tk_geheim' })
  await bench.emi.post(`servers/${id}/command`, { text: 'testline <Emi> Eins < zwei & drei' })
  await bench.emi.post(`servers/${id}/command`, { text: 'testline <Emi> Noch etwas' })
  await until(() => sent('telegram').length > 0 && sent('slack').length > 0 && sent('ntfy').length > 0, 'die Nachrichten')
  await bench.panel.notify.settled()
  assert.equal(sent('telegram')[0]!.body.text, '<b>Rathaus: Emi</b>\nEins &lt; zwei &amp; drei\n<b>Rathaus: Emi</b>\nNoch etwas')
  assert.equal((sent('slack')[0]!.body.blocks as unknown[]).length, 2)
  assert.equal(sent('ntfy')[0]!.body.topic, 'headland-test')
  assert.equal(sent('ntfy')[0]!.headers.authorization, 'Bearer tk_geheim')
  const { hooks } = await bench.emi.get<PanelSettings>('settings')
  assert.ok(!JSON.stringify(hooks).includes('geheimes'))
  assert.deepEqual(
    hooks.map(({ lastError }) => lastError),
    [null, null, null],
  )
})

test('die Statusnachricht in Discord wird bearbeitet, nicht wiederholt', async () => {
  await add({ kind: 'discord', target: 'https://discord.com/api/webhooks/7/abc', board: true, events: [] })
  await bench.panel.board!.tick()
  const [post] = bench.services.posts
  const fieldOf = () => (post!.body.embeds as { fields: { name: string; value: string }[] }[])[0]!.fields[0]!
  assert.match(fieldOf().name, /^Rathaus \(Paper 26\.4\.1\)$/)
  assert.equal(fieldOf().value, 'Läuft, 1 von 20 online\nEmi')
  const calls = bench.services.calls.length
  await bench.panel.board!.tick()
  assert.equal(bench.services.calls.length, calls)
  await bench.emi.post(`servers/${id}/command`, { text: 'testleave Emi' })
  await until(async () => (await bench.reach(id, 'running')).online.length === 0, 'Abschied')
  await bench.panel.board!.tick()
  assert.equal(bench.services.posts.length, 1)
  assert.equal(fieldOf().value, 'Läuft, 0 von 20 online')
  bench.services.posts.length = 0
  await bench.emi.post(`servers/${id}/command`, { text: 'testjoin Emi' })
  await until(async () => (await bench.reach(id, 'running')).online.length === 1, 'Emi')
  await bench.panel.board!.tick()
  assert.equal(bench.services.posts.length, 1)
})

test('die öffentliche Statusseite zeigt nur, was freigegeben ist', async () => {
  const guest = bench.visitor()
  assert.deepEqual(await guest.get('status'), [])
  await assert.rejects(guest.get(`status/${id}.svg`), { status: 404 })
  await bench.emi.call('PUT', 'settings', { address: 'mc.example.com' })
  await change({ listed: 'count' })
  const [shown] = await guest.get<PublicServer[]>('status')
  assert.deepEqual([shown!.name, shown!.online, shown!.players, shown!.address], ['Rathaus', 1, null, 'mc.example.com'])
  await change({ listed: 'names' })
  assert.deepEqual((await guest.get<PublicServer[]>('status'))[0]!.players, ['Emi'])
  const badge = await guest.raw('GET', `status/${id}.svg`)
  assert.match(badge.headers.get('content-type')!, /svg/)
  assert.match(await badge.text(), /1 von 20 online/)
})

test('Prometheus liest die Messwerte mit einem API-Schlüssel', async () => {
  await assert.rejects(bench.visitor().get('metrics'), { status: 401 })
  const { secret } = await bench.emi.post<{ secret: string }>('account/keys', {
    name: 'Prometheus',
    level: 'manage',
    server: null,
    days: 0,
  })
  const text = await (await bench.visitor({ authorization: `Bearer ${secret}` }).raw('GET', 'metrics')).text()
  assert.match(text, /^headland_server_up\{server="[a-z0-9]{8}",name="Rathaus",software="paper",version="26\.4\.1",node=""\} 1$/m)
  assert.match(text, /^headland_server_players\{.*\} 1$/m)
  assert.match(text, /^# TYPE headland_host_memory_bytes gauge$/m)
})
