import { readFileSync } from 'node:fs'
import { createSpeech, isLanguage, type Catalog, type Language, type Speech, type Text } from '../shared/speech.ts'

const speeches = new Map<Language, Speech>()
let own: Language = isLanguage(process.env.HEADLAND_LANGUAGE) ? process.env.HEADLAND_LANGUAGE : 'de'

function catalogOf(language: Language): Catalog {
  if (language === 'de') return {}
  return JSON.parse(readFileSync(new URL(`../shared/languages/${language}.json`, import.meta.url), 'utf8')) as Catalog
}

export function speechOf(language: Language): Speech {
  const known = speeches.get(language) ?? createSpeech(language, catalogOf(language))
  speeches.set(language, known)
  return known
}

export const ownLanguage = () => own
export function setOwnLanguage(language: Language) {
  own = language
}

export const inOwn = (text: Text) => speechOf(own).say(text)
