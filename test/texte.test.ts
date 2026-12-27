import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readCatalog, sameSlots, textsInCode, TRANSLATED } from '../scripts/texte.ts'

const texts = textsInCode()

for (const language of TRANSLATED)
  test(`${language}: jeder Text ist übersetzt und behält seine Platzhalter`, () => {
    const catalog = readCatalog(language)
    assert.deepEqual(
      [...texts.keys()].filter((key) => !catalog[key]),
      [],
      'ohne Übersetzung, siehe npm run texte',
    )
    assert.deepEqual(
      Object.keys(catalog).filter((key) => !texts.has(key)),
      [],
      'nicht mehr im Code, siehe npm run texte',
    )
    assert.deepEqual(
      Object.entries(catalog).filter(([key, text]) => !sameSlots(key, text) || text.includes('¦')),
      [],
      'andere Platzhalter als im Original',
    )
  })
