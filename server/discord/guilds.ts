import type { DiscordChannel, DiscordGuild, DiscordRole } from '../../shared/discord.ts'
import { m, type Text } from '../../shared/speech.ts'

const ADMIN = 1n << 3n
const WANTED: [bit: bigint, text: Text][] = [
  [1n << 10n, m`Kanal ansehen`],
  [1n << 11n, m`Nachrichten senden`],
  [1n << 14n, m`Links einbetten`],
  [1n << 16n, m`Nachrichtenverlauf anzeigen`],
  [1n << 29n, m`Webhooks verwalten`],
]
export const PERMISSIONS = WANTED.reduce((all, [bit]) => all | bit, 1n << 31n).toString()
const TEXT = 0
const NEWS = 5
const GROUP = 4

interface RawRole {
  id: string
  name: string
  permissions: string
  position: number
  color?: number
  managed?: boolean
}
interface RawChannel {
  id: string
  type: number
  name?: string
  position?: number
  parent_id?: string | null
  guild_id?: string
  permission_overwrites?: { id: string; type: number; allow: string; deny: string }[]
}
interface RawMember {
  user?: { id: string }
  roles: string[]
}
interface RawGuild {
  id: string
  name: string
  icon?: string | null
  unavailable?: boolean
  roles: RawRole[]
  channels: RawChannel[]
  members: RawMember[]
}

interface Guild {
  id: string
  name: string
  icon: string | null
  roles: Map<string, RawRole>
  channels: Map<string, RawChannel>
  mine: string[]
}

const byPosition = <T extends { position?: number }>(a: T, b: T) => (a.position ?? 0) - (b.position ?? 0)

export function rightsIn({ id, roles, mine }: Pick<Guild, 'id' | 'roles' | 'mine'>, bot: string, channel: RawChannel): bigint {
  let rights = [id, ...mine].reduce((all, role) => all | BigInt(roles.get(role)?.permissions ?? 0), 0n)
  if (rights & ADMIN) return ~0n
  const rules = channel.permission_overwrites ?? []
  const apply = (list: typeof rules) => {
    rights &= ~list.reduce((all, { deny }) => all | BigInt(deny), 0n)
    rights |= list.reduce((all, { allow }) => all | BigInt(allow), 0n)
  }
  apply(rules.filter((rule) => rule.id === id))
  apply(rules.filter((rule) => rule.type === 0 && rule.id !== id && mine.includes(rule.id)))
  apply(rules.filter((rule) => rule.type === 1 && rule.id === bot))
  return rights
}

export type Guilds = ReturnType<typeof createGuilds>

export function createGuilds() {
  const guilds = new Map<string, Guild>()
  let bot = ''

  const describe = (guild: Guild): DiscordGuild => {
    const channels = [...guild.channels.values()]
    const groups = new Map(channels.filter(({ type }) => type === GROUP).map((group) => [group.id, group]))
    const order = ({ parent_id: parent }: RawChannel) => (parent ? 1 + (groups.get(parent)?.position ?? 0) : 0)
    return {
      id: guild.id,
      name: guild.name,
      icon: guild.icon ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=64` : null,
      channels: channels
        .filter(({ type }) => type === TEXT || type === NEWS)
        .sort((a, b) => order(a) - order(b) || byPosition(a, b))
        .map((channel): DiscordChannel => {
          const rights = rightsIn(guild, bot, channel)
          return {
            id: channel.id,
            name: channel.name ?? '',
            group: channel.parent_id ? (groups.get(channel.parent_id)?.name ?? '') : '',
            lacks: WANTED.filter(([bit]) => !(rights & bit)).map(([, text]) => text),
          }
        }),
      roles: [...guild.roles.values()]
        .filter(({ managed }) => !managed)
        .sort((a, b) => b.position - a.position)
        .map(({ id, name, color }): DiscordRole => ({ id, name, color: color ? `#${color.toString(16).padStart(6, '0')}` : null })),
    }
  }

  return {
    know: (id: string) => void (bot = id),
    has: (id: string) => guilds.has(id),
    ids: () => [...guilds.keys()],
    list: () => [...guilds.values()].map(describe).sort((a, b) => a.name.localeCompare(b.name)),
    roleName: (guild: string, id: string) => guilds.get(guild)?.roles.get(id)?.name.replace(/^@/, '') ?? null,
    channelName: (guild: string, id: string) => guilds.get(guild)?.channels.get(id)?.name ?? null,
    clear: () => guilds.clear(),
    hear(event: string, data: Record<string, unknown>): 'joined' | 'changed' | null {
      const at = guilds.get(String(data.guild_id ?? data.id ?? ''))
      switch (event) {
        case 'GUILD_CREATE': {
          const { id, name, icon = null, unavailable, roles, channels, members } = data as unknown as RawGuild
          if (unavailable || !roles || !channels) return null
          guilds.set(id, {
            id,
            name,
            icon,
            roles: new Map(roles.map((role) => [role.id, role])),
            channels: new Map(channels.map((channel) => [channel.id, channel])),
            mine: members.find(({ user }) => user?.id === bot)?.roles ?? [],
          })
          return 'joined'
        }
        case 'GUILD_UPDATE': {
          if (!at) return null
          const { name, icon = null, roles } = data as unknown as RawGuild
          Object.assign(at, { name, icon, roles: new Map(roles.map((role) => [role.id, role])) })
          return 'changed'
        }
        case 'GUILD_DELETE':
          if (data.unavailable) return null
          return guilds.delete(String(data.id)) ? 'changed' : null
        case 'CHANNEL_CREATE':
        case 'CHANNEL_UPDATE':
          if (!at) return null
          at.channels.set(String(data.id), data as unknown as RawChannel)
          return 'changed'
        case 'CHANNEL_DELETE':
          return at?.channels.delete(String(data.id)) ? 'changed' : null
        case 'GUILD_ROLE_CREATE':
        case 'GUILD_ROLE_UPDATE': {
          const role = data.role as RawRole
          if (!at) return null
          at.roles.set(role.id, role)
          return 'changed'
        }
        case 'GUILD_ROLE_DELETE':
          return at?.roles.delete(String(data.role_id)) ? 'changed' : null
        case 'GUILD_MEMBER_UPDATE': {
          const { user, roles } = data as unknown as RawMember
          if (!at || user?.id !== bot) return null
          at.mine = roles
          return 'changed'
        }
        default:
          return null
      }
    },
  }
}
