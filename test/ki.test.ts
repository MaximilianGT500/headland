import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { AI_KINDS, type AiKind, type AiPart, type AiPlan, type AiReady, type AiSettings, type AiTalk } from '../shared/ai.ts'
import type { AdminOverview, AuditEntry, BackupsState, NodeInfo, ServerDetail, User } from '../shared/types.ts'
import { eventsIn } from '../server/ai/client.ts'
import { condense } from '../server/ai/condense.ts'
import { createVeil, namesIn, withoutChat } from '../server/ai/veil.ts'
import { MIND_KEY, type Heard, type Said } from '../server/demo/minds.ts'
import { german, openBench, PASSWORD, until, type Bench } from './werkzeug.ts'

let bench: Bench
before(async () => {
  bench = await openBench()
  await bench.emi.call('PUT', 'settings/ai', { audience: 'console', limit: 0 })
})
after(() => bench.close())

type Visitor = Bench['emi']
const URLS: Partial<Record<AiKind, string>> = { custom: 'https://ki.example.com/v1' }
const place = (kind: AiKind, key = MIND_KEY) => ({ kind, url: URLS[kind] ?? '', key: kind === 'ollama' || kind === 'custom' ? '' : key })
const settings = () => bench.emi.get<AiSettings>('settings/ai')
const connect = async (kind: AiKind = 'anthropic') => {
  for (const { id } of (await settings()).services) await bench.emi.call('DELETE', `settings/ai/services/${id}`)
  const { models, favourite } = await bench.emi.post<{ models: { id: string; title: string }[]; favourite: string }>(
    'settings/ai/models',
    place(kind),
  )
  await bench.emi.call('PUT', 'settings/ai/services', { ...place(kind), model: models.find(({ id }) => id === favourite) })
  return { models: models.map(({ id }) => id), favourite }
}
const brain = (...script: (Said[] | ((heard: Heard) => Said[]))[]) => {
  let step = 0
  bench.services.minds.heard.length = 0
  bench.services.minds.brain = (heard) => {
    const next = script[Math.min(step++, script.length - 1)]!
    return typeof next === 'function' ? next(heard) : next
  }
}
const heard = () => bench.services.minds.heard
const talkOf = (id: string, at = bench) => at.panel.live.peek('ai', id) as AiTalk
const ask = async (server: string, text: string, more: object = {}, who: Visitor = bench.emi) =>
  (await who.post<{ id: string }>(`servers/${server}/ai`, { text, language: 'de', ...more })).id
const quiet = (id: string, at = bench) => until(() => !talkOf(id, at).busy && talkOf(id, at), 'die Antwort', 15_000)
const textOf = (talk: AiTalk) =>
  talk.messages
    .at(-1)!
    .parts.flatMap((part) => (part.kind === 'text' ? [part.text] : []))
    .join('\n')
const isPlan = (part: AiPart) => part.kind === 'plan'
const planOf = (talk: AiTalk): AiPlan =>
  talk.messages
    .flatMap(({ parts }) => parts)
    .filter(isPlan)
    .at(-1)!.plan
const accept = (server: string, talk: AiTalk, on = true) =>
  bench.emi.post(`servers/${server}/ai/${talk.id}/plans/${planOf(talk).id}`, { on })
const say = (id: string, text: string) => bench.emi.post(`servers/${id}/command`, { text })
const up = async (name: string, wish: object = {}) => {
  const id = await bench.make({ name, ...wish })
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  return id
}
const fix = (steps: object[], restart = false): Said => ({
  call: 'propose_fix',
  input: { title: 'Ändert etwas', reason: 'Weil es hilft', restart, steps },
})

test('jeder Anbieter lässt sich verbinden, benutzt Werkzeuge und antwortet', async () => {
  const id = await up('Anbieter')
  const expected: Record<AiKind, [count: number, favourite: string]> = {
    anthropic: [2, 'claude-sonnet-5-6'],
    openai: [3, 'gpt-6.2-sol'],
    google: [2, 'gemini-helium'],
    mistral: [1, 'mistral-large-latest'],
    deepseek: [2, 'deepseek-v4-pro'],
    groq: [1, 'openai/gpt-oss-120b'],
    openrouter: [1, 'anthropic/claude-sonnet-5.6'],
    ollama: [1, 'gemma4:31b'],
    custom: [1, 'hausmodell'],
  }
  for (const kind of AI_KINDS) {
    const { models, favourite } = await connect(kind)
    assert.deepEqual([models.length, favourite], expected[kind], kind)
    brain(
      [
        { call: 'read_console', input: { lines: 50 } },
        { call: 'list_content', input: {} },
      ],
      [{ text: 'Moment, ' }, { call: 'read_settings', input: {} }],
      ({ results }) => [{ text: `Drei Blicke: ${results.map((round) => round.map(({ name }) => name).join('+')).join(', ')}.` }],
      ({ asked, results }) => [{ text: `Frage ${asked.length}, Runden ${results.length}` }],
    )
    const talk = await quiet(await ask(id, 'Was ist los?'))
    assert.equal(talk.error, null, `${kind}: ${german(talk.error ?? '')}`)
    assert.match(textOf(talk), /Moment, \nDrei Blicke: read_console\+list_content, read_settings\./, kind)
    assert.deepEqual(
      talk.messages.at(-1)!.parts.flatMap((part) => (part.kind === 'look' ? [part.mark] : [])),
      ['done', 'done', 'done', 'done'],
    )
    const more = await quiet(await ask(id, 'Und jetzt?', { talk: talk.id }))
    assert.equal(more.id, talk.id)
    assert.equal(textOf(more), 'Frage 2, Runden 2', `${kind}: ${german(more.error ?? '')}`)
    assert.equal(heard().at(-1)!.model, favourite)
    assert.ok(heard().at(-1)!.tools.includes('propose_fix'))
  }
  const { days, services } = await settings()
  assert.equal(days.at(-1)!.asks, AI_KINDS.length * 2)
  assert.equal(days.at(-1)!.output, AI_KINDS.length * 4 * 200)
  assert.equal(services[0]!.hint, '')
})

test('falsche Schlüssel, leeres Guthaben und fremde Adressen führen zu klaren Meldungen', async () => {
  const models = (wish: object) => bench.emi.post('settings/ai/models', wish)
  for (const kind of ['anthropic', 'openai', 'google', 'mistral', 'openrouter'] as const)
    await assert.rejects(models(place(kind, 'falsch')), /nimmt den Schlüssel nicht an/, kind)
  await assert.rejects(models(place('anthropic', '')), /Hier fehlt der Schlüssel/)
  await assert.rejects(models({ kind: 'custom', url: 'quatsch', key: '' }), /keine Adresse/)
  await assert.rejects(models({ kind: 'custom', url: 'https://gibt-es-nicht.example.com', key: '' }), /antwortet|erreichbar/)

  const id = await up('Ohne Guthaben')
  await connect('openai')
  bench.services.minds.fail = () => ({
    status: 429,
    body: { error: { message: 'You exceeded your current quota', type: 'insufficient_quota', code: 'insufficient_quota' } },
  })
  assert.match(german((await quiet(await ask(id, 'Hallo?'))).error!), /Bei GPT ist kein Guthaben mehr da/)
  assert.match(german((await settings()).services[0]!.problem!), /Guthaben/)
  bench.services.minds.fail = null
  brain([{ text: 'Wieder da' }])
  assert.equal(textOf(await quiet(await ask(id, 'Hallo?'))), 'Wieder da')
  assert.equal((await settings()).services[0]!.problem, null)
  let times = 0
  bench.services.minds.fail = () =>
    ++times === 1 ? { status: 529, body: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } } : null
  assert.equal(textOf(await quiet(await ask(id, 'Noch einmal'))), 'Wieder da')
  assert.equal(times, 2)
  bench.services.minds.fail = null
})

test('fällt eine KI aus, übernimmt die nächste', async () => {
  const id = await bench.make({ name: 'Ersatz' })
  await connect('anthropic')
  const { favourite, models } = await bench.emi.post<{ models: { id: string; title: string }[]; favourite: string }>(
    'settings/ai/models',
    place('google'),
  )
  await bench.emi.call('PUT', 'settings/ai/services', { ...place('google'), model: models.find((model) => model.id === favourite) })
  bench.services.minds.fail = (provider) =>
    provider === 'anthropic' ? { status: 402, body: { error: { type: 'billing_error', message: 'Kein Guthaben' } } } : null
  brain([{ text: 'Ich springe ein.' }])
  const talk = await quiet(await ask(id, 'Hallo?'))
  assert.deepEqual([talk.service, textOf(talk), talk.error], ['Gemini', 'Ich springe ein.', null])
  const { checks } = await bench.emi.get<AdminOverview>('admin')
  assert.equal(german(checks.find((check) => check.id === 'ai')!.title), 'Die KI Claude antwortet nicht')
  bench.services.minds.fail = null
  const first = (await settings()).services
  assert.deepEqual(
    first.map(({ title, problem }) => [title, problem === null]),
    [
      ['Claude', false],
      ['Gemini', true],
    ],
  )
  await bench.emi.post(`settings/ai/services/${first[1]!.id}/first`)
  assert.deepEqual(
    (await settings()).services.map(({ title }) => title),
    ['Gemini', 'Claude'],
  )
})

test('Chat, Namen, Adressen und Geheimnisse verlassen den Rechner nicht', async () => {
  await connect()
  const id = await up('Datenschutz')
  await say(id, 'testjoin Emi')
  await say(id, 'testline <Emi> Mein Passwort ist sonnenblume')
  await say(id, 'testline Emi issued server command: /login sonnenblume')
  await bench.panel.files.save(
    id,
    'plugins/Probe/config.yml',
    new Blob(['host: 10.1.2.3\npassword: geheim-genug\nbesitzer: Emi\nmail: emi@example.com\n']).stream(),
  )
  await bench.panel.files.save(id, 'config/forwarding.secret', new Blob(['streng-geheim']).stream())
  await until(async () => (await bench.emi.get<ServerDetail>(`servers/${id}`)).online.length === 1, 'Emi')
  brain(
    [
      { call: 'read_file', input: { path: 'plugins/Probe/config.yml' } },
      { call: 'read_file', input: { path: '/config/forwarding.secret' } },
      { call: 'search_logs', input: { text: 'sonnenblume' } },
    ],
    ({ results }) => [{ text: `Der Besitzer heißt ${/besitzer: (\w+)/.exec(results[0]![0]!.text)![1]}. ${results[0]![1]!.text}` }],
  )
  const talk = await quiet(
    await ask(id, 'Warum ist Emi rausgeflogen?', { about: '[12:00:00] [Server thread/INFO]: Emi[/203.0.113.7:51234] logged in' }),
  )
  const sent = JSON.stringify(heard())
  for (const word of ['Emi', 'sonnenblume', '203.0.113.7', '10.1.2.3', 'geheim', 'emi@example.com']) assert.ok(!sent.includes(word), word)
  assert.match(sent, /Player_1 joined the game/)
  assert.match(sent, /Player_1 issued server command: \/login \[removed\]/)
  assert.match(textOf(talk), /^Der Besitzer heißt Emi\. Headland does not hand out this file/)
})

test('die KI behebt einen Absturz: Vorschlag, Zustimmung, Start, Rückmeldung', async () => {
  await connect()
  const id = await up('Absturz')
  await say(id, 'testcrash')
  await bench.reach(id, 'crashed')
  brain(
    ({ asked }) => {
      assert.match(asked[0]!, /<crash_report>|OutOfMemoryError/)
      assert.match(asked[0]!, /Headland noticed: Der Arbeitsspeicher hat nicht gereicht/)
      return [{ text: 'Der Speicher reicht nicht.' }, fix([{ kind: 'set_memory', value: '4096' }], true)]
    },
    ({ results }) => {
      const { text } = results.at(-1)![0]!
      assert.match(text, /Step 1 \(memory\): done/)
      assert.match(text, /State of the server now: Läuft/)
      return [{ text: 'Er läuft wieder.' }]
    },
  )
  const talk = await quiet(await ask(id, 'Warum ist er abgestürzt?'))
  assert.equal(german(talk.error ?? ''), '')
  const plan = planOf(talk)
  assert.deepEqual(
    [plan.state, plan.restart, plan.steps[0]],
    ['open', true, { kind: 'memory', memory: 4096, before: 2048, mark: 'open', error: null }],
  )
  assert.equal((await bench.emi.get<ServerDetail>(`servers/${id}`)).settings.memory, 2048)
  await accept(id, talk)
  await assert.rejects(accept(id, talk), /nicht mehr offen/)
  const after = await quiet(talk.id)
  assert.equal(textOf(after), 'Er läuft wieder.')
  assert.equal(planOf(after).state, 'done')
  const { settings: now, state } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  assert.deepEqual([now.memory, state], [4096, 'running'])
  const actions = (await bench.emi.get<AuditEntry[]>(`servers/${id}/audit`)).map(({ action }) => german(action))
  for (const action of ['KI gefragt', 'Vorschlag der KI übernommen', 'Einstellungen geändert', 'Gestartet'])
    assert.ok(actions.includes(action), action)
})

test('Dateien ändert sie erst nach einem Backup, und nur an der gemeinten Stelle', async () => {
  await connect('google')
  const id = await up('Dateien')
  await bench.panel.files.save(id, 'plugins/Probe/config.yml', new Blob(['# Probe\r\nmode: old\r\nlimit: 5\r\nother: old\r\n']).stream())
  brain(
    [fix([{ kind: 'edit_file', path: 'plugins/Probe/config.yml', find: 'old', replace: 'new' }], true)],
    ({ results }) => {
      assert.match(results.at(-1)![0]!.text, /Step 1 does not work: find must occur exactly once/)
      return [
        fix(
          [
            { kind: 'edit_file', path: 'plugins/Probe/config.yml', find: 'mode: old', replace: 'mode: new' },
            { kind: 'edit_file', path: 'plugins/Probe/config.yml', find: 'limit: 5', replace: 'limit: 50' },
            { kind: 'set_property', key: 'view-distance', value: '8' },
            { kind: 'create_file', path: 'plugins/Probe/neu.txt', value: 'Hallo\n' },
            { kind: 'run_command', value: '/say Fertig' },
          ],
          true,
        ),
      ]
    },
    [{ text: 'Erledigt.' }],
  )
  const talk = await quiet(await ask(id, 'Stell das um'))
  assert.equal(german(talk.error ?? ''), '')
  assert.deepEqual(
    planOf(talk).steps.map(({ kind }) => kind),
    ['edit', 'edit', 'property', 'edit', 'command'],
  )
  await accept(id, talk)
  const after = await quiet(talk.id)
  assert.equal(planOf(after).state, 'done', german(planOf(after).error ?? ''))
  const root = bench.folderOf(id)
  assert.equal(await readFile(join(root, 'plugins/Probe/config.yml'), 'utf8'), '# Probe\r\nmode: new\r\nlimit: 50\r\nother: old\r\n')
  assert.equal(await readFile(join(root, 'plugins/Probe/neu.txt'), 'utf8'), 'Hallo\n')
  assert.match(await readFile(join(root, 'server.properties'), 'utf8'), /view-distance=8/)
  assert.match(bench.docker.of(id)!.log.join('\n'), /\[Server\] Fertig/)
  const { backups } = await bench.emi.get<BackupsState>(`servers/${id}/backups`)
  assert.deepEqual(
    backups.map(({ note }) => german(note)),
    ['Vor der Reparatur durch die KI'],
  )
  assert.equal((await bench.emi.get<ServerDetail>(`servers/${id}`)).state, 'running')
})

test('ein Plugin abschalten, installieren und aktualisieren geht über dieselben Wege wie von Hand', async () => {
  await connect('mistral')
  const id = await up('Plugins')
  brain(
    [{ call: 'search_modrinth', input: { query: 'rechtebuch' } }],
    ({ results }) => [{ call: 'list_releases', input: { project: results[0]![0]!.text.split(' | ')[0] } }],
    ({ results }) => [
      fix(
        [{ kind: 'install_content', project: results[0]![0]!.text.split(' | ')[0], release: results[1]![0]!.text.split(' | ')[0] }],
        true,
      ),
    ],
    [{ call: 'list_content', input: {} }],
    ({ results }) => [fix([{ kind: 'disable_content', path: results.at(-1)![0]!.text.split(' | ')[0] }])],
    [{ text: 'Fertig.' }],
  )
  const talk = await quiet(await ask(id, 'Installier das Rechtebuch'))
  assert.equal(german(talk.error ?? ''), '')
  assert.deepEqual([planOf(talk).steps[0]!.kind, talk.busy], ['install', false])
  await accept(id, talk)
  const second = await quiet(talk.id)
  assert.equal(german(second.error ?? ''), '')
  const plan = planOf(second)
  assert.deepEqual([plan.steps[0]!.kind, plan.restart, plan.state], ['toggle', false, 'open'])
  await accept(id, second)
  assert.equal(textOf(await quiet(talk.id)), 'Fertig.')
  const { files } = await bench.emi.get<{ files: { enabled: boolean }[] }>(`servers/${id}/content`)
  assert.deepEqual(
    files.map(({ enabled }) => enabled),
    [false],
  )
})

test('scheitert ein Schritt, läuft der Server danach wieder, und die KI erfährt es', async () => {
  await connect('openai')
  const id = await up('Pannen')
  await bench.panel.files.save(id, 'plugins/Probe/config.yml', new Blob(['mode: old\n']).stream())
  brain([fix([{ kind: 'edit_file', path: 'plugins/Probe/config.yml', find: 'mode: old', replace: 'mode: new' }], true)], ({ results }) => {
    assert.match(results.at(-1)![0]!.text, /Step 1 \(edit\): failed, plugins\/Probe\/config\.yml hat sich inzwischen geändert/)
    return [{ text: 'Das hat nicht geklappt.' }]
  })
  const talk = await quiet(await ask(id, 'Stell das um'))
  await bench.panel.files.save(id, 'plugins/Probe/config.yml', new Blob(['mode: anders\n']).stream())
  await accept(id, talk)
  const after = await quiet(talk.id)
  assert.deepEqual([planOf(after).state, planOf(after).steps[0]!.mark], ['failed', 'failed'])
  assert.equal(textOf(after), 'Das hat nicht geklappt.')
  assert.equal((await bench.emi.get<ServerDetail>(`servers/${id}`)).state, 'running')
})

test('ablehnen, nachfragen und anhalten hinterlässt für jeden Anbieter ein gültiges Gespräch', async () => {
  const id = await up('Nachfragen')
  for (const kind of AI_KINDS) {
    await connect(kind)
    brain(
      [
        { call: 'read_console', input: {} },
        fix([{ kind: 'set_property', key: 'pvp', value: 'false' }]),
        { call: 'read_crash_report', input: {} },
      ],
      ({ results }) => [{ text: `Verstanden: ${results.at(-1)!.find(({ name }) => name === 'propose_fix')!.text}` }],
      [fix([{ kind: 'set_property', key: 'pvp', value: 'false' }])],
      ({ results }) => [{ text: results.at(-1)![0]!.text }],
    )
    const talk = await quiet(await ask(id, 'Mach PvP aus'))
    assert.equal(german(talk.error ?? ''), '', kind)
    const more = await quiet(await ask(id, 'Warum das?', { talk: talk.id }))
    assert.match(
      textOf(more),
      /Verstanden: The person has not accepted this fix\. They write: Warum das\?/,
      `${kind}: ${german(more.error ?? '')}`,
    )
    assert.equal(planOf(more).state, 'declined')
    const again = await quiet(await ask(id, 'Gut, noch einmal', { talk: talk.id }))
    await accept(id, again, false)
    const last = await quiet(await ask(id, 'Lass es', { talk: talk.id }))
    assert.match(textOf(last), /The person declined this fix\.[\s\S]*Lass es/, `${kind}: ${german(last.error ?? '')}`)
  }
  await connect('anthropic')
  bench.services.minds.pause = 40
  brain([{ text: 'Eine sehr lange Antwort, die niemand zu Ende lesen möchte, weil sie nicht aufhört.' }], [{ text: 'Kurz.' }])
  const slow = await ask(id, 'Erzähl')
  await until(() => textOf(talkOf(slow)).length > 5, 'der Anfang')
  await assert.rejects(ask(id, 'Und?', { talk: slow }), /arbeitet noch/)
  await bench.emi.post(`servers/${id}/ai/${slow}/stop`)
  const stopped = await quiet(slow)
  assert.equal(stopped.error, null)
  assert.ok(textOf(stopped).length < 80)
  bench.services.minds.pause = 0
  assert.equal(textOf(await quiet(await ask(id, 'Kürzer', { talk: slow }))), 'Kurz.')
})

test('wer was darf: Konsole, Verwaltung, Tageslimit und fremde Gespräche', async () => {
  await connect()
  brain([{ text: 'Ja.' }])
  const id = await bench.make({ name: 'Rechte' })
  const person = async (name: string, servers: object[]) => {
    await bench.emi.post('users', { name, password: PASSWORD, admin: false, role: null, note: '', quota: null, servers })
    const visitor = bench.visitor()
    await visitor.post('session', { name, password: PASSWORD, code: '' })
    return visitor
  }
  const mia = await person('Mia', [{ id, level: 'manage', areas: [] }])
  const lea = await person('Lea', [{ id, level: 'view', areas: ['console'] }])
  const emily = await person('Emily', [{ id, level: 'moderate', areas: [] }])
  await bench.emi.call('PUT', 'settings/ai', { audience: 'console', limit: 50 })
  const ready = async (who: Visitor) => (await who.get<{ ready: AiReady | null }>(`servers/${id}/ai`)).ready
  assert.equal((await ready(mia))!.service.title, 'Claude')
  assert.equal((await ready(mia))!.left, 50)
  await assert.rejects(ready(emily), /fehlt dir das Recht/)

  const talk = await quiet(await ask(id, 'Geht das?', {}, mia))
  await assert.rejects(ask(id, 'Darf ich?', { talk: talk.id }, lea), /gibt es nicht mehr/)
  assert.equal(bench.panel.live.peek('ai', 'gibt-es-nicht'), undefined)

  brain([fix([{ kind: 'set_memory', value: '4096' }])], ({ results }) => [{ text: results.at(-1)![0]!.text }])
  assert.match(textOf(await quiet(await ask(id, 'Mehr Speicher', {}, lea))), /not allowed to do this here/)
  assert.deepEqual(heard()[0]!.tools, ['read_console', 'read_crash_report', 'search_logs', 'read_performance', 'propose_fix'])

  await bench.emi.call('PUT', 'settings/ai', { audience: 'staff', limit: 1 })
  assert.equal(await ready(mia), null)
  await assert.rejects(ask(id, 'Noch da?', {}, mia), /fehlt dir das Recht/)
  await bench.emi.call('PUT', 'settings/ai', { audience: 'console', limit: 1 })
  assert.equal((await ready(mia))!.left, 0)
  await assert.rejects(ask(id, 'Noch eine', {}, mia), /Für heute/)
  await bench.emi.call('PUT', 'settings/ai', { audience: 'console', limit: 0 })
  assert.equal((await ready(mia))!.left, null)

  const { secret } = await bench.emi.post<{ secret: string }>('account/keys', { name: 'Skript', level: 'manage', server: null, days: 0 })
  await assert.rejects(ask(id, 'Hallo', {}, bench.visitor({ authorization: `Bearer ${secret}` })), /API-Schlüssel/)
  assert.ok((await bench.emi.get<User[]>('users')).length >= 4)
  assert.ok(!JSON.stringify(await settings()).includes(MIND_KEY))
})

test('die KI hilft auch bei Servern auf einem anderen Rechner', async () => {
  await connect('deepseek')
  const { id: node, secret } = await bench.emi.post<{ id: string; secret: string }>('nodes', {
    name: 'Keller',
    address: '127.0.0.1',
    port: 1,
    players: '',
  })
  const far = await openBench({ NODE_KEY: secret, PORT_RANGE: '26765-26864' })
  const wire = await far.listen()
  try {
    globalThis.fetch = bench.services.fetch
    await bench.emi.call('PUT', `nodes/${node}`, { name: 'Keller', address: '127.0.0.1', port: wire.port, players: '' })
    await until(async () => (await bench.emi.get<NodeInfo[]>('nodes'))[0]?.up, 'die Verbindung')
    const { port } = await bench.emi.get<{ port: number }>(`host?node=${node}`)
    const wish = { node, name: 'Fern', software: 'paper', version: '26.4.1', memory: 2048, port, eula: true, start: true, whitelist: false }
    const { id } = await bench.emi.post<{ id: string }>('servers', wish)
    await bench.reach(id, 'running')
    await bench.emi.call('PUT', `servers/${id}/files/text`, { path: 'plugins/Probe/config.yml', text: 'mode: old\n', changedAt: null })
    brain(
      [{ call: 'read_file', input: { path: 'plugins/Probe/config.yml' } }],
      ({ results }) => {
        assert.match(results[0]![0]!.text, /mode: old/)
        return [fix([{ kind: 'edit_file', path: 'plugins/Probe/config.yml', find: 'old', replace: 'new' }], true)]
      },
      [{ text: 'Geschafft.' }],
    )
    const talk = await quiet(await ask(id, 'Stell das um'))
    assert.equal(german(talk.error ?? ''), '')
    await accept(id, talk)
    assert.equal(textOf(await quiet(talk.id)), 'Geschafft.')
    assert.equal(await readFile(join(far.folderOf(id), 'plugins/Probe/config.yml'), 'utf8'), 'mode: new\n')
    const actions = (await bench.emi.get<AuditEntry[]>(`servers/${id}/audit`)).map(({ user, action }) => `${user}: ${german(action)}`)
    assert.ok(actions.includes('Emi: Datei gespeichert') && actions.includes('Headland: Backup angelegt'))
  } finally {
    await wire.close()
    await far.close()
    globalThis.fetch = bench.services.fetch
  }
})

test('ein langes Protokoll schrumpft, ohne die Fehler zu verlieren', () => {
  const head = (at: number, level = 'INFO') => `[12:00:${String(at % 60).padStart(2, '0')}] [Server thread/${level}]: `
  const lines = [
    `${head(0)}Starting minecraft server version 26.4.1`,
    ...Array.from({ length: 900 }, (_, index) => `${head(index)}Zeile ${index}`),
    `${head(1, 'ERROR')}Could not load plugin`,
    'java.lang.IllegalStateException: kaputt',
    ...Array.from({ length: 60 }, (_, index) => `\tat com.example.Probe.lauf(Probe.java:${index})`),
    ...Array.from({ length: 900 }, () => `${head(3)}Immer dasselbe`),
    ...Array.from({ length: 300 }, (_, index) => `${head(index)}Ende ${index}`),
  ]
  const short = condense(lines, 200, 45_000)
  assert.ok(short.split('\n').length < 230)
  assert.match(short, /Starting minecraft server/)
  assert.match(short, /java\.lang\.IllegalStateException: kaputt[\s\S]*… 46 more frames/)
  assert.match(short, /lines left out/)
  assert.match(short, /Ende 299$/)
  assert.match(condense(lines.slice(-1200), 5000, 45_000), /Immer dasselbe \(900 times\)/)
  assert.ok(condense(lines, 200, 1000).length < 1100)
})

test('der Schleier deckt Geheimnisse zu und Namen wieder auf', () => {
  const veil = createVeil()
  veil.learn(['Emi', 'Server', '.Mia_1'])
  const text =
    'Emi und .Mia_1 auf dem Server. rcon.password=\nrcon.password=abc online-mode=true token: "xyz" Emily jdbc:mysql://emi:pw@db/x'
  const hidden = veil.hide(text)
  assert.equal(
    hidden,
    'Player_1 und Player_2 auf dem Server. rcon.password=\nrcon.password=[removed] online-mode=true token: [removed] Emily jdbc:mysql://[removed]@db/x',
  )
  assert.equal(veil.show('pardon Player_2, Player_9'), 'pardon .Mia_1, Player_9')
  const id = 'c0ffee00-0000-4000-8000-000000000001'
  assert.equal(veil.show(veil.hide(`playerdata/${id}.dat`)), `playerdata/${id}.dat`)
  const lines = [
    '[12:00:01 INFO]: <Lea> geheim',
    '[12:00:01 INFO]: Lea left the game',
    '[12:00:01 INFO]: Lea issued server command: /msg Emi geheim',
  ]
  assert.deepEqual(namesIn(lines), ['Lea'])
  assert.deepEqual(withoutChat(lines), ['[12:00:01 INFO]: Lea left the game', '[12:00:01 INFO]: Lea issued server command: /msg [removed]'])
})

test('Ereignisse kommen heil an, egal wie sie zerstückelt sind', async () => {
  const text = 'event: a\r\ndata: {"x":"ü"}\r\n\r\n: Kommentar\n\ndata: eins\ndata: zwei\n\ndata:drei'
  const bytes = new TextEncoder().encode(text)
  for (const size of [1, 2, 3, 7, bytes.length]) {
    const parts = async function* () {
      for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size)
    }
    assert.deepEqual(await Array.fromAsync(eventsIn(parts())), ['{"x":"ü"}', 'eins\nzwei', 'drei'])
  }
})
