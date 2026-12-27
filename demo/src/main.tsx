import './demo.css'
import { isLanguage } from '@shared/speech.ts'
import { preferred, remember, speak, speech } from '../../web/src/lib/i18n.ts'
import { moveClock } from './clock.ts'
import { loadRecording } from './data.ts'

async function open() {
  const asked = new URLSearchParams(location.search).get('lang')
  if (isLanguage(asked)) {
    remember(asked)
    history.replaceState(null, '', `${location.pathname}${location.hash}`)
  }
  const language = isLanguage(asked) ? asked : preferred(null, 'de')
  const [{ start }] = await Promise.all([loadRecording(language), speak(language)])
  document.documentElement.lang = speech.language
  moveClock(start)
  const { begin } = await import('./begin.ts')
  begin()
}

open().catch((error: unknown) => {
  console.error(error)
  document.querySelector('.splash span')!.textContent = 'Die Demo konnte ihre Daten nicht laden.'
})
