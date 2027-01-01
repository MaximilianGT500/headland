import { createMemoryHistory } from '@tanstack/react-router'
import { router } from '../../web/src/router.tsx'
import { start } from '../../web/src/start.tsx'
import { buildFrame } from './frame.ts'
import { watchContests } from './contests.ts'
import { watchGate } from './gate.ts'
import { nameIn } from './names.ts'
import { rollTape } from './wire.ts'

const HOME = 'uebersicht'
const pathOf = (hash: string) => {
  const name = nameIn(hash)
  return name === '' || name === HOME ? '/' : `/${name}`
}

export function begin() {
  buildFrame()
  rollTape()
  watchContests()
  watchGate()
  const history = createMemoryHistory({ initialEntries: [pathOf(location.hash)] })
  history.subscribe(() => {
    const name = history.location.pathname.slice(1) || HOME
    if (location.hash !== `#${name}` && !(location.hash === '' && name === HOME)) location.hash = name
  })
  addEventListener('hashchange', () => {
    const path = pathOf(location.hash)
    if (path !== history.location.pathname) void router.navigate({ to: path })
  })
  start(history)
}
