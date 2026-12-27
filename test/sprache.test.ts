import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readCatalog, TRANSLATED } from '../scripts/texte.ts'
import { createSpeech, inner, isLanguage, m, packText, unpackText } from '../shared/speech.ts'

const german = createSpeech('de')
const english = createSpeech('en', readCatalog('en'))
const french = createSpeech('fr', readCatalog('fr'))

test('Der deutsche Text ist der Schlüssel, ein Hinweis hinter ¦ bleibt unsichtbar', () => {
  assert.equal(german.say(m`Server anlegen`), 'Server anlegen')
  assert.equal(english.say(m`Server anlegen`), 'Create server')
  assert.equal(german.say(m`Treffer¦mehrere`), 'Treffer')
  assert.equal(english.say(m`Treffer¦mehrere`), 'Results')
})

test('Namen von Nutzern werden nie übersetzt, eingesetzte Texte schon', () => {
  assert.equal(english.say(m`${'Karte'} läuft`), 'Karte is running')
  assert.equal(english.say(m`Gescheitert: ${inner(m`Welt löschen`)}`), 'Failed: Delete world')
  assert.equal(english.say(m`${inner(m`Den Server`)} gibt es nicht mehr`), 'The server no longer exists')
})

test('Mehrzahl folgt den Regeln der Sprache', () => {
  assert.equal(german.plural(1, 'Spieltag', 'Spieltage'), '1 Spieltag')
  assert.equal(english.say({ n: 1, one: 'Treffer', many: 'Treffer¦mehrere' }), '1 result')
  assert.equal(english.say({ n: 3, one: 'Treffer', many: 'Treffer¦mehrere' }), '3 results')
  assert.equal(french.say({ n: 0, one: 'Treffer', many: 'Treffer¦mehrere' }), '0 résultat')
})

test('Polnisch kennt mehr als eine Mehrzahl', () => {
  const polish = createSpeech('pl', readCatalog('pl'))
  const servers = (n: number) => polish.say({ n, one: 'Server', many: 'Server¦mehrere' })
  assert.deepEqual([1, 3, 5, 22, 25].map(servers), ['1 serwer', '3 serwery', '5 serwerów', '22 serwery', '25 serwerów'])
  assert.equal(polish.say(m`Server¦mehrere`), 'Serwery')
  assert.equal(polish.plural(5, polish.look('Chunk'), polish.look('Chunks')), '5 chunków')
})

test('Zahlen und Größen haben das Format der Sprache', () => {
  assert.equal(german.count(12_345), '12.345')
  assert.equal(english.count(12_345), '12,345')
  assert.equal(german.bytes(1.5 * 1024 ** 3), '1,5\u00a0GB')
  assert.equal(french.bytes(1.5 * 1024 ** 3), '1,5\u202fGo')
})

test('Gespeicherte Texte lassen sich später in jeder Sprache lesen', () => {
  const stored = packText(m`Vor ${inner(m`Wartung`)} ${'26.4.1'}`)
  assert.equal(german.say(unpackText(stored)), 'Vor Wartung 26.4.1')
  assert.equal(english.say(unpackText(stored)), 'Before Maintenance 26.4.1')
  assert.equal(unpackText('{"kein": "Text"}'), '{"kein": "Text"}')
  assert.equal(packText(null), null)
})

test('Jede Sprache kennt sich selbst', () => {
  assert.deepEqual(TRANSLATED, ['en', 'fr', 'es', 'it', 'nl', 'pl', 'pt'])
  assert.ok(isLanguage('de') && isLanguage('nl') && !isLanguage('xx') && !isLanguage('toString'))
})
