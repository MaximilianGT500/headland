import type { ServerDetail, ServerSettings } from '@shared/types.ts'
import { send, useSend } from './api.ts'

const EMPTY = { note: '', macros: [], replies: [], rewards: [] } satisfies Partial<ServerSettings>

export const settingsOf = (server: ServerDetail): ServerSettings => ({ ...EMPTY, ...server.settings })

export const useSettings = (server: ServerDetail) =>
  useSend(
    (patch: Partial<ServerSettings>) => send<{ restart: boolean }>('PUT', `servers/${server.id}`, { ...settingsOf(server), ...patch }),
    [`servers/${server.id}`, 'servers'],
  )
