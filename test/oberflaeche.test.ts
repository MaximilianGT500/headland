import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryObserver, type PlaceholderDataFunction, type QueryClient } from '@tanstack/react-query'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { runInNewContext } from 'node:vm'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { STOPPED, type Job } from '../shared/types.ts'
import { createLive } from '../server/live.ts'
import { addLines, type LogLine } from '../web/src/lib/ansi.ts'
import { EMPTY_PLAN, writePlan } from '../web/src/lib/cron.ts'
import { diffOf } from '../web/src/lib/diff.ts'
import { leftOf } from '../web/src/lib/drafts.ts'
import { rich } from '../web/src/lib/i18n.ts'
import { tokensOf } from '../web/src/lib/tokens.ts'
import { visible, visibleLine } from '../web/src/lib/visible.ts'

const load = <T>(path: string) => import(new URL(`../web/src/${path}`, import.meta.url).href) as Promise<T>
const { forgetAnswers, keepWithin, queries } = await load<{
  forgetAnswers: () => void
  keepWithin: (path: string) => PlaceholderDataFunction<string>
  queries: QueryClient
}>('lib/api.ts')
const { onJobEnd, takeJobs, waitForJob } = await load<{
  onJobEnd: (listener: (job: Job) => void) => () => void
  takeJobs: (items: Job[], first: boolean) => void
  waitForJob: (id: string) => Promise<Job>
}>('lib/live.ts')

const job = (id: string, state: Job['state'] = 'running'): Job => ({
  id,
  server: 'a',
  title: 'Backup',
  state,
  quiet: false,
  step: '',
  progress: null,
  startedAt: 1,
  endedAt: null,
  error: null,
  result: null,
})
const shownAfter = (from: string, to: string) => {
  const optionsOf = (path: string) => ({ queryKey: [path, {}], placeholderData: keepWithin(path), enabled: false })
  queries.setQueryData([from, {}], 'Daten von vorher')
  const observer = new QueryObserver<string>(queries, optionsOf(from))
  const stop = observer.subscribe(() => undefined)
  observer.setOptions(optionsOf(to))
  const { data } = observer.getCurrentResult()
  stop()
  queries.clear()
  return data
}

test('die Seite eines Servers zeigt nie die Daten eines anderen', () => {
  assert.equal(shownAfter('servers/a/players', 'servers/b/players'), undefined)
  assert.equal(shownAfter('servers/a/players/emi', 'servers/a/players/mia'), undefined)
  assert.equal(shownAfter('catalog/paper/versions', 'catalog/purpur/versions'), 'Daten von vorher')
})

test('meldet sich jemand anderes an, sind die Antworten von vorher weg', () => {
  queries.setQueryData(['session', {}], { me: { id: 'emi' } })
  queries.setQueryData(['servers', {}], [{ id: 'geheim' }])
  forgetAnswers()
  assert.equal(queries.getQueryData(['servers', {}]), undefined)
  assert.notEqual(queries.getQueryData(['session', {}]), undefined)
  queries.clear()
})

test('ein Vorgang, der bei getrennter Leitung endet, gilt nach dem Verbinden als beendet', async () => {
  const over: string[] = []
  const stop = onJobEnd(({ id, state }) => over.push(`${id} ${state}`))
  takeJobs([job('alt', 'done'), job('eins'), job('zwei')], true)
  const [one, two] = [waitForJob('eins'), waitForJob('zwei')]
  takeJobs([job('alt', 'done'), job('eins', 'done'), job('fremd', 'done')], true)
  assert.equal((await one).state, 'done')
  assert.equal((await two).state, 'failed')
  assert.equal((await two).error, STOPPED)
  assert.deepEqual(over, ['eins done', 'zwei failed'])
  takeJobs([job('drei', 'done')], false)
  assert.deepEqual(over.slice(2), ['drei done'])
  stop()
})

test('ein langer Vorgang bleibt sichtbar, auch wenn viele kurze nach ihm enden', async () => {
  takeJobs([job('lang'), ...Array.from({ length: 80 }, (_, index) => job(`kurz${index}`, 'done'))], true)
  const waiting = waitForJob('lang')
  takeJobs([job('lang', 'done')], false)
  assert.equal((await waiting).state, 'done')
})

test('unsichtbare Zeichen und Richtungszeichen stehen im Vorschlag der KI im Klartext', () => {
  assert.equal(visible('say hallo\u202e po Emi'), 'say hallo⟨U+202E⟩ po Emi')
  assert.equal(visible('op\u200b Emi\r\u001b[8m\u{e0041}'), 'op⟨U+200B⟩ Emi⟨U+000D⟩⟨U+001B⟩[8m⟨U+E0041⟩')
  assert.equal(visible('eins\n\tzwei'), 'eins\n\tzwei')
  assert.equal(visibleLine('true\nenable-rcon=true'), 'true⟨U+000A⟩enable-rcon=true')
  assert.equal(visible('1\u200d❤️\u200d\u200d'), '1⟨U+200D⟩❤️⟨U+200D⟩⟨U+200D⟩')
  for (const plain of ['§aWillkommen auf Mias Server', '❤️ 👨‍👩‍👧 👍🏽 1️⃣', 'Grüße, 日本, שלום']) assert.equal(visible(plain), plain)
})

test('ein Vergleich meldet andere Zeilenenden nicht als Änderung', () => {
  const lines = diffOf('eins\r\nzwei\r\n', 'eins\ndrei\n')
  assert.deepEqual(
    lines.map(({ kind, text }) => `${kind} ${text}`),
    ['same eins', 'less zwei', 'more drei', 'same '],
  )
})

test('eine Zeile mit sehr vielen Leerzeichen hält den Editor nicht auf', () => {
  const begun = performance.now()
  assert.equal(tokensOf(`a${' '.repeat(190_000)}`, 'data')[0]![0], 'plain')
  assert.ok(performance.now() - begun < 500)
  assert.deepEqual(tokensOf('  level-name : welt=1', 'data'), [
    ['key', '  level-name :'],
    ['value', ' welt=1'],
  ])
})

test('ohne Uhrzeit entsteht kein Zeitplan um Mitternacht', () => {
  assert.equal(writePlan({ ...EMPTY_PLAN, time: '' }), '')
  assert.equal(writePlan({ ...EMPTY_PLAN, rhythm: 'weekly', time: '' }), '')
  assert.equal(writePlan({ ...EMPTY_PLAN, rhythm: 'hourly', time: '' }), '0 */6 * * *')
  assert.equal(writePlan({ ...EMPTY_PLAN, time: '00:05' }), '5 0 * * *')
})

test('was beim Speichern weitergetippt wurde, bleibt als Änderung stehen', () => {
  assert.deepEqual(leftOf<Record<string, string>>({ name: 'Emis Welt', note: 'neu' }, { name: 'Emi', note: 'neu' }), { name: 'Emis Welt' })
  assert.deepEqual(leftOf({ name: 'Emi' }, { name: 'Emi' }), {})
})

test('eine Benachrichtigung öffnet nur Seiten von Headland', async () => {
  const script = await readFile(join(import.meta.dirname, '../web/public/sw.js'), 'utf8')
  const opened = async (to: string | undefined) => {
    const listeners = new Map<string, (event: object) => void>()
    const found: string[] = []
    const self = {
      location: { origin: 'https://panel.example.com' },
      addEventListener: (name: string, listener: (event: object) => void) => listeners.set(name, listener),
      clients: { matchAll: async () => [], openWindow: async (address: string) => found.push(address) },
    }
    runInNewContext(script, { self, URL })
    let done: Promise<unknown> | undefined
    listeners.get('notificationclick')!({
      notification: { close: () => undefined, data: { to } },
      waitUntil: (work: Promise<unknown>) => (done = work),
    })
    await done
    return found[0]
  }
  assert.equal(await opened('/server/a'), 'https://panel.example.com/server/a')
  assert.equal(await opened(undefined), 'https://panel.example.com/')
  assert.equal(await opened('https://boese.example/anmelden'), 'https://panel.example.com/')
  assert.equal(await opened('//boese.example'), 'https://panel.example.com/')
})

test('wer die Konsole genau beim Eintreffen einer Zeile öffnet, sieht sie nur einmal', async () => {
  const live = createLive()
  const ring = [{ seq: 1, text: '[12:00:00 INFO]: Start' }]
  live.opens('console', () => [...ring])
  let lines: LogLine[] = []
  const join = () =>
    live.join(
      {
        readyState: 1,
        close: () => undefined,
        send: (text: string) => {
          const { d, first } = JSON.parse(text) as { d?: typeof ring; first?: typeof ring }
          lines = addLines(lines, first ? [{ seq: 0, text: '' }, ...first] : d!, 1500)
        },
      } as never,
      { user: 'emi', may: () => true, sees: () => true },
    )
  join().message('{"sub":"console:a"}')
  ring.push({ seq: 2, text: '[12:00:01 INFO]: Done' })
  live.publish('console:a', ring[1])
  lines = []
  join().message('{"sub":"console:a"}')
  await new Promise((done) => setTimeout(done, 120))
  assert.deepEqual(
    lines.map(({ seq }) => seq),
    [1, 2],
  )
  lines = addLines(
    lines,
    [
      { seq: 0, text: '' },
      { seq: 3, text: '[12:00:02 INFO]: Neu' },
    ],
    1500,
  )
  assert.deepEqual(
    lines.map(({ seq }) => seq),
    [3],
  )
})

test('ein Kalendertag bleibt in jeder Zeitzone derselbe', async () => {
  const script = `
    const { date, dateShort } = await import(${JSON.stringify(new URL('../web/src/lib/format.ts', import.meta.url).href)})
    console.log([date('2026-12-25'), dateShort('2026-03-29'), date(Date.UTC(2026, 11, 25, 12))].join('|'))`
  for (const TZ of ['America/Los_Angeles', 'Europe/Berlin', 'Pacific/Auckland', 'America/Santiago']) {
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ } })
    const [day, short, moment] = stdout.trim().split('|')
    assert.match(day!, /^25\. Dez/, TZ)
    assert.match(short!, /^29\. März/, TZ)
    assert.match(moment!, TZ === 'Pacific/Auckland' ? /^26\./ : /^25\./, TZ)
  }
})

test('spitze Klammern in fremden Namen legen keine Seite lahm', () => {
  const shown = (text: string) => renderToStaticMarkup(createElement('p', null, rich(text, [createElement('b')])))
  assert.equal(shown('Version <0>1.0</0>'), '<p>Version <b>1.0</b></p>')
  assert.equal(shown('Version <0>1.0<3>x</3><4/></0>'), '<p>Version <b>1.0&lt;3&gt;x&lt;/3&gt;&lt;4/&gt;</b></p>')
  assert.equal(shown('Version 1.0<3>x</3><4/>'), '<p>Version 1.0&lt;3&gt;x&lt;/3&gt;&lt;4/&gt;</p>')
  assert.equal(shown('<0><img src=x onerror=alert(1)></0>'), '<p><b>&lt;img src=x onerror=alert(1)&gt;</b></p>')
})

test('ein Link mit einem Skript als Adresse führt nichts aus', () => {
  for (const href of ['javascript:alert(1)', ' java\nscript:alert(1)', 'JAVASCRIPT:alert(1)'])
    assert.match(renderToStaticMarkup(createElement('a', { href }, 'x')), /React has blocked a javascript: URL/)
})
