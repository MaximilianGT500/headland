import { NO_SCORES } from '@shared/gifts.ts'
import { NO_PAGE } from '@shared/meeting.ts'
import type { ServerDetail, ServerSettings } from '@shared/types.ts'
import { send, useSend } from './api.ts'

const EMPTY = {
  note: '',
  macros: [],
  replies: [],
  rewards: [],
  kits: [],
  scores: NO_SCORES,
  post: false,
  page: NO_PAGE,
} satisfies Partial<ServerSettings>

export const settingsOf = (server: ServerDetail): ServerSettings => ({ ...EMPTY, ...server.settings })

export const useSettings = (server: ServerDetail) =>
  useSend(
    (patch: Partial<ServerSettings>) => send<{ restart: boolean }>('PUT', `servers/${server.id}`, { ...settingsOf(server), ...patch }),
    [`servers/${server.id}`, 'servers'],
  )
