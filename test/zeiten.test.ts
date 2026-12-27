import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expired, skipper } from '../server/backups.ts'
import { nextRun, parseCron } from '../server/cron.ts'
import { spoken, warningsFor } from '../server/tasks.ts'
import { codeAt, matchingStep, otpAddress, toBase32 } from '../server/totp.ts'
import { createSpeech } from '../shared/speech.ts'
import { readPlan, sayPlan, writePlan } from '../web/src/lib/cron.ts'

process.env.TZ = 'Europe/Berlin'
const { say: german } = createSpeech('de')
const HOUR = 60 * 60 * 1000
const after = (cron: string, from: string) => new Date(nextRun(parseCron(cron), new Date(from).getTime())!).toString().slice(0, 21)

test('ein täglicher Zeitplan trifft die nächste passende Uhrzeit', () => {
  assert.equal(after('0 4 * * *', '2026-12-25T03:59:30'), 'Fri Dec 25 2026 04:00')
  assert.equal(after('0 4 * * *', '2026-12-25T04:00:00'), 'Sat Dec 26 2026 04:00')
  assert.equal(after('*/15 8-9 * * 1-5', '2026-12-25T09:50:00'), 'Mon Dec 28 2026 08:00')
})

test('Tag und Wochentag zusammen heißen das eine oder das andere', () => {
  assert.equal(after('0 0 1 * 1', '2026-12-25T00:00:00'), 'Mon Dec 28 2026 00:00')
  assert.equal(after('0 0 29 2 *', '2026-12-25T00:00:00'), 'Tue Feb 29 2028 00:00')
})

test('die Umstellung der Uhr hält keinen Zeitplan auf', () => {
  assert.equal(after('30 2 * * *', '2027-03-28T00:00:00'), 'Mon Mar 29 2027 02:30')
  assert.equal(after('0 3 * * *', '2027-10-31T00:30:00'), 'Sun Oct 31 2027 03:00')
})

test('ein falscher Zeitplan sagt, welcher Teil nicht geht', () => {
  assert.throws(() => parseCron('0 25 * * *'), /Stunde: „25“ geht nicht/)
  assert.throws(() => parseCron('0 4 * *'), /fünf Teile/)
})

test('die Oberfläche übersetzt Zeitpläne in Sätze und zurück', () => {
  for (const cron of ['0 4 * * *', '30 5 * * 0', '0 */6 * * *', '5 4 1 * *']) assert.equal(writePlan(readPlan(cron)), cron)
  assert.equal(sayPlan('30 5 * * 0'), 'Jeden Sonntag um 05:30')
  assert.equal(sayPlan('0 */6 * * *'), 'Alle 6 Stunden')
  assert.equal(sayPlan('5 4 1 * *'), 'Cron 5 4 1 * *')
})

test('Aufräumen behält letzte, tägliche und wöchentliche Backups', () => {
  const start = new Date('2026-12-25T12:00:00').getTime()
  const backups = Array.from({ length: 40 }, (_, index) => ({ id: String(index), at: start - index * 12 * HOUR, kept: index === 39 }))
  const gone = new Set(expired(backups, { last: 3, daily: 4, weekly: 2 }))
  const left = backups.filter(({ id }) => !gone.has(id)).map(({ id }) => Number(id))
  assert.deepEqual(left, [0, 1, 2, 4, 6, 10, 39])
})

test('ein einzelnes Backup bleibt immer', () => {
  assert.deepEqual(expired([{ id: 'a', at: 1, kept: false }], { last: 0, daily: 0, weekly: 0 }), [])
})

test('Muster lassen Ordner und Dateien aus dem Backup weg', () => {
  const skip = skipper('dynmap/web\n*.bak, world/**/alt')
  assert.ok(skip('dynmap/web/tiles/a.png'))
  assert.ok(skip('notiz.bak'))
  assert.ok(skip('world/region/alt/r.0.0.mca'))
  assert.ok(!skip('dynmap/webseite.txt'))
  assert.ok(!skip('plugins/notiz.txt'))
})

test('vor einem Neustart warnt der Server in immer kürzeren Abständen', () => {
  const warnings = warningsFor(300)
  assert.equal(warnings[0]!.left, 300)
  assert.equal(
    warnings.reduce((sum, { wait }) => sum + wait, 0),
    300,
  )
  assert.deepEqual(
    warnings.map(({ left }) => left),
    warnings.map(({ left }) => left).toSorted((a, b) => b - a),
  )
  assert.equal(german(spoken(60)), '1 Minute')
  assert.equal(german(spoken(10)), '10 Sekunden')
})

test('die Zahlen für den zweiten Faktor stimmen mit RFC 6238 überein', () => {
  const secret = toBase32(Buffer.from('12345678901234567890'))
  assert.equal(codeAt(secret, Math.floor(59 / 30)), '287082')
  assert.equal(codeAt(secret, Math.floor(1111111109 / 30)), '081804')
  assert.equal(matchingStep(secret, '287 082', 59_000), 1)
  assert.equal(matchingStep(secret, '287082', 200_000), null)
  assert.match(otpAddress(secret, 'Emi', 'Headland'), /^otpauth:\/\/totp\/Headland%3AEmi\?secret=[A-Z2-7]{32}&issuer=Headland/)
})
