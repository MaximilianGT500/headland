import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { idOf } from '../server/demo/people.ts'
import { agentOf } from '../shared/agent.ts'
import { type Bell, BELL_USUAL, isQuiet, placeOfNews } from '../shared/news.ts'
import { NO_PAGE } from '../shared/meeting.ts'
import { NOTIFY_EVENT, type ServerDetail } from '../shared/types.ts'
import { openBench, PASSWORD, until, type Bench } from './werkzeug.ts'

const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0'
const PHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'
let bench: Bench
let id = ''
before(async () => {
  bench = await openBench()
  id = await bench.make({ name: 'Survival', port: 25_565, whitelist: true })
})
after(() => bench.close())

const bell = (who = bench.emi, query = '') => who.get<Bell>(`account/bell${query}`)
const titles = async (who = bench.emi) => (await bell(who)).items.map(({ title }) => title)
const choose = (patch: object, who = bench.emi) =>
  who.call('PUT', 'account/bell', { events: BELL_USUAL, servers: [], toasts: true, ...patch })

test('Ruhezeit geht auch über Mitternacht, und Geräte bekommen Namen', () => {
  assert.deepEqual(
    [21, 22, 3, 7, 8].map((hour) => isQuiet({ from: 22, to: 8 }, hour)),
    [false, true, true, true, false],
  )
  assert.equal(isQuiet({ from: 9, to: 17 }, 12), true)
  assert.equal(isQuiet({ from: 9, to: 9 }, 9), false)
  assert.equal(isQuiet(null, 3), false)
  assert.deepEqual(agentOf(FIREFOX), { browser: 'Firefox', system: 'Windows' })
  assert.deepEqual(agentOf(PHONE), { browser: 'Safari', system: 'iPhone' })
  assert.equal(placeOfNews('knock', 'abcdefgh'), '/server/abcdefgh/whitelist')
  assert.equal(placeOfNews('login', null), '/konto')
})

test('ein Absturz landet in der Glocke und wird gelesen', async () => {
  assert.deepEqual((await bell()).items, [])
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  bench.panel.servers.send(id, 'testcrash')
  await until(async () => (await titles()).includes('Survival ist abgestürzt'), 'der Absturz')
  const { unread, items } = await bell()
  assert.equal(unread, 1, 'Start und Stopp stehen nicht in der Auswahl')
  assert.deepEqual([items[0]?.event, items[0]?.server?.id], ['crash', id])
  await bench.emi.post('account/bell/seen')
  assert.equal((await bell()).unread, 0)
  await choose({ events: ['start'] })
  assert.deepEqual(await titles(), ['Survival läuft'])
  await choose({})
  await bench.reach(id, 'running', 'crashed', 'starting')
})

test('eine Anfrage lässt sich in der Glocke beantworten', async () => {
  const { settings } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  await bench.emi.call('PUT', `servers/${id}`, { ...settings, page: { ...NO_PAGE, on: true, slug: 'survival', requests: true } })
  await bench.visitor().post('public/survival/requests', { name: 'Mia', text: 'Ich baue gern' })
  const [item] = (await bell()).items
  assert.deepEqual([item?.event, item?.title, item?.done], ['request', 'Mia möchte mitspielen', null])
  await bench.emi.post(`servers/${id}/meeting/requests/${item!.ref}`, { yes: true })
  assert.equal((await bell()).items[0]?.done, 'yes')
})

test('Anklopfen lässt sich mit einem Klick erlauben', async () => {
  await bench.reach(id, 'running')
  bench.panel.servers.send(id, 'testrefuse Emily')
  await until(async () => (await bell()).items[0]?.event === 'knock', 'das Anklopfen')
  const [item] = (await bell()).items
  await bench.emi.post(`servers/${id}/gate/guests`, { names: [item!.ref], how: 'knock' })
  assert.equal((await bell()).items[0]?.done, 'yes')
})

test('jeder sieht nur, was ihn angeht', async () => {
  const servers = [{ id, level: 'view', areas: [] }]
  const { code } = await bench.emi.post<{ code: string }>('users/invites', { admin: false, servers, days: 7 })
  const mia = bench.visitor({ 'user-agent': FIREFOX })
  await mia.post('invites/accept', { code, name: 'Mia', password: PASSWORD })
  const seen = await bell(mia)
  assert.equal(seen.unread, 0, 'Altes ist beim ersten Mal schon gelesen')
  assert.ok(seen.items.every(({ event }) => event !== 'request' && event !== 'knock'))
  bench.panel.servers.send(id, 'testrefuse Lea')
  await until(async () => (await titles()).includes('Lea wollte auf Survival'), 'das Anklopfen')
  assert.ok(!(await titles(mia)).includes('Lea wollte auf Survival'))

  const phone = bench.visitor({ 'user-agent': PHONE })
  await phone.post('session', { name: 'Mia', password: PASSWORD })
  const [login] = (await bell(mia)).items
  assert.equal(login?.title, 'Mia hat sich von einem neuen Gerät angemeldet')
  assert.match(login!.text, /Safari, iPhone/)
  assert.ok((await titles()).includes('Mia hat sich von einem neuen Gerät angemeldet'), 'die Verwaltung sieht es auch')
  const again = bench.visitor({ 'user-agent': PHONE })
  await again.post('session', { name: 'Mia', password: PASSWORD })
  assert.equal((await bell(mia)).items.filter(({ event }) => event === 'login').length, 1)

  const thief = bench.visitor()
  for (let round = 0; round < 5; round++) await thief.post('session', { name: 'Mia', password: 'falsch-falsch' }).catch(() => undefined)
  assert.ok((await titles()).includes('Viele falsche Passwörter für Mia'))
  assert.ok(!(await titles(mia)).includes('Viele falsche Passwörter für Mia'))
  await choose({ servers: ['aaaaaaaa'] })
  assert.ok((await bell()).items.every(({ server }) => server === null))
  await choose({})
})

test('wer zum ersten Mal da ist, wird einmal gemeldet', async () => {
  bench.panel.servers.send(id, 'testjoin Lea')
  await until(async () => (await titles()).includes('Lea ist zum ersten Mal da'), 'das erste Mal')
  bench.panel.servers.send(id, 'testleave Lea')
  await until(async () => (await bench.emi.get<ServerDetail>(`servers/${id}`)).online.length === 0, 'das Gehen')
  bench.panel.servers.send(id, 'testjoin Lea')
  await until(async () => (await bench.emi.get<ServerDetail>(`servers/${id}`)).online.length === 1, 'die Rückkehr')
  assert.equal((await titles()).filter((title) => title === 'Lea ist zum ersten Mal da').length, 1)
})

test('eine gescheiterte Aufgabe meldet sich, aber nicht jedes Mal', async () => {
  const other = await bench.make({ name: 'Leer', port: 25_580 })
  const task = await bench.emi.post<{ id: string }>(`servers/${other}/tasks`, {
    name: 'Gruß',
    on: true,
    trigger: { kind: 'cron', cron: '0 4 * * *' },
    steps: [{ kind: 'say', text: 'Hallo' }],
  })
  for (let round = 0; round < 2; round++) {
    await bench.emi.post(`servers/${other}/tasks/${task.id}/run`)
    await until(async () => (await titles()).includes('Aufgabe „Gruß“ ist gescheitert'), 'die Aufgabe')
  }
  assert.equal((await titles()).filter((title) => title.startsWith('Aufgabe')).length, 1)
})

test('neue Updates melden sich einmal', async () => {
  const { content } = bench.panel
  const before = content.checkUpdates
  let count = 2
  content.checkUpdates = () => Promise.resolve(count)
  await bench.panel.updates.round()
  await bench.panel.updates.round()
  assert.equal((await titles()).filter((title) => /Updates? für Survival/.test(title)).length, 1)
  assert.ok((await titles()).includes('2 Updates für Survival'))
  count = 0
  await bench.panel.updates.round()
  count = 1
  await bench.panel.updates.round()
  assert.ok((await titles()).includes('1 Update für Survival'))
  content.checkUpdates = before
})

test('jedes Ereignis hat einen Namen und eine Seite', () => {
  for (const event of Object.keys(NOTIFY_EVENT)) assert.match(placeOfNews(event as never, 'abcdefgh'), /^\/server\/abcdefgh/)
})

test('auf Wunsch meldet sich die Glocke, wenn eine bestimmte Person kommt', async () => {
  await bench.reach(id, 'running')
  const uuid = idOf('Lea')
  const others = await titles()
  await choose({ events: ['crash'], people: [{ uuid, name: 'Lea' }] })
  assert.deepEqual((await bell()).people, [{ uuid, name: 'Lea' }])
  bench.panel.servers.send(id, 'testjoin Emi')
  bench.panel.servers.send(id, 'testjoin Lea')
  await until(async () => (await titles()).includes('Lea ist da'), 'Lea')
  assert.ok(!(await titles()).includes('Emi ist da'), others.join(', '))
  await assert.rejects(choose({ people: [{ uuid: 'x', name: 'Lea' }] }))
  await choose({})
  assert.ok(!(await titles()).includes('Lea ist da'))
})
