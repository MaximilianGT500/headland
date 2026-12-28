import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { LOADER, SHEET, themeSheet, withStyles } from '../scripts/themes.ts'
import { accentOn, type Brand, contrast, paletteOf, PLAIN_BRAND, THEME_IDS, THEMES } from '../shared/look.ts'
import type { AdminOverview, BoardNotice, HostPast, Login, Me, Server, ServerDetail, Session, User } from '../shared/types.ts'
import { pictureType } from '../server/brand.ts'
import { findChecks, type Situation } from '../server/checks.ts'
import { isNewer } from '../server/release.ts'
import { german, openBench, PASSWORD, type Bench } from './werkzeug.ts'

let bench: Bench
let survival = ''
let creative = ''
const refused = (status: number, message?: RegExp) => (error: Error & { status?: number }) => {
  assert.equal(error.status, status, error.message)
  if (message) assert.match(error.message, message)
  return true
}
const signIn = async (name: string) => {
  const guest = bench.visitor()
  await guest.post('session', { name, password: PASSWORD })
  return guest
}
const add = async (name: string, wish: object = {}) =>
  (await bench.emi.post<{ id: string }>('users', { name, password: PASSWORD, admin: false, servers: [], ...wish })).id

before(async () => {
  bench = await openBench()
  survival = await bench.make()
  creative = await bench.make({ name: 'Kreativ' })
})
after(() => bench.close())

test('einzelne Bereiche ergänzen eine Stufe', async () => {
  await add('Mia', { servers: [{ id: survival, level: 'view', areas: ['files', 'console'] }] })
  const mia = await signIn('Mia')
  await mia.get(`servers/${survival}/files`)
  await mia.get(`servers/${survival}/logs?q=x`)
  for (const path of ['backups', 'tasks', 'databases', 'properties'])
    await assert.rejects(mia.get(`servers/${survival}/${path}`), refused(403))
  await assert.rejects(mia.post(`servers/${survival}/power`, { action: 'start' }), refused(403))
  const [server] = await mia.get<Server[]>('servers')
  assert.deepEqual([server!.level, server!.areas], ['view', ['files', 'console']])
})

test('eine Rolle öffnet genau ihre Bereiche der Verwaltung', async () => {
  const { id: role } = await bench.emi.post<{ id: string }>('roles', { name: 'Helfer', rights: ['people'], every: 'moderate' })
  await add('Lea', { role })
  const lea = await signIn('Lea')
  assert.equal((await lea.get<Server[]>('servers')).length, 2)
  await lea.get('users')
  await lea.get('admin')
  for (const path of ['settings', 'audit', 'brand', 'nodes', 'board']) await assert.rejects(lea.get(path), refused(403))
  await assert.rejects(lea.post('roles', { name: 'Chef', rights: ['settings'], every: null }), refused(403))
  await assert.rejects(lea.call('DELETE', `servers/${survival}`), refused(403))
})

test('niemand vergibt mehr Rechte, als er selbst hat', async () => {
  const lea = await signIn('Lea')
  const person = { name: 'Neu', password: PASSWORD, admin: false, servers: [] as object[] }
  await assert.rejects(lea.post('users', { ...person, admin: true }), refused(403))
  await assert.rejects(lea.post('users', { ...person, servers: [{ id: survival, level: 'manage' }] }), refused(403))
  await assert.rejects(lea.post('users', { ...person, servers: [{ id: survival, level: 'view', areas: ['files'] }] }), refused(403))
  await assert.rejects(lea.post('users', { ...person, quota: { servers: 5, memory: 8192 } }), refused(403))
  await assert.rejects(lea.post('users/invites', { admin: true, servers: [], days: 1 }), refused(403))
  const { id: strong } = await bench.emi.post<{ id: string }>('roles', { name: 'Technik', rights: ['nodes'], every: null })
  await assert.rejects(lea.post('users', { ...person, role: strong }), refused(403))
  await lea.post('users', { ...person, servers: [{ id: survival, level: 'moderate' }] })
  const users = await bench.emi.get<User[]>('users')
  const [emi, me] = ['Emi', 'Lea'].map((name) => users.find((user) => user.name === name)!)
  for (const [method, path, body] of [
    ['PUT', `users/${emi!.id}`, { admin: true, servers: [], password: 'uebernommen-1' }],
    ['PUT', `users/${emi!.id}/block`, { on: true }],
    ['POST', `users/${emi!.id}/reset`, {}],
    ['DELETE', `users/${emi!.id}/second`, undefined],
    ['GET', `users/${emi!.id}/sessions`, undefined],
    ['DELETE', `users/${emi!.id}`, undefined],
    ['PUT', `users/${me!.id}`, { admin: true, role: me!.role, servers: [] }],
  ] as const)
    await assert.rejects(lea.call(method, path, body), refused(403), `${method} ${path}`)
})

test('ein gesperrtes Konto kommt nirgends mehr hinein', async () => {
  const id = await add('Gast')
  const guest = await signIn('Gast')
  const { secret } = await guest.post<{ secret: string }>('account/keys', { name: 'Skript', level: 'view', server: null, days: 0 })
  await bench.emi.call('PUT', `users/${id}/block`, { on: true })
  await assert.rejects(guest.get('servers'), refused(401))
  await assert.rejects(bench.visitor({ authorization: `Bearer ${secret}` }).get('servers'), refused(401))
  await assert.rejects(signIn('Gast'), refused(403, /gesperrt/))
  await assert.rejects(bench.visitor().post('session', { name: 'Gast', password: 'falsch-falsch' }), refused(401))
  await bench.emi.call('PUT', `users/${id}/block`, { on: false })
  await signIn('Gast')
  const [emi] = await bench.emi.get<User[]>('users')
  await assert.rejects(bench.emi.call('PUT', `users/${emi!.id}/block`, { on: true }), refused(409))
})

test('ein Link setzt das Passwort genau einmal neu', async () => {
  const id = await add('Vergesslich')
  const before = await signIn('Vergesslich')
  const { code } = await bench.emi.post<{ code: string }>(`users/${id}/reset`)
  const guest = bench.visitor()
  assert.deepEqual(await guest.get(`resets/${code}`), { name: 'Vergesslich' })
  await guest.post('resets', { code, password: 'ganz-neu-gewaehlt' })
  await assert.rejects(before.get('servers'), refused(401))
  await assert.rejects(signIn('Vergesslich'), refused(401))
  await bench.visitor().post('session', { name: 'Vergesslich', password: 'ganz-neu-gewaehlt' })
  await assert.rejects(guest.post('resets', { code, password: 'noch-einmal-neu' }), refused(410))
  assert.deepEqual(await guest.get(`resets/${code}`), { name: null })
})

test('jede Person sieht ihre Geräte und meldet sie ab', async () => {
  await add('Mehrfach')
  const [first, second] = [await signIn('Mehrfach'), await signIn('Mehrfach')]
  const list = await first.get<Login[]>('account/sessions')
  assert.deepEqual(list.map(({ own }) => own).sort(), [false, true])
  await first.call('DELETE', `account/sessions/${list.find(({ own }) => !own)!.id}`)
  await assert.rejects(second.get('servers'), refused(401))
  const third = await signIn('Mehrfach')
  assert.deepEqual(await first.call('DELETE', 'account/sessions'), { count: 1 })
  await assert.rejects(third.get('servers'), refused(401))
  await first.get('servers')
})

test('mit einem Kontingent legt jemand eigene Server an, aber nicht mehr', async () => {
  const id = await add('Baumeisterin', { quota: { servers: 2, memory: 3072 } })
  const guest = await signIn('Baumeisterin')
  const wish = { name: 'Eigener', software: 'paper', version: '26.4.1', memory: 2048, port: 1, eula: true, start: false, whitelist: false }
  await assert.rejects(guest.post('servers', { ...wish, port: 30000, memory: 4096 }), refused(409, /Arbeitsspeicher/))
  const { id: made } = await guest.post<{ id: string }>('servers', { ...wish, port: 40000 })
  await bench.reach(made, 'stopped')
  const server = await guest.get<ServerDetail>(`servers/${made}`)
  assert.deepEqual([server.level, server.owner], ['manage', true])
  assert.notEqual(server.port, 40000)
  assert.deepEqual(await guest.get('quota'), { quota: { servers: 2, memory: 3072 }, used: { servers: 1, memory: 2048 } })
  await assert.rejects(guest.call('PUT', `servers/${made}`, { ...server.settings, memory: 3584 }), refused(409))
  await guest.call('PUT', `servers/${made}`, { ...server.settings, memory: 3072 })
  await assert.rejects(guest.post('servers', { ...wish, port: 40001, memory: 1024 }), refused(409))
  await assert.rejects(guest.get('nodes'), refused(403))
  await assert.rejects(guest.get('admin'), refused(403))
  await bench.emi.call('PUT', `users/${id}`, { admin: false, quota: { servers: 2, memory: 3072 }, servers: [] })
  assert.equal((await guest.get<Server[]>('servers')).length, 1)
  await guest.call('DELETE', `servers/${made}`)
  assert.deepEqual(await guest.get('servers'), [])
})

test('einen gesperrten Server kann nur die Verwaltung wieder öffnen', async () => {
  await add('Besitzerin')
  const users = await bench.emi.get<User[]>('users')
  const user = users.find(({ name }) => name === 'Besitzerin')!.id
  await bench.emi.call('PUT', `servers/${creative}/owner`, { user })
  const owner = await signIn('Besitzerin')
  await owner.get(`servers/${creative}/files`)
  await bench.emi.call('PUT', `servers/${creative}/lock`, { on: true })
  const [seen] = await owner.get<Server[]>('servers')
  assert.deepEqual([seen!.held, seen!.level], ['locked', 'view'])
  for (const attempt of [
    owner.get(`servers/${creative}/files`),
    owner.post(`servers/${creative}/power`, { action: 'start' }),
    owner.call('DELETE', `servers/${creative}`),
    owner.call('PUT', `servers/${creative}/lock`, { on: false }),
  ])
    await assert.rejects(attempt, refused(403))
  await assert.rejects(bench.emi.post(`servers/${creative}/power`, { action: 'start' }), refused(409, /gesperrt/))
  await bench.restart()
  assert.equal((await bench.emi.get<Server>(`servers/${creative}`)).held, 'locked')
  await bench.emi.call('PUT', `servers/${creative}/lock`, { on: false })
  await owner.get(`servers/${creative}/files`)
})

test('in Wartung sehen alle nur zu, und neue Server entstehen dort nicht', async () => {
  const wish = { name: 'Dachboden', place: 'Zu Hause', open: true, paused: true, cap: 0 }
  await bench.emi.call('PUT', 'main', wish)
  const owner = await signIn('Besitzerin')
  assert.equal((await owner.get<Server[]>('servers'))[0]!.held, 'paused')
  await assert.rejects(owner.get(`servers/${creative}/files`), refused(403))
  await assert.rejects(bench.emi.get('place?memory=1024'), refused(409))
  await bench.emi.call('PUT', 'main', { ...wish, paused: false })
  assert.deepEqual(await bench.emi.get('place?memory=1024'), { node: null })
  await bench.emi.call('PUT', 'main', { ...wish, paused: false, cap: 1024 })
  await assert.rejects(bench.emi.get('place?memory=1024'), refused(409))
  await bench.emi.call('PUT', 'main', { ...wish, paused: false })
  assert.equal((await bench.emi.get<{ name: string }>('main')).name, 'Dachboden')
})

test('wer den zweiten Faktor braucht, richtet ihn zuerst ein', async () => {
  const settings = { address: '' }
  await assert.rejects(bench.emi.call('PUT', 'settings', { ...settings, second: 'all' }), refused(409))
  bench.panel.db.writeSetting('second', 'staff')
  await assert.rejects(bench.emi.get('servers'), refused(403, /zweiten Faktor/))
  assert.equal((await bench.emi.get<Session>('session')).me!.owes, true)
  await bench.emi.get('account/second')
  await (await signIn('Mia')).get('servers')
  bench.panel.db.writeSetting('second', 'none')
  await bench.emi.get('servers')
})

test('Marke, Farbe und Anmeldung stehen schon in der ausgelieferten Seite', async () => {
  const { styled: _styled, files: _files, ...plain } = PLAIN_BRAND
  const wish = { ...plain, name: '<Mühle>', accent: '#2f81f7', corners: 'round', mode: 'system', dark: 'ember', light: 'birch' }
  await bench.emi.call('PUT', 'brand', { brand: wish, css: 'main { letter-spacing: 0 }' })
  const { brand } = await bench.visitor().get<Session>('session')
  assert.deepEqual([brand.name, brand.accent, brand.dark], ['<Mühle>', '#2f81f7', 'ember'])
  const page = bench.panel.brand.dress('<html lang="de"><head><link rel="icon" href="/icon.svg" /><title>Headland</title></head>', false)
  assert.match(page, /data-mode="system" data-dark="ember" data-light="birch"/)
  assert.match(page, /<title>&#60;Mühle&#62;<\/title>/)
  assert.match(page, /\[data-theme='slate'\]\{--color-bright:#/)
  assert.match(page, /\/brand\/style\.css\?v=[\da-f]{10}/)
  assert.doesNotMatch(bench.panel.brand.dress('<head></head>', true), /style\.css/)
  await assert.rejects(
    bench.emi.call('PUT', 'brand', { brand: { ...wish, links: [{ label: 'x', url: 'javascript:alert(1)' }] }, css: '' }),
    refused(400),
  )
  await assert.rejects(bench.emi.call('PUT', 'brand', { brand: { ...wish, accent: 'red;}' }, css: '' }), refused(400))
})

test('eigene Bilder liegen offen da, aber ohne Skripte', async () => {
  const logo = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path d="M0 0h4v4z"/></svg>'
  await assert.rejects(bench.emi.upload('PUT', 'brand/logo/upload', '<html><script>1</script>'), refused(400))
  await bench.emi.upload('PUT', 'brand/logo/upload', logo)
  const { brand } = await bench.visitor().get<Session>('session')
  const answer = await bench.app.request(`/brand/logo?v=${brand.files.logo}`)
  assert.equal(await answer.text(), logo)
  assert.equal(answer.headers.get('content-type'), 'image/svg+xml')
  assert.match(answer.headers.get('content-security-policy')!, /default-src 'none'.*sandbox/)
  await bench.emi.call('DELETE', 'brand/logo')
  assert.equal((await bench.app.request('/brand/logo')).status, 404)
  assert.equal((await bench.app.request('/brand/..%2Fheadland.db')).status, 404)
  assert.equal(pictureType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
})

test('Hinweise erscheinen am gewählten Ort und nur in ihrer Zeit', async () => {
  const notice = { tone: 'wait', title: 'Wartung am Sonntag', text: '', places: ['door', 'status'], from: null, until: null }
  await bench.emi.post('board', notice)
  await bench.emi.post('board', { ...notice, title: 'Vorbei', until: Date.now() - 1000 })
  await bench.emi.post('board', { ...notice, title: 'Später', from: Date.now() + 60_000 })
  await bench.emi.post('board', { ...notice, title: 'Nur innen', places: ['panel'] })
  const titles = (list: { title: string }[]) => list.map(({ title }) => title)
  assert.deepEqual(titles((await bench.visitor().get<Session>('session')).notices), ['Wartung am Sonntag'])
  assert.deepEqual(titles(await bench.visitor().get('notices')), ['Wartung am Sonntag'])
  assert.deepEqual(titles((await bench.emi.get<Session>('session')).notices), ['Nur innen'])
  for (const { id } of await bench.emi.get<BoardNotice[]>('board')) await bench.emi.call('DELETE', `board/${id}`)
  await assert.rejects(bench.emi.post('board', { ...notice, places: [] }), refused(400))
})

test('das eigene Aussehen folgt dem Konto', async () => {
  const look = { mode: 'light', dark: 'ocean', light: 'birch', size: 'large', calm: true }
  await bench.emi.call('PUT', 'account/look', look)
  assert.deepEqual((await bench.emi.get<Session>('session')).me!.look, look)
  await assert.rejects(bench.emi.call('PUT', 'account/look', { ...look, dark: 'pink' }), refused(400))
})

test('der Verlauf eines Rechners zählt Ausfälle je Tag', async () => {
  const now = Date.now()
  const host = await bench.panel.stats.host('')
  for (let minute = 0; minute < 4; minute++) bench.panel.hosts.note('', minute === 0 ? null : host, now - minute * 60_000)
  const { samples, days } = await bench.emi.get<HostPast>('nodes/haupt/past?hours=1')
  assert.equal(days.length, 30)
  assert.equal(days.at(-1)!.share! > 0.7 && days.at(-1)!.share! < 1, true)
  assert.equal(days[0]!.share, null)
  assert.equal(samples.length, 4)
  const { days: all, people } = await bench.emi.get<AdminOverview>('admin')
  assert.deepEqual(Object.keys(all), [''])
  assert.equal(people.all > 5, true)
})

test('die Lage nennt das Schlimmste zuerst und nur, was jemand sehen darf', () => {
  const host = {
    cpus: 4,
    cpu: 0.1,
    uptime: 1,
    system: '',
    memory: 100,
    used: 1,
    reserved: 95,
    disk: 1000,
    diskUsed: 990,
    docker: '29',
    problem: null,
    address: null,
  }
  const situation: Situation = {
    now: Date.now(),
    version: '1.0.0',
    main: { name: 'Haupt', alone: false, host },
    nodes: [
      {
        id: 'n',
        name: 'Keller',
        address: '',
        port: 1,
        players: '',
        place: '',
        open: true,
        paused: false,
        cap: 0,
        up: false,
        problem: null,
        version: '1.0.0',
        servers: 0,
        host: null,
      },
    ],
    servers: [],
    lastBackups: new Map(),
    lastVisits: new Map(),
    hooks: [],
    ai: [],
    depot: true,
    open: ['Emi'],
    secure: false,
    news: { version: '1.1.0' },
  }
  const all = findChecks(situation, () => true)
  assert.deepEqual(
    all.map(({ id, tone }) => [id, tone]),
    [
      ['disk', 'fail'],
      ['node', 'fail'],
      ['memory', 'wait'],
      ['second', 'wait'],
      ['https', 'wait'],
      ['update', 'wait'],
    ],
  )
  assert.equal(german(all[1]!.title), 'Keller ist nicht erreichbar')
  assert.equal(new Set(all.map(({ key }) => key)).size, all.length)
  assert.deepEqual(
    findChecks(situation, (right) => right === 'people').map(({ id }) => id),
    ['second', 'update'],
  )
})

test('neuer ist nur eine höhere Version', () => {
  assert.equal(isNewer('v1.2.0', '1.1.9'), true)
  assert.equal(isNewer('1.10.0', '1.9.0'), true)
  assert.equal(isNewer('1.1.9', '1.1.9'), false)
  assert.equal(isNewer('1.0.9', '1.1.0'), false)
  assert.equal(isNewer('nightly', '1.1.0'), false)
})

test('jedes Theme ist gut zu lesen', () => {
  const css = ['app', 'themes'].map((name) => readFileSync(join(import.meta.dirname, `../web/src/${name}.css`), 'utf8')).join('\n')
  for (const id of THEME_IDS) {
    const block = [...css.matchAll(new RegExp(`\\n  \\[data-theme='${id}'\\] \\{([^}]*)\\}`, 'g'))].map(([, text]) => text).join('')
    const color = (name: string) => {
      const found = new RegExp(`--color-${name}: (#[\\da-f]{6});`).exec(block)?.[1]
      assert.ok(found, `${id}: ${name} fehlt`)
      return found
    }
    assert.equal(color('ground'), THEMES[id].ground, `${id}: Grund`)
    for (const name of ['ink', 'soft', 'faint', 'good', 'wait', 'fail'])
      for (const under of ['ground', 'sheet'])
        assert.ok(contrast(color(name), color(under)) >= 4.5, `${id}: ${name} auf ${under} ${contrast(color(name), color(under))}`)
    for (const name of ['ink', 'soft']) assert.ok(contrast(color(name), color('raise')) >= 4.5, `${id}: ${name} auf raise`)
    assert.ok(contrast(color('onbright'), color('bright')) >= 4.5, `${id}: Knopf`)
  }
})

test('Farben und Stile der Themes sind auf dem neuesten Stand', async () => {
  assert.equal(readFileSync(SHEET, 'utf8'), await themeSheet())
  const loader = readFileSync(LOADER, 'utf8')
  assert.equal(loader, withStyles(loader))
})

test('eigene Themes bleiben lesbar, egal welche Farben', () => {
  for (const [shade, ground] of [
    ['dark', '#000000'],
    ['dark', '#3a1c5e'],
    ['dark', '#10331f'],
    ['light', '#ffffff'],
    ['light', '#ffd9a0'],
  ] as const)
    for (const accent of ['#000000', '#ffffff', '#ffff00', '#1a1aff', '#7a0000']) {
      const colors = paletteOf({ shade, ground, accent, second: accent })
      const color = (name: string) => colors[`--color-${name}`]!
      for (const name of ['ink', 'soft', 'faint', 'good', 'wait', 'fail'])
        assert.ok(contrast(color(name), ground) >= 4.5, `${ground} ${accent}: ${name} ${contrast(color(name), ground)}`)
      assert.ok(contrast(color('onbright'), color('bright')) >= 4.5)
    }
})

test('ein eigenes Theme gilt für alle, ein unbekanntes nicht', async () => {
  const { brand, css } = await bench.emi.get<{ brand: Brand; css: string }>('brand')
  const theme = {
    id: 'own-abc123',
    title: 'Hafen',
    shade: 'dark',
    ground: '#0b1220',
    accent: '#4cc9f0',
    second: '#f72585',
    form: 'glass',
    face: 'round',
    scene: 'aurora',
  }
  await bench.emi.call('PUT', 'brand', { brand: { ...brand, own: [theme], dark: 'own-abc123' }, css })
  const page = bench.panel.brand.dress('<html lang="de"><head></head>', false)
  assert.match(page, /data-own="own-abc123:glass:round:aurora"/)
  assert.match(page, /\[data-theme='own-abc123'\]\{--color-ground:#0b1220/)
  await assert.rejects(bench.emi.call('PUT', 'brand', { brand: { ...brand, own: [{ ...theme, accent: 'red;}' }] }, css }), refused(400))
  await assert.rejects(bench.emi.call('PUT', 'brand', { brand: { ...brand, dark: 'own-ABC' }, css }), refused(400))
  await bench.emi.call('PUT', 'account/look', { mode: 'dark', dark: 'own-abc123', light: 'light', size: 'normal' })
  await bench.emi.call('PUT', 'brand', { brand, css })
})

test('jede Akzentfarbe bleibt in jedem Theme sichtbar', () => {
  for (const accent of ['#000000', '#ffffff', '#ffff00', '#1a1aff', '#808080', '#2f81f7', '#7a0000'])
    for (const theme of THEME_IDS) {
      const { bright, onbright } = accentOn(accent, THEMES[theme])
      assert.ok(contrast(bright, THEMES[theme].ground) >= 3, `${accent} in ${theme}: ${bright}`)
      assert.ok(contrast(bright, onbright) >= 4.5, `${accent} in ${theme}: Schrift`)
    }
})

test('ohne Verwaltung bleibt Konto alles beim Alten', async () => {
  const me = (await (await signIn('Mia')).get<Session>('session')).me as Me
  assert.deepEqual([me.admin, me.rights, me.role, me.quota, me.owes], [false, [], null, null, false])
})
