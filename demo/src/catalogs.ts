import type { Catalog, Language } from '@shared/speech.ts'
import { loadScript, shelf } from './data.ts'

export async function catalogOf(language: Language): Promise<Catalog | null> {
  if (language === 'de') return {}
  await loadScript(`languages/${language}.js`).catch(() => undefined)
  return shelf.catalog ?? null
}
