import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { AiPlan, AiSettings, AiTalk } from '../shared/ai.ts'
import { WHOLE } from '../shared/rights.ts'
import type { Hits, InstallPreview, Job, Problem, Release, ServerDetail } from '../shared/types.ts'
import { nameIn } from '../demo/src/names.ts'
import { ask as askMind } from '../server/ai/client.ts'
import { condense } from '../server/ai/condense.ts'
import { createWorker, linesSince } from '../server/ai/mend.ts'
import { createAiServices } from '../server/ai/services.ts'
import { lookOf, planFrom, type Hands, type Order } from '../server/ai/tools.ts'
import { createVeil, SEALED, withoutChat } from '../server/ai/veil.ts'
import type { Place } from '../server/ai/wires.ts'
import { MIND_KEY, type Heard, type Said } from '../server/demo/minds.ts'
import { diagnose } from '../server/diagnose.ts'
import { Refusal } from '../server/errors.ts'
import { german, openBench, until, type Bench } from './werkzeug.ts'

let bench: Bench
before(async () => {
  bench = await openBench()
  await bench.emi.call('PUT', 'settings/ai', { audience: 'console', limit: 0 })
  await bench.emi.call('PUT', 'settings/ai/services', {
    kind: 'anthropic',
    url: '',
    key: MIND_KEY,
    model: { id: 'claude-sonnet-5-6', title: 'Claude Sonnet 5.6' },
  })
})
after(() => bench.close())

const brain = (...script: (Said[] | ((heard: Heard) => Said[]))[]) => {
  let step = 0
  bench.services.minds.heard.length = 0
  bench.services.minds.brain = (heard) => {
    const next = script[Math.min(step++, script.length - 1)]!
    return typeof next === 'function' ? next(heard) : next
  }
}
const talkOf = (id: string) => bench.panel.live.peek('ai', id) as AiTalk
const ask = async (server: string, text: string, more: object = {}) =>
  (await bench.emi.post<{ id: string }>(`servers/${server}/ai`, { text, language: 'de', ...more })).id
const quiet = (id: string) => until(() => !talkOf(id).busy && talkOf(id), 'die Antwort', 15_000)
const partsOf = (talk: AiTalk) => talk.messages.flatMap(({ parts }) => parts)
const textOf = (talk: AiTalk) =>
  talk.messages
    .at(-1)!
    .parts.flatMap((part) => (part.kind === 'text' ? [part.text] : []))
    .join('\n')
const planOf = (talk: AiTalk): AiPlan => partsOf(talk).flatMap((part) => (part.kind === 'plan' ? [part.plan] : []))[0]!
const accept = (server: string, talk: AiTalk) => bench.emi.post(`servers/${server}/ai/${talk.id}/plans/${planOf(talk).id}`, { on: true })
const fix = (steps: object[], restart = false): Said => ({
  call: 'propose_fix',
  input: { title: 'Ändert etwas', reason: 'Weil es hilft', restart, steps },
})
const up = async (name: string) => {
  const id = await bench.make({ name })
  await bench.emi.post(`servers/${id}/power`, { action: 'start' })
  await bench.reach(id, 'running')
  return id
}
const say = (id: string, text: string) => bench.emi.post(`servers/${id}/command`, { text })
const sentWords = () => JSON.stringify(bench.services.minds.heard)

const handsFor = (answers: Record<string, unknown>, veil = createVeil()): Hands => {
  const answer = <T>(path: string) => {
    if (!(path in answers)) return Promise.reject(new Refusal(404, 'Das gibt es nicht'))
    return Promise.resolve(answers[path] as T)
  }
  return { server: 'a', access: WHOLE, small: false, veil, get: answer, look: answer, ask: (path) => answer(path) }
}
const PAPER = { software: 'paper', version: '26.4.1', settings: {} } as unknown as ServerDetail
const planOfSteps = (hands: Hands, ...steps: object[]) => planFrom(hands, { title: 'A', reason: 'B', restart: false, steps })

test('eine riesige Zeile hält den Schleier nicht auf', () => {
  const long = 40_000
  for (const piece of [
    'a',
    'a.',
    '1',
    '-',
    'token',
    'a@',
    '<password>',
    'eyJaaaaaaaaaaa-',
    'a://',
    'password=',
    'aB1-',
    'GameProfile',
    '" ',
  ]) {
    const veil = createVeil()
    veil.learn(['Emi', 'Mia_1'])
    const begun = performance.now()
    veil.hide(piece.repeat(long / piece.length))
    assert.ok(performance.now() - begun < 1500, piece)
  }
})

test('Geheimnisse bleiben auch mit Sonderzeichen, Leerzeichen und in Abschnitten verdeckt', () => {
  const cases: [text: string, secrets: string[]][] = [
    ['password: Xy7#kLm,9;q}z', ['Xy7', 'kLm', ',9', 'q}z']],
    ['password: mein langer satz', ['mein', 'langer', 'satz']],
    ['rcon.password=ab cd#ef', ['ab', 'cd', 'ef']],
    ['#password: altes wort', ['altes', 'wort']],
    [String.raw`{"password":"ab\"cdef","port":25565}`, ['ab', 'cdef']],
    ["password: 'it''s geheim'", ['geheim']],
    ['management-server-secret=abcDEF', ['abcDEF']],
    ['mysqlPass: sonne', ['sonne']],
    ['db-pass: sonne', ['sonne']],
    ['API Key: sonnenblume', ['sonnenblume']],
    ['Authorization: Bearer abcdef', ['abcdef']],
    ['[12:00:00 INFO]: [Probe] Headers: Authorization: Basic YWJjOmRlZg==', ['YWJj']],
    ['tokens:\n  default: q7hr2k9d0vpvsq3brc4o5l', ['q7hr2k9d']],
    ['passwords:\n- sonne\n- mond\nport: 1', ['sonne', 'mond']],
    ['secret: |\n  ab cd\n  ef gh\nport: 1', ['ab cd', 'ef gh']],
    ['"passwords": [\n  "sonne",\n  "mond"\n],', ['sonne', 'mond']],
    ['url: redis://:sonne@db:6379', ['sonne']],
    ['url: mysql://root:son/ne@db', ['son/ne']],
    ['url: https://zugang@git.example.com/x', ['zugang']],
    ['-----BEGIN PRIVATE KEY-----\nMIIE/abc+def\n-----END PRIVATE KEY-----', ['MIIE', 'def']],
    ['bot 1234567890:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw los', ['AAHdq']],
    ['Emi getrennt von 203.0.113.7.', ['203.0.113.7']],
    ['Emi (/2001:db8:0:0:0:0:0:1:51234) weg', ['2001:db8']],
  ]
  for (const [text, secrets] of cases) {
    const hidden = createVeil().hide(text)
    for (const secret of secrets) assert.ok(!hidden.includes(secret), `${text} wird zu ${hidden}`)
    assert.equal(createVeil().hide(hidden), hidden, 'zweimal verdecken ändert nichts')
  }
})

test('was kein Geheimnis ist, bleibt lesbar', () => {
  for (const text of [
    'Caused by: com.google.gson.JsonTokenException: Expected a name but was STRING',
    'unexpected token: }',
    'token-limit: 20\nenabled: true',
    '"webhook": {"enabled":true,"name":"x"}',
    'webhook:\n  enabled: true\n  name: Server-Nachrichten-2027-bunt',
    'tokens:\n  name: Ein Laden\n  price: 500',
    '[12:00:00] [Server thread/INFO]: Starting minecraft server version 26.4.1',
  ])
    assert.equal(createVeil().hide(text), text)
  assert.equal(createVeil().hide('password: abc\r\nport: 3\r\n'), 'password: [removed]\r\nport: 3\r\n')
  assert.equal(createVeil().hide('"password": "abc",\n"port": 3'), '"password": [removed],\n"port": 3')
})

test('Spielernamen bleiben verdeckt, in welcher Form sie auch stehen, und kommen heil zurück', () => {
  const veil = createVeil()
  veil.learn(['Emi', '.Mia_1', 'Lea Test', 'lea_99'])
  const texts = [
    '§6Emi§r und &aEmi und &Emi und **Emi**',
    '\u001b[33mEmi\u001b[0m',
    'claims/island_Emi_old.yml',
    'Floodgate: Mia_1 heißt .Mia_1',
    'Lea Test und LEA_99',
    'https://sessionserver.mojang.com/session/minecraft/profile/c0ffee00000040008000000000000001',
  ]
  for (const text of texts) {
    const hidden = veil.hide(text)
    assert.doesNotMatch(hidden, /Emi|Mia|Lea|LEA_99|c0ffee/, hidden)
    assert.equal(veil.show(hidden), text)
  }
  for (const text of [
    '[12:00:00] [Server thread/INFO]: Emily joined the game\nplugins/Probe/Emily.yml',
    "Players: [ServerPlayer['Emily'/123, l='ServerLevel[world]']]",
    '[{"name":"Emily","uuid":"c0ffee00-0000-4000-8000-000000000001","expiresOn":"x"}]',
    'last-account-name: Emily',
    'Emily[/203.0.113.7:51234] fiel auf',
  ])
    assert.doesNotMatch(createVeil().hide(text), /Emily/, text)
  const spared = createVeil()
  spared.spare(['Vault'])
  spared.learn(['Vault'])
  assert.equal(spared.hide('Vault lädt'), 'Vault lädt')
})

test('Chat verschwindet auch in den Formaten von Plugins', () => {
  const knows = (name: string) => name === 'Emi' || name === '.Mia_1'
  for (const line of [
    '[12:00:00] [Async Chat Thread - #0/INFO]: [Rang] Wer auch immer » geheim',
    '[12:00:00 INFO]: [Admin] Emi » geheim',
    '[12:00:00 INFO]: [Welt] [Admin] Emi: geheim',
    '[12:00:00 INFO]: [Emi] geheim',
    '[12:00:00 INFO]: [.Mia_1 -> Emi] geheim',
    '[12:00:00 INFO]: .Mia_1 whispers to Emi: geheim',
    '[12:00:01] [Server thread/INFO] (Minecraft) * Emi geheim',
  ])
    assert.deepEqual(withoutChat([line], knows), [], line)
  for (const command of ['/emsg Mia geheim', '/essentials:etell Mia geheim', '/2fa geheim', '/authme login geheim', '/sc geheim'])
    assert.ok(!withoutChat([`[12:00:00 INFO]: Emi issued server command: ${command}`])[0]!.includes('geheim'), command)
  const kept = [
    '[12:00:00 INFO]: [Emi: Set own game mode to Creative Mode]',
    '[12:00:00 INFO]: Emi joined the game',
    '[12:00:00 INFO]: [Vault] Loading',
  ]
  assert.deepEqual(withoutChat(kept, knows), kept)
})

test('ein Umweg im Pfad öffnet keine verschlossene Datei', async () => {
  const path = 'config/forwarding.secret'
  const answers = Object.fromEntries(
    [path, `${path}/.`, `${path}/x/..`, 'config/./forwarding.secret'].map((each) => [
      `files/text?${new URLSearchParams({ path: each })}`,
      { text: 'streng-geheim' },
    ]),
  )
  const hands = handsFor({ ...answers, '': PAPER })
  for (const each of [path, `${path}/.`, `${path}/x/..`, `/config//./forwarding.secret`, `../${path}`]) {
    await assert.rejects(lookOf('read_file')!.run(hands, { path: each }), /does not hand out/, each)
    await assert.rejects(planOfSteps(hands, { kind: 'rename_file', path: each, name: 'offen.txt' }), /only holds a secret/, each)
  }
  assert.ok(SEALED.test('plugins/Geyser-Spigot/saved-refresh-tokens.json'))
})

test('die KI liest ein Geheimnis auch dann nicht, wenn sie mitten im Abschnitt anfängt', async () => {
  const hands = handsFor({ [`files/text?path=config.yml`]: { text: 'tokens:\n  default: q7hr2k9d0vpvsq3brc4o5l\nport: 1' } })
  assert.match(
    await lookOf('read_file')!.run(hands, { path: 'config.yml', from: 2 }),
    /^Lines 2 to 3 of 3\n {2}default: \[removed\]\nport: 1$/,
  )
})

test('ein Vorschlag zeigt den ganzen Inhalt einer neuen Datei', async () => {
  const hands = handsFor({ '': PAPER })
  const value = `${'harmlos\n'.repeat(4000)}überraschung: true\n`
  const { orders } = await planOfSteps(hands, { kind: 'create_file', path: 'plugins/a.yml', value })
  assert.deepEqual([orders[0]!.change.kind === 'edit' && orders[0]!.change.after, orders[0]!.replace], [value, value])
  await assert.rejects(planOfSteps(hands, { kind: 'create_file', path: 'b.yml', value: 'x'.repeat(70_000) }), /too long/)
})

test('verdeckte Stellen landen nie als Wert im Server', async () => {
  const hands = handsFor({ '': PAPER, properties: {} })
  for (const step of [
    { kind: 'set_property', key: 'rcon.password', value: '[removed]' },
    { kind: 'create_file', path: 'a.yml', value: 'password: [removed]' },
    { kind: 'set_jvm_flags', value: '-Dhost=**.**.**.**' },
    { kind: 'run_command', value: 'login [removed]' },
  ])
    await assert.rejects(planOfSteps(hands, step), /hidden value/, step.kind)
  const { orders } = await planOfSteps(hands, { kind: 'run_command', value: '//say hallo' })
  assert.deepEqual(orders[0]!.change, { kind: 'command', text: 'say hallo' })
})

test('eine Version, die zu einem anderen Projekt gehört, kommt nicht unter falschem Namen in den Vorschlag', async () => {
  const id = await bench.make({ name: 'Herkunft' })
  const { software, version } = await bench.emi.get<ServerDetail>(`servers/${id}`)
  const { hits } = await bench.emi.get<Hits>(`market?${new URLSearchParams({ kind: 'plugin', software, version })}`)
  const found = await Promise.all(
    hits.map(async (hit) => {
      const releases = await bench.emi.get<Release[]>(`market/modrinth/${hit.id}/releases?${new URLSearchParams({ software, version })}`)
      const release = releases[0]?.id ?? null
      const preview = await bench.emi
        .post<InstallPreview>(`servers/${id}/content/preview`, { source: 'modrinth', project: hit.id, release })
        .catch(() => null)
      return { hit, release, preview }
    }),
  )
  const fitting = found.filter(({ release, preview }) => release && preview?.files.length && preview.unsolved.length === 0)
  const [known, other] = fitting
  assert.ok(known && other)
  brain(
    [fix([{ kind: 'install_content', project: known.hit.id, release: other.release }])],
    ({ results }) => {
      assert.match(results.at(-1)![0]!.text, /does not belong to/)
      return [fix([{ kind: 'install_content', project: known.hit.slug }])]
    },
    [{ text: 'Gut.' }],
  )
  const talk = await quiet(await ask(id, 'Installier das'))
  assert.equal(german(talk.error ?? ''), '')
  const [step] = planOf(talk).steps
  assert.ok(step?.kind === 'install')
  assert.equal(step.name, `${known.hit.title} (${known.hit.slug})`)
  assert.ok(step.release)
  const helped = fitting.find(({ preview }) => preview!.files.length > 1)
  if (!helped) return
  brain([fix([{ kind: 'install_content', project: helped.hit.id }])])
  const [more] = planOf(await quiet(await ask(id, 'Und das'))).steps
  assert.ok(more?.kind === 'install')
  for (const file of helped.preview!.files.slice(1)) assert.ok(more.number!.includes(file.title), more.number!)
})

test('wer später beitritt, bleibt für den Anbieter trotzdem namenlos', async () => {
  const id = await up('Nachzügler')
  brain([{ text: 'Ja.' }], [{ call: 'read_console', input: { search: 'Player_1' } }], ({ results }) => [{ text: results.at(-1)![0]!.text }])
  const talk = await quiet(await ask(id, 'Alles gut?'))
  await say(id, 'testjoin Emily')
  await say(id, 'testline <Emily> sonnenblume')
  await say(id, 'testline Emily issued server command: /login sonnenblume')
  await until(async () => (await bench.emi.get<ServerDetail>(`servers/${id}`)).online.length === 1, 'Emily')
  const about = '[12:00:00 INFO]: <Emily> sonnenblume\n[12:00:00 INFO]: Emily issued server command: /login sonnenblume'
  const more = await quiet(await ask(id, 'Was war das?', { talk: talk.id, about }))
  assert.equal(german(more.error ?? ''), '')
  for (const word of ['Emily', 'sonnenblume']) assert.ok(!sentWords().includes(word), word)
  assert.match(textOf(more), /Emily joined the game/)
  const look = partsOf(more).find((part) => part.kind === 'look' && german(part.what).includes('Konsole'))
  assert.ok(look)
})

test('bricht die Verbindung beim Übernehmen ab, geht das Gespräch weiter', async () => {
  const id = await up('Abgerissen')
  brain([fix([{ kind: 'set_property', key: 'pvp', value: 'false' }])], ({ results }) => [{ text: results.at(-1)![0]!.text }], [
    { text: 'Weiter.' },
  ])
  const talk = await quiet(await ask(id, 'Mach PvP aus'))
  const { report } = bench.panel.logs
  bench.panel.logs.report = () => Promise.reject(new Refusal(503, 'Gerade nicht'))
  await accept(id, talk)
  const broken = await quiet(talk.id)
  bench.panel.logs.report = report
  assert.deepEqual([planOf(broken).state, german(planOf(broken).error!)], ['failed', 'Gerade nicht'])
  assert.match(textOf(broken), /could not finish or check it: Gerade nicht/)
  const more = await quiet(await ask(id, 'Und jetzt?', { talk: talk.id }))
  assert.deepEqual([textOf(more), more.error], ['Weiter.', null])
})

const mendWith = async (
  orders: Order[],
  answer: (method: string, path: string, body: unknown) => unknown,
  { restart = false, signal = new AbortController().signal, jobOf = () => null as Job | null } = {},
) => {
  const plan: AiPlan = {
    id: 'a',
    title: 'A',
    reason: 'B',
    steps: orders.map(({ change }) => ({ ...change, mark: 'open', error: null })),
    restart,
    state: 'open',
    stage: null,
    backup: null,
    error: null,
  }
  const { text, failed } = await createWorker({ jobOf }).mend({
    plan,
    orders,
    signal,
    veil: createVeil(),
    tell: () => undefined,
    call: (method, path, body) => Promise.resolve(answer(method, path, body) as never),
    save: () => Promise.resolve({ job: { id: 'sicherung', state: 'running' } as Job }),
  })
  return { plan, text, failed }
}
const QUIET_REPORT = { lines: [], crash: null }

test('hält jemand mitten im Stoppen an, läuft der Server danach wieder', async () => {
  const stop = new AbortController()
  let state = 'running'
  const done: string[] = []
  const change = { kind: 'property', key: 'pvp', value: 'false', before: 'true' } as const
  const { plan } = await mendWith(
    [{ change, find: '', replace: '' }],
    (method, path, body) => {
      if (path === 'report') return QUIET_REPORT
      if (path === '') return { ...PAPER, state, online: [], problem: null }
      if (method === 'PUT') done.push(path)
      if (path !== 'power') return null
      if ((body as { action: string }).action === 'start') {
        if (state !== 'stopped') throw new Refusal(409, 'Der Server stoppt gerade noch')
        state = 'running'
      } else {
        state = 'stopping'
        setTimeout(() => stop.abort(), 200)
        setTimeout(() => (state = 'stopped'), 1200)
      }
      return null
    },
    { restart: true, signal: stop.signal },
  )
  assert.deepEqual([state, plan.state, german(plan.error!), done], ['running', 'failed', 'Abgebrochen', []])
})

test('verschwindet das Backup mitten in der Arbeit, ändert die KI nichts', async () => {
  const done: string[] = []
  let asked = 0
  const jobOf = () => (++asked < 3 ? ({ id: 'sicherung', state: 'running' } as Job) : null)
  const change = { kind: 'rename', path: 'a.yml', name: 'b.yml' } as const
  const now = Date.now
  const begun = now()
  Date.now = () => begun + (now() - begun) * 20
  try {
    const { plan } = await mendWith(
      [{ change, find: '', replace: '' }],
      (_method, path) => {
        if (path.startsWith('files')) done.push(path)
        return path === 'report' ? QUIET_REPORT : { ...PAPER, state: 'stopped', online: [], problem: null }
      },
      { jobOf },
    )
    assert.deepEqual([plan.state, done], ['failed', []])
  } finally {
    Date.now = now
  }
})

test('gibt es inzwischen ein anderes Update als gezeigt, wird es nicht installiert', async () => {
  const change = { kind: 'update', path: 'plugins/a.jar', name: 'A', from: '1', to: '2' } as const
  const { plan, text } = await mendWith(
    [{ change, find: '', replace: '' }],
    (_method, path) => {
      if (path === 'content/update') throw new Error('Falsches Update')
      if (path === 'content') return { files: [{ path: change.path, update: { release: 'x', number: '3' } }] }
      return path === 'report' ? QUIET_REPORT : { ...PAPER, state: 'stopped', online: [], problem: null }
    },
    { jobOf: () => ({ id: 'sicherung', state: 'done' }) as Job },
  )
  assert.equal(plan.state, 'failed')
  assert.match(text, /hat sich inzwischen geändert/)
})

test('hat sich die Zeile seit dem Vorschlag geändert, bleibt die Datei, wie sie ist', async () => {
  const id = await bench.make({ name: 'Zeile' })
  const file = join(bench.folderOf(id), 'probe.yml')
  await writeFile(file, 'spawn: old\nlimit: 5\n')
  brain([fix([{ kind: 'edit_file', path: 'probe.yml', find: 'old', replace: 'new' }])], ({ results }) => [
    { text: results.at(-1)![0]!.text },
  ])
  const talk = await quiet(await ask(id, 'Stell das um'))
  await writeFile(file, 'keep: old\nlimit: 5\n')
  await accept(id, talk)
  const after = await quiet(talk.id)
  assert.match(textOf(after), /hat sich inzwischen geändert/)
  assert.equal((await bench.emi.get<{ text: string }>(`servers/${id}/files/text?path=probe.yml`)).text, 'keep: old\nlimit: 5\n')
})

test('mehr als drei Antworten auf einmal gibt es für niemanden', async () => {
  const ids = [await bench.make({ name: 'Eins' }), await bench.make({ name: 'Zwei' })]
  bench.services.minds.pause = 50
  brain([{ text: 'Das dauert eine ganze Weile, weil es viel zu erzählen gibt.' }])
  const running = [await ask(ids[0]!, 'A'), await ask(ids[0]!, 'B'), await ask(ids[1]!, 'C')]
  await assert.rejects(ask(ids[1]!, 'D'), /arbeitet noch/)
  bench.services.minds.pause = 0
  await Promise.all(running.map(quiet))
})

const PLACE: Place = { kind: 'anthropic', title: 'Claude', url: 'https://ki.example.com/v1', key: 'sk-ganz-geheim-1234' }
const withAnswer = async (answer: () => Response, place = PLACE) => {
  const real = globalThis.fetch
  globalThis.fetch = () => Promise.resolve(answer())
  try {
    let heard = ''
    return await askMind(place, {
      model: 'x',
      system: '',
      turns: [{ kind: 'person', text: 'Hallo' }],
      tools: [],
      signal: new AbortController().signal,
      onText: (text) => (heard += text),
    })
  } finally {
    globalThis.fetch = real
  }
}
const stream = (...events: object[]) =>
  new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })

test('eine abgerissene Antwort gilt nicht als vollständig', async () => {
  await assert.rejects(
    withAnswer(() =>
      stream(
        { type: 'message_start', message: {} },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Schalte auf keinen Fall' } },
      ),
    ),
    /ist abgerissen/,
  )
  await assert.rejects(
    withAnswer(() => stream({ type: 'response.output_text.delta', delta: 'Halb' }), { ...PLACE, kind: 'openai' }),
    /ist abgerissen/,
  )
})

test('wiederholt ein Anbieter den Schlüssel in seiner Fehlermeldung, sieht ihn niemand', async () => {
  const body = JSON.stringify({ error: { message: `Kein Zugriff mit ${PLACE.key} auf dieses Modell` } })
  await assert.rejects(
    withAnswer(() => new Response(body, { status: 403 })),
    (error: Error) => {
      assert.match(error.message, /Kein Zugriff mit … auf dieses Modell/)
      return true
    },
  )
})

test('ein Anbieter, der dauernd überlastet ist, wird von der nächsten KI vertreten', async () => {
  const id = await bench.make({ name: 'Vertretung' })
  await bench.emi.call('PUT', 'settings/ai/services', {
    kind: 'google',
    url: '',
    key: MIND_KEY,
    model: { id: 'gemini-helium', title: 'Gemini Helium' },
  })
  bench.services.minds.fail = (provider) =>
    provider === 'anthropic' ? { status: 529, body: { error: { type: 'overloaded_error', message: 'Overloaded' } } } : null
  brain([{ text: 'Ich springe ein.' }])
  const talk = await quiet(await ask(id, 'Hallo?'))
  bench.services.minds.fail = null
  assert.deepEqual([talk.service, textOf(talk), talk.error], ['Gemini', 'Ich springe ein.', null])
  const { services } = await bench.emi.get<AiSettings>('settings/ai')
  assert.deepEqual(
    services.map(({ problem }) => problem),
    [null, null],
  )
  await bench.emi.call('DELETE', `settings/ai/services/${services[1]!.id}`)
})

test('neue Zeilen der Konsole zählen auch, wenn sie schon voll ist', () => {
  const full = Array.from({ length: 2500 }, (_, index) => `Zeile ${index}`)
  assert.deepEqual(linesSince(full, [...full.slice(2), 'neu', 'auch neu']), ['neu', 'auch neu'])
  assert.deepEqual(linesSince(full, full), [])
  assert.deepEqual(linesSince([], ['neu']), ['neu'])
  assert.deepEqual(linesSince(['alt'], ['neu']), ['neu'])
})

test('ein kurzer Blick in die Konsole bleibt kurz, auch mit vielen Fehlern', () => {
  const lines = Array.from({ length: 500 }, (_, index) => `[12:00:00 ERROR]: Fehler ${index}`)
  for (const most of [5, 30, 40, 120]) assert.ok(condense(lines, most, 45_000).split('\n').length <= most + 4, String(most))
  const cut = condense(['password: Sonnenblume', ...Array.from({ length: 20 }, () => 'x'.repeat(30))], 200, 660)
  assert.ok(!cut.includes('Sonnenblume') || cut.includes('password: Sonnenblume'), cut)
})

test('die Tage der Übersicht stimmen auch um die Zeitumstellung', () => {
  const zone = process.env.TZ
  process.env.TZ = 'Europe/Berlin'
  try {
    const services = createAiServices(bench.panel.db)
    for (const now of [new Date(2026, 2, 30, 0, 30), new Date(2026, 9, 25, 23, 30), new Date(2026, 9, 26, 0, 30)]) {
      const days = services.settings(now.getTime()).days.map(({ day }) => day)
      assert.equal(new Set(days).size, 30)
      assert.equal(days.at(-1), `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${now.getDate()}`)
      for (const [index, day] of days.entries())
        if (index > 0) assert.equal(Date.parse(day) - Date.parse(days[index - 1]!), 24 * 60 * 60 * 1000, day)
    }
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
})

const FACTS = { code: 1, outOfMemory: false, memory: 3072, port: 25565, java: 21, files: ['mods/himmel-1.2.jar'] }
const fixOf = ({ fix }: Problem) => fix

test('ein Spieler legt die Ursache eines Absturzes nicht im Chat fest', () => {
  for (const line of [
    "[12:00:01] [Server thread/INFO]: <Emi> Mod ID: 'boese', Requested by: 'x', Expected range: 'y', Actual version: '[MISSING]'",
    '[12:00:01 INFO]: Emi issued server command: /say java.lang.OutOfMemoryError',
    '[12:00:01 INFO]: <Emi> was ist das für ein error, mein Passwort ist sonne',
  ]) {
    const found = diagnose([line], FACTS)
    assert.deepEqual([german(found.title), found.fix, found.line], ['Der Server hat sich unerwartet beendet', null, null], line)
  }
})

test('zur erlaubten Java-Version passt der Vorschlag, und unbeteiligte Mods bleiben an', () => {
  const java = (most: number) =>
    fixOf(diagnose([`Unsupported Java detected (67.0). Only up to Java ${most} is supported.`], FACTS)) as { java: number }
  assert.deepEqual(
    [8, 16, 18, 22, 25].map((most) => java(most).java),
    [8, 11, 17, 21, 25],
  )
  const culprit = (config: string, files: string[]) =>
    fixOf(diagnose([`Mixin apply failed ${config}.mixins.json:Probe`], { ...FACTS, files })) as { path: string } | null
  assert.equal(culprit('mod', FACTS.files), null)
  assert.equal(culprit('jar', FACTS.files), null)
  assert.equal(culprit('create', ['mods/create-addition-2.jar', 'mods/create-6.0.jar'])!.path, 'mods/create-6.0.jar')
})

test('wer nur die Einstellungen ändern darf, installiert über die Vorschläge nichts Beliebiges', async () => {
  const id = await bench.make({ name: 'Vorschläge' })
  await assert.rejects(bench.emi.post(`servers/${id}/advice/${encodeURIComponent('mod:rechtebuch')}`), /gibt es nicht/)
  await assert.rejects(bench.emi.post(`servers/${id}/advice/constructor`), /gibt es nicht/)
})

test('ein krummer Link öffnet die Demo trotzdem', () => {
  assert.equal(nameIn('#server/survival%20a'), 'server/survival a')
  assert.equal(nameIn('#100%'), '100%')
})
