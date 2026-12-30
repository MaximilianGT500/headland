import type { Words } from '@shared/types.ts'
import { useApi } from './api.ts'
import { wanted } from './i18n.ts'

type Kind = Exclude<keyof Words, 'version' | 'placed' | 'advancement' | 'brew' | 'wear'>

const plain = (id: string) => {
  const text = id.replace(/^[\w.-]+:/, '').replaceAll('_', ' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export interface Names {
  words: Words | null
  nameOf: (kind: Kind, id: string) => string
}

export function useNames(server: string, on = true): Names {
  const words = useApi<Words | null>(`servers/${server}/words`, { language: wanted }, on).data ?? null
  return {
    words,
    nameOf: (kind, id) => {
      const key = id.replace(/^minecraft:/, '')
      const other = kind === 'item' ? 'block' : kind === 'block' ? 'item' : kind
      return words?.[kind][key] ?? words?.[other][key] ?? plain(id)
    },
  }
}
