import type { DiscordInfo, DiscordWish } from '@shared/discord.ts'
import type { Work } from './base.ts'
import { replyOf } from './data.ts'

const infoOf = () => replyOf<DiscordInfo>('discord')
const without = (server: string) => infoOf().links.filter((link) => link.server !== server)

export const DISCORD: Record<string, Work> = {
  'PUT discord/links/*': (wish: DiscordWish, server) => {
    infoOf().links = [...without(server!), { ...wish, server: server!, problem: null }]
  },
  'DELETE discord/links/*': (_: unknown, server) => {
    infoOf().links = without(server!)
  },
  'DELETE discord': () => {
    Object.assign(infoOf(), { state: 'off', problem: null, app: null, guilds: [], links: [] } satisfies Partial<DiscordInfo>)
  },
}
