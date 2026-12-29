import type { AiTalk } from '@shared/ai.ts'
import type { Language } from '@shared/speech.ts'
import type { Job, Overview, Server, ServerDetail } from '@shared/types.ts'

export type Scene = { t: number; talk: AiTalk }[]

export interface Recording {
  start: number
  length: number
  pictures: Record<string, string>
  firsts: Record<string, unknown[]>
  tape: { t: number; ch: string; d: unknown[] }[]
  tables: Record<string, (number | null)[][]>
  replies: Record<string, unknown>
  talks: Record<string, Scene>
}

export let recording: Recording

interface Shelf {
  recorded?: string
  catalog?: Record<string, string>
  pictures?: Record<string, string>
}
export const shelf = globalThis as Shelf

const version = document.currentScript instanceof HTMLScriptElement ? new URL(document.currentScript.src).search : ''

export function loadScript(address: string): Promise<void> {
  const script = document.createElement('script')
  script.src = `${address}${version}`
  return new Promise((done, fail) => {
    script.onload = () => done()
    script.onerror = () => fail(new Error(address))
    document.head.append(script)
  })
}

export async function loadRecording(language: Language) {
  await loadScript(`data/${language === 'de' ? 'de' : 'en'}.js`)
  recording = JSON.parse(shelf.recorded!) as Recording
  delete shelf.recorded
  if (location.protocol === 'file:') await loadScript('data/pictures.js')
  return recording
}

export function keyOf(path: string, query: URLSearchParams): string {
  const sorted = new URLSearchParams(query)
  sorted.sort()
  return `${path}${sorted.size > 0 ? `?${sorted}` : ''}`
}

export const addressOf = (name: string) => shelf.pictures?.[name] ?? `data/${name}`
export const replyOf = <T>(key: string) => recording.replies[key] as T
export const servers = () => replyOf<Server[]>('servers')
export const serverOf = (id: string) => servers().find((server) => server.id === id)!
export const detailOf = (id: string) => replyOf<ServerDetail>(`servers/${id}`)
export const overview = () => replyOf<Overview>('overview')
export const jobs = () => (recording.firsts.jobs ??= []) as Job[]
