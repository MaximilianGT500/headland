import { m } from '@shared/speech.ts'
import type { VoiceState } from '@shared/types.ts'
import { Refused, type Work } from './base.ts'
import { detailOf, recording, servers } from './data.ts'
import { addContent, makeFolder, saveText } from './files.ts'
import { awake, changed, work } from './wire.ts'

const PROJECT = { source: 'modrinth', project: '9eGKb6K1' } as const
const VERSION = '2.6.0'
const FIRST_PORT = 24_454
const FOLDER = 'voicechat'
const FILE = 'voicechat-server.properties'

const stateOf = (id: string) => recording.replies[`servers/${id}/voice`] as VoiceState | undefined
const placeOf = (id: string) => (detailOf(id).software === 'fabric' ? 'config' : 'plugins')

function ownFile(id: string) {
  const state = stateOf(id)
  const known = servers().find((server) => stateOf(server.id)?.file)
  if (!state?.version || state.file || !known) return
  const from = new URLSearchParams({ path: stateOf(known.id)!.file! })
  const { text } = recording.replies[`servers/${known.id}/files/text?${from}`] as { text: string }
  const path = `${placeOf(id)}/${FOLDER}`
  makeFolder(id, { path: placeOf(id), name: FOLDER })
  state.file = `${path}/${FILE}`
  saveText(id, { path: state.file, text: text.replace(/^port=.*$/m, `port=${state.port}`) })
  changed(`servers/${id}/voice`)
}
awake.push(ownFile)

function freePort() {
  const taken = new Set(servers().flatMap(({ id }) => detailOf(id).settings.extraPorts.map(({ port }) => port)))
  let port = FIRST_PORT
  while (taken.has(port)) port++
  return port
}

function openPort(id: string) {
  const state = stateOf(id)!
  const { settings } = detailOf(id)
  if (!settings.extraPorts.some(({ port, protocol }) => port === state.port && protocol === 'udp'))
    settings.extraPorts.push({ port: state.port, protocol: 'udp', note: 'Voice Chat' })
  state.open = true
  changed(`servers/${id}/voice`, `servers/${id}`)
}

export const VOICE: Record<string, Work> = {
  'POST servers/*/voice': (_: unknown, id) => {
    const state = stateOf(id!)
    if (!state) throw new Refused(409, m`Ein Proxy kann das nicht`)
    return work(id!, m`Sprachchat einrichten`, [m`Lädt herunter`, m`Legt die Dateien ab`], () => {
      addContent(id!, PROJECT, VERSION)
      Object.assign(state, { version: VERSION, port: freePort() } satisfies Partial<VoiceState>)
      openPort(id!)
    })
  },
  'POST servers/*/voice/port': (_: unknown, id) => openPort(id!),
}
