import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { ContentState, Job, ServerDetail, Task, Template } from '../shared/types.ts'
import { LANGUAGE_IDS, packCatalog, createSpeech, shortOf } from '../shared/speech.ts'
import { readCatalog, textsInCode } from '../scripts/texte.ts'
import { readPages } from '../scripts/wege.ts'
import { createShell, needsOf, spokenIn } from '../server/shell.ts'
import { emptyFolder, openBench, PASSWORD, type Bench } from './werkzeug.ts'

let bench: Bench
let survival = ''
before(async () => {
  bench = await openBench()
  survival = await bench.make()
})
after(() => bench.close())

test('aus einem Server wird eine Vorlage, ohne Welt, Port und Passwörter', async () => {
  const before = await bench.emi.get<ServerDetail>(`servers/${survival}`)
  const { settings } = before
  await bench.emi.call('PUT', `servers/${survival}`, { ...settings, sleep: 30, keepDaily: 12 })
  await bench.emi.call('PUT', `servers/${survival}/properties`, { difficulty: 'hard', 'rcon.password': 'geheim', motd: 'Nur hier' })
  await bench.emi.post(`servers/${survival}/tasks`, {
    name: 'Nachts neu starten',
    on: true,
    trigger: { kind: 'cron', cron: '0 4 * * *' },
    steps: [{ kind: 'restart', warn: 5 }],
  })
  await bench.emi.post('templates', { name: 'Runde', text: 'Für Freunde', server: survival })
  const [template] = await bench.emi.get<Template[]>('templates')
  assert.equal(template!.version, null)
  assert.equal(template!.plan.properties.difficulty, 'hard')
  assert.ok(!('rcon.password' in template!.plan.properties) && !('motd' in template!.plan.properties))
  assert.ok(!('port' in template!.plan.settings))

  const id = await bench.make({ name: 'Zweiter', template: template!.id })
  const made = await bench.emi.get<ServerDetail>(`servers/${id}`)
  assert.equal(made.settings.sleep, 30)
  assert.equal(made.settings.keepDaily, 12)
  assert.equal(made.settings.name, 'Zweiter')
  assert.notEqual(made.settings.port, settings.port)
  assert.match(await readFile(join(bench.folderOf(id), 'server.properties'), 'utf8'), /^difficulty=hard$/m)
  assert.deepEqual(
    (await bench.emi.get<Task[]>(`servers/${id}/tasks`)).map(({ name }) => name),
    ['Nachts neu starten'],
  )
  await assert.rejects(bench.emi.post('templates', { name: 'runde', server: survival }), /gibt es schon/)
})

test('Mods und Plugins kommen aus der Vorlage mit', async () => {
  const from = await bench.make({ name: 'Mit Mods', software: 'fabric' })
  await bench.finished(
    await bench.emi.post<{ job: Job }>(`servers/${from}/content`, { source: 'modrinth', project: 'Mueh0003', release: null }),
  )
  const { id: template } = await bench.emi.post<{ id: string }>('templates', { name: 'Mit Mods', server: from })
  const { files } = await bench.emi.get<ContentState>(`servers/${from}/content`)
  const id = await bench.make({ name: 'Auch mit Mods', software: 'fabric', template })
  const { files: there } = await bench.emi.get<ContentState>(`servers/${id}/content`)
  assert.ok(files.length > 0)
  assert.deepEqual(
    there.map(({ name }) => name),
    files.map(({ name }) => name),
  )
  await bench.emi.call('DELETE', `templates/${template}`)
})

test('Vorlagen sieht nur, wer Server anlegen darf', async () => {
  await bench.emi.post('users', { name: 'Lea', password: PASSWORD, admin: false, servers: [{ id: survival, level: 'manage' }] })
  const lea = bench.visitor()
  await lea.post('session', { name: 'Lea', password: PASSWORD })
  await assert.rejects(lea.get('templates'), /fehlt dir das Recht/)
  await bench.emi.post('users', { name: 'Mia', password: PASSWORD, admin: false, servers: [], quota: { servers: 1, memory: 4096 } })
  const mia = bench.visitor()
  await mia.post('session', { name: 'Mia', password: PASSWORD })
  assert.equal((await mia.get<Template[]>('templates')).length, 1)
  await assert.rejects(mia.post('templates', { name: 'Eigene', server: survival }), /fehlt dir das Recht/)
})

test('Kurze Kataloge übersetzen wie die langen, kein Kürzel ist doppelt', () => {
  const texts = [...textsInCode().keys()]
  assert.equal(new Set(texts.map(shortOf)).size, texts.length)
  for (const language of LANGUAGE_IDS.filter((entry) => entry !== 'de')) {
    const catalog = readCatalog(language)
    const [long, short] = [createSpeech(language, catalog), createSpeech(language, packCatalog(catalog))]
    for (const text of texts) assert.equal(short.say(text), long.say(text))
    assert.equal(short.say('Mein Server'), 'Mein Server')
  }
})

test('Die Seite bringt ihre ersten Daten mit und verrät dabei nichts Falsches', async () => {
  const { path, remove } = await emptyFolder()
  await mkdir(path, { recursive: true })
  await writeFile(join(path, 'index.html'), '<html><head></head><body><div id="root"></div></body></html>')
  await writeFile(
    join(path, 'wege.json'),
    JSON.stringify({ pages: { '*': ['/a.js'], '/server/$id': ['/b.js'] }, languages: { en: ['/en.js'] } }),
  )
  const shell = createShell(path)
  const asked: string[] = []
  const page = await shell('/server/abcd1234', 'en', { me: { name: '</script><script>alert(1)' } }, (need) => {
    asked.push(need)
    return need === 'servers' ? Promise.resolve([]) : Promise.reject(new Error('weg'))
  })
  assert.deepEqual(asked, ['servers', 'servers/abcd1234'])
  assert.ok(!page.includes('</script><script>alert'))
  for (const file of ['/a.js', '/b.js', '/en.js']) assert.ok(page.includes(`href="${file}"`))
  const data = JSON.parse(/type="application\/json">(.*?)<\/script>/s.exec(page)![1]!) as Record<string, unknown>
  assert.deepEqual(Object.keys(data), ['session', 'servers'])
  const door = await shell('/server/abcd1234', 'de', { me: null }, null)
  assert.ok(!door.includes('/b.js'))
  await rm(path, { recursive: true, force: true })
  await remove()
  assert.deepEqual(needsOf('/konto'), ['servers'])
  assert.equal(spokenIn('xx, pl;q=0.2, fr;q=0.8'), 'fr')
  assert.ok(readPages().length > 30)
})

test('Antworten kommen gepackt, so wie der Browser es versteht', async () => {
  const cookie = bench.emi.cookie()
  const ask = (encoding: string) =>
    bench.app.request('/api/admin', { headers: { cookie, ...(encoding ? { 'accept-encoding': encoding } : {}) } })
  assert.equal((await ask('gzip, deflate, br, zstd')).headers.get('content-encoding'), 'zstd')
  assert.equal((await ask('gzip, br')).headers.get('content-encoding'), 'br')
  assert.equal((await ask('br;q=0, gzip')).headers.get('content-encoding'), 'gzip')
  const plain = await ask('')
  assert.equal(plain.headers.get('content-encoding'), null)
  assert.ok(((await plain.json()) as { checks: unknown[] }).checks)
})
