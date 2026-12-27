import { readSignal } from '../console.ts'
import { withoutAddresses } from '../logs.ts'

export const REMOVED = '[removed]'

const SECRET =
  /((?<!unexpected )(["']?)[\w.-]*(?:passw(?:or[dt]|d)|passphrase|secret|token|webhook|(?:api|private|access|licen[cs]e)[-_.]?key)[\w.-]*\2[ \t]*[:=][ \t]*)("[^"\n]*"|'[^'\n]*'|[^\s,;}\])#]+)/gi
const HARMLESS = /^(?:["']{2}|["']?(?:true|false|null|none|\d{1,3})["']?)$/i
const ELSEWHERE: [pattern: RegExp, instead: string][] = [
  [/(<(\w*(?:password|secret|token)\w*)>)[^<\n]+(?=<\/\2>)/gi, `$1${REMOVED}`],
  [/(\w+:\/\/)[^\s/:@]+:[^\s/@]+@/g, `$1${REMOVED}@`],
  [/https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\S+/g, REMOVED],
  [/\beyJ[\w-]{10,}\.[\w-]+\.[\w-]*/g, REMOVED],
  [/\b[MNO][\w-]{23,27}\.[\w-]{6}\.[\w-]{27,}/g, REMOVED],
  [/\b(?:sk|pk|ghp|gho|xox[abp])[-_][\w-]{16,}/g, REMOVED],
  [/(?<![\w-])(?=(?:[\w-]*\d){4})(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[\w-]{36,}(?![\w-])/g, REMOVED],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi, REMOVED],
]
const UUID = /\b[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\b/gi
const PRIVATE_COMMAND =
  /(issued server command: \/(?:\w+:)?(?:l|login|reg|register|changepass(?:word)?|unregister|password|msg|tell|w|whisper|m|pm|dm|r|reply|mail|me|teammsg|tm|say)\b)[^\n]+/i
const CHATTER = /^(?:\[Not Secure\] )?(?:<[^>]{1,40}> |\* \w{1,16} |\w{1,16} whispers to |\[\w{1,16} -> \w{1,16}\])/
const ORDINARY = new Set(
  'server main info warn error fatal debug thread world minecraft java paper purpur fabric forge neoforge quilt velocity net com org done starting stopping loading loaded player players plugin plugins mod mods config file files the and for not from with null true false async worker chunk chunks entity block time seed level data http https localhost'.split(
    ' ',
  ),
)

export const SEALED = /(?:^|\/)(?:forwarding\.secret|\.env(?:\.[\w-]+)?|id_[\w-]+|[^/]+\.(?:pem|key|p12|pfx|jks|keystore))$/i

export type Veil = ReturnType<typeof createVeil>

const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function createVeil() {
  const hidden = new Map<string, string>()
  const shown = new Map<string, string>()
  let pattern: RegExp | null = null

  const cover = (real: string, kind: 'Player' | 'Uuid') => {
    const known = hidden.get(real)
    if (known) return known
    const cloak = `${kind}_${hidden.size + 1}`
    hidden.set(real, cloak)
    shown.set(cloak, real)
    return cloak
  }

  const secrets = (text: string) =>
    ELSEWHERE.reduce(
      (left, [find, instead]) => left.replace(find, instead),
      text.replace(SECRET, (all, head: string, _quote, value: string) => (HARMLESS.test(value) ? all : `${head}${REMOVED}`)),
    )

  return {
    learn(names: string[]) {
      const fresh = names.filter((name) => name.length > 2 && !hidden.has(name) && !ORDINARY.has(name.toLowerCase()))
      if (fresh.length === 0) return
      for (const name of fresh) cover(name, 'Player')
      const all = [...hidden.keys()]
        .filter((name) => hidden.get(name)!.startsWith('Player'))
        .sort((one, other) => other.length - one.length)
      pattern = new RegExp(`(?<![\\w])(?:${all.map(escaped).join('|')})(?![\\w])`, 'g')
    },
    hide(text: string) {
      const clean = withoutAddresses(secrets(text)).replace(UUID, (id) => cover(id, 'Uuid'))
      return pattern ? clean.replace(pattern, (name) => hidden.get(name)!) : clean
    },
    show: (text: string) => text.replace(/\b(?:Player|Uuid)_\d+\b/g, (cloak) => shown.get(cloak) ?? cloak),
  }
}

export function withoutChat(lines: string[]): string[] {
  return lines.flatMap((line) => {
    const signal = readSignal(line, () => false)
    if (signal?.kind === 'chat') return []
    const text = line.replace(/^\[[^\]]*\](?: \[[^\]]*\])?:? (?:System chat: )?/, '')
    return CHATTER.test(text) ? [] : [line.replace(PRIVATE_COMMAND, `$1 ${REMOVED}`)]
  })
}

export function namesIn(lines: string[]): string[] {
  const names = new Set<string>()
  for (const line of lines) {
    const signal = readSignal(line, () => false)
    if (signal && 'player' in signal) names.add(signal.player)
  }
  return [...names]
}
