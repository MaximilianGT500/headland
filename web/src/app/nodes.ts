import type { MainState, NodeInfo } from '@shared/types.ts'
import { useApi } from '../lib/api.ts'
import { t } from '../lib/i18n.ts'
import { has, isStaff } from './nav.ts'
import { useMe } from './session.tsx'

export function useNodes() {
  const me = useMe()
  return useApi<NodeInfo[]>('nodes', {}, has(me, 'nodes') || has(me, 'create'), 30_000)
}

export const MAIN = 'haupt'
export function useMain() {
  const me = useMe()
  return useApi<MainState>('main', {}, isStaff(me) || has(me, 'create'))
}
export const useMainName = () => useMain().data?.name ?? t`Hauptrechner`
export function useHomeless(): boolean {
  const main = useMain().data
  const nodes = useNodes().data
  return main?.alone === true && nodes?.length === 0
}
export const placeOptions = (nodes: NodeInfo[], main: MainState | undefined) => [
  ...(main?.alone ? [] : [{ value: MAIN, label: main?.name ?? t`Hauptrechner` }]),
  ...nodes.map(({ id, name, up }) => ({ value: id, label: up ? name : t`${name}, nicht erreichbar` })),
]
