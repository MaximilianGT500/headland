import { plain, readLine, readSignal } from '../console.ts'
import { withoutAddresses } from '../logs.ts'

export const REMOVED = '[removed]'
const NO_ADDRESS = '**.**.**.**'

const SECRET =
  /passw(?:or[dt]|d)|passphrase|secret|token|webhook|credential|authorization|(?:api|private|access|licen[cs]e|encryption|signing)[-_.]?key|(?:^|[-_.])(?:pass|pwd)$/i
const SECRET_CAMEL = /[a-z](?:Pass|Pwd)$/
const SECRET_KEY = /(?:api|private|access|licen[cs]e|secret)[ \t]$/i
const THROWN = /(?:Exception|Error)$/
const ENTRY = /(["']?)(?<![\w.-])([\w.-]{1,400})\1[ \t]*(?:=>|[:=])[ \t]*/g
const OWN_LINE = /^[ \t]*(?:(?:#|;|!|\/\/)[ \t]*)?(?:-[ \t]+)?(?:(?:export|set)[ \t]+)?$/
const NEXT_ENTRY = /[ \t]["']?[\w.-]{1,100}["']?(?:=|:[ \t])/
const QUOTED = /"(?:[^"\\\n]|\\.)*"?|'(?:[^'\n]|'')*'?|\[[^\]\n]*\]?/y
const IN_JSON = /[^,}\]\s]*/y
const IN_TEXT = /(?:(?:Bearer|Basic|Bot|Token)[ \t]+)?\S*/iy
const HARMLESS = /^(?:["']{2}|["']?(?:true|false|null|none|\[removed\]|\d{1,3})["']?)?[,;)}\]]*$/i
const SECTION = /^([ \t]*)(?:(?:#|;|!|\/\/)[ \t]*)?(?:-[ \t]+)?(["']?)([\w.-]{1,100})\2[ \t]*[:=](.*)$/
const OPENED = /^(?:([|>])[-+\d]{0,3}|[[{])?(?:[ \t]*#.*)?$/
const INNER = /^[ \t]*(?:-[ \t]+)?(?:(["']?)[\w.-]{1,100}\1[ \t]*[:=][ \t]*)?/

const ELSEWHERE: [pattern: RegExp, instead: string][] = [
  [/-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g, REMOVED],
  [/(<([\w.:-]{0,60}(?:password|passwd|secret|token|api-?key)[\w.:-]{0,60})(?:[ \t][^<>\n]{0,200})?>)[^<\n]+(?=<\/\2>)/gi, `$1${REMOVED}`],
  [/(\bhttps?:\/\/)[^\s/@"'<>]{1,400}@/gi, `$1${REMOVED}@`],
  [/(\b(?!https?:)[a-z][\w+.-]{0,30}:\/\/)[^\s@"'<>]{1,400}@/gi, `$1${REMOVED}@`],
  [/https:\/\/(?:\w{1,20}\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\S+/g, REMOVED],
  [/https:\/\/hooks\.slack\.com\/\S+/g, REMOVED],
  [/\beyJ[\w-]{10,2000}\.[\w-]{1,4000}\.[\w-]*/g, REMOVED],
  [/\b[MNO][\w-]{23,27}\.[\w-]{6}\.[\w-]{27,}/g, REMOVED],
  [/\b(?:[spr]k|gh[opsur]|github_pat|glpat|xox[abeoprs]|hf|gsk)[-_][\w-]{16,}/g, REMOVED],
  [/\bAIza[\w-]{30,}|\bAKIA[A-Z\d]{16}\b|\b\d{6,12}:[\w-]{32,}/g, REMOVED],
  [/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){0,8}\.[a-z]{2,}/gi, REMOVED],
  [/(?<![\w:])(?:[\da-f]{1,4}:){8}\d{1,5}(?![\w:])/gi, NO_ADDRESS],
  [/(?<![\d.])(?!127\.|0\.0\.0\.0)\d{1,3}(?:\.\d{1,3}){3}(?=\.(?!\d))/g, NO_ADDRESS],
]
const LONG_WORD = /(?<![\w-])[\w-]{36,}/g
const UUID = /\b[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\b|(?<!\w)[\da-f]{32}(?!\w)/gi

const PRIVATE_COMMAND =
  /((?:issued server command: |executed command )\/?(?:\w{1,40}:)?(?:l|login|reg|register|changepass(?:word)?|changepw|unregister|pass(?:word|wd)?|pw|2fa|totp|auth|authme|email|e?(?:msg|tell|w|whisper|m|pm|dm|r|reply|mail|me|helpop)|amsg|teammsg|tm|say|party|pc|p|guild|gc|g|clan|cc|channel|ch|global|local|shout|staffchat|sc|adminchat|ac|broadcast|bc|alert)\b)[^\n]+/i
const WHO = String.raw`[.*]?\w{1,16}`
const CHATTER = new RegExp(String.raw`^(?:\[Not Secure\] )?(?:<[^>]{1,60}> |\* ${WHO} |${WHO} whispers to |\[${WHO} (?:->|➜|→|») ${WHO}\])`)
const SPEAKER = /^(?:\[Not Secure\] )?(?:[[(<][^\])>\n]{1,32}[\])>] ?){0,4}([.*]?\w{3,16}) ?(?:»|›|>{1,3}|➜|→|\||:) ?\S/
const SAYER = /^(?:\[Not Secure\] )?\[([.*]?\w{3,16})\] \S/
const CHAT_THREAD = /^\[[^\]]{1,40}\] \[Async Chat Thread[^\]]{0,20}\/INFO\]/
const SOME_HEAD = /^\[[^\]]*\](?: \[[^\]]*\])?:? /

const ORDINARY = new Set(
  'server main info warn error fatal debug thread world minecraft java paper purpur fabric forge neoforge quilt velocity net com org done starting stopping loading loaded player players uuid plugin plugins mod mods config file files the and for not from with null true false async worker chunk chunks entity block time seed level data http https localhost'.split(
    ' ',
  ),
)
const MENTIONS = [
  /(?:Player|PlayerEntity|PlayerMP|class_3222)\['([.*]?\w{3,16})'\//g,
  /(?:GameProfile|CraftPlayer)[^\n]{0,160}?\bname=([.*]?\w{3,16})[,\]})]/g,
  /(?<![\w.*])([.*]?\w{3,16}) ?\[\/[\da-f.:[\]]{3,60}\]/gi,
  /"uuid"\s{0,40}:\s{0,40}"[\da-f-]{32,36}"\s{0,40},\s{0,40}"name"\s{0,40}:\s{0,40}"([^"\n]{3,32})"/gi,
  /"name"\s{0,40}:\s{0,40}"([^"\n]{3,32})"\s{0,40},\s{0,40}"uuid"\s{0,40}:\s{0,40}"[\da-f-]{32,36}"/gi,
  /last-?(?:account|known)-?name["']?[ \t]{0,9}[:=][ \t]{0,9}["']?([.*]?\w{3,16})/gi,
]
const WORD = /\u001b\[[\d;]{0,20}m|[§&]?[.*]?\w{3,}/g
const CLOAK = /(?:(?<![A-Za-z\d])|(?<=[§&][\da-z])|(?<=\u001b\[[\d;]{0,20}m))(?:Player|Uuid)_\d+/gi
const MOST_ODD = 100
const MOST_PARTS = 6

export const SEALED =
  /(?:^|\/)(?:forwarding\.secret|\.env(?:\.[\w-]+)?|\.netrc|\.npmrc|\.git-credentials|id_[\w-]+|saved-(?:refresh-tokens|auth-chains)\.json|[^/]+\.(?:pem|key|p12|pfx|jks|keystore))$/i

export type Veil = ReturnType<typeof createVeil>
export type Knows = (name: string) => boolean

const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const isSecret = (key: string) => (SECRET.test(key) || SECRET_CAMEL.test(key)) && !THROWN.test(key)
const lineEnd = (text: string, from: number) => {
  const end = text.indexOf('\n', from)
  return end < 0 ? text.length : end
}
const matchAt = (pattern: RegExp, text: string, at: number) => {
  pattern.lastIndex = at
  return pattern.exec(text)?.[0] ?? ''
}

function looksSecret(value: string): boolean {
  const bare = value.replace(/^["']|["']$/g, '')
  return !/\s/.test(bare) && (bare.length >= 20 || (bare.length >= 8 && /\d/.test(bare) && /[a-z]/i.test(bare)))
}

function withoutSections(text: string): string {
  let section: { indent: number; whole: boolean } | null = null
  return text
    .split('\n')
    .map((line) => {
      if (line.trim() === '') return line
      const indent = line.length - line.trimStart().length
      if (section && (indent > section.indent || (indent === section.indent && /^-\s/.test(line.trimStart())))) {
        const [head] = INNER.exec(line)!
        const value = line.slice(head.length).trimEnd()
        const end = value.endsWith(',') ? ',' : ''
        const core = end ? value.slice(0, -1) : value
        return HARMLESS.test(core) || /^[[{]$/.test(core) || !(section.whole || looksSecret(core)) ? line : `${head}${REMOVED}${end}`
      }
      const [, , , key = '', rest = ''] = SECTION.exec(line) ?? []
      const opened = key && isSecret(key) && !/webhook/i.test(key) ? OPENED.exec(rest.trim()) : null
      section = opened ? { indent, whole: Boolean(opened[1]) || /passw/i.test(key) } : null
      return line
    })
    .join('\n')
}

function withoutValues(text: string): string {
  const parts: string[] = []
  let done = 0
  let line = 0
  let end = lineEnd(text, 0)
  ENTRY.lastIndex = 0
  for (let match; (match = ENTRY.exec(text));) {
    const [all, quote, key = ''] = match
    const { index } = match
    const before = text.slice(Math.max(0, index - 12), index)
    if (!(isSecret(key) || (/^keys?$/i.test(key) && SECRET_KEY.test(before))) || before.endsWith('unexpected ')) continue
    while (end < index) {
      line = end + 1
      end = lineEnd(text, line)
    }
    const at = index + all.length
    if (quote && text[at] === '{') continue
    const own = !quote && OWN_LINE.test(text.slice(line, index))
    let value = matchAt(QUOTED, text, at)
    if (!value && quote) value = matchAt(IN_JSON, text, at)
    else if (!value && own) {
      const rest = text.slice(at, end)
      value = rest.slice(0, NEXT_ENTRY.exec(rest)?.index ?? rest.length).trimEnd()
    } else if (!value) value = matchAt(IN_TEXT, text, at).replace(/[)\]},;]{1,9}$/, '')
    if (HARMLESS.test(value) || value === '{') continue
    parts.push(text.slice(done, at), REMOVED)
    done = at + value.length
    ENTRY.lastIndex = done
  }
  return parts.length > 0 ? parts.join('') + text.slice(done) : text
}

const withoutSecrets = (text: string) =>
  ELSEWHERE.reduce((left, [find, instead]) => left.replace(find, instead), withoutValues(withoutSections(text))).replace(
    LONG_WORD,
    (word) => (/[a-z]/.test(word) && /[A-Z]/.test(word) && word.replace(/\D/g, '').length >= 4 ? REMOVED : word),
  )

export function createVeil() {
  const hidden = new Map<string, string>()
  const shown = new Map<string, string>()
  const players = new Set<string>()
  const loose = new Set<string>()
  const spared = new Set(ORDINARY)
  const odd: string[] = []
  let pattern: RegExp | null = null

  const cover = (real: string, kind: 'Player' | 'Uuid') => {
    const known = hidden.get(real)
    if (known) return known
    const cloak = `${kind}_${hidden.size + 1}`
    hidden.set(real, cloak)
    shown.set(cloak, real)
    return cloak
  }
  const cloakOf = (name: string): string | null => {
    if (players.has(name)) return hidden.get(name)!
    if (loose.has(name.toLowerCase())) return cover(name, 'Player')
    if (/^[.*]/.test(name)) {
      const inner = cloakOf(name.slice(1))
      return inner && name[0]! + inner
    }
    if (!name.includes('_') || name.length > 200) return null
    const parts = name.split('_')
    let found = false
    for (let from = 0; from < parts.length; from++)
      for (let until = Math.min(parts.length, from + MOST_PARTS); until > from; until--) {
        const real = parts.slice(from, until).join('_')
        if (!players.has(real)) continue
        parts.splice(from, until - from, hidden.get(real)!)
        found = true
        break
      }
    return found ? parts.join('_') : null
  }

  const learn = (names: Iterable<string>) => {
    const before = odd.length
    for (const given of names)
      for (const name of /^[.*]\w/.test(given) ? [given, given.slice(1)] : [given]) {
        if (name.length < 3 || name.length > 40 || players.has(name) || spared.has(name.toLowerCase())) continue
        cover(name, 'Player')
        players.add(name)
        if (/[\d_]/.test(name)) loose.add(name.toLowerCase())
        if (!/^[.*]?\w+$/.test(name) && odd.length < MOST_ODD) odd.push(name)
      }
    if (odd.length > before)
      pattern = new RegExp(
        `(?<!\\w)(?:${odd
          .toSorted((one, other) => other.length - one.length)
          .map(escaped)
          .join('|')})(?!\\w)`,
        'g',
      )
  }

  return {
    learn,
    knows: (name: string) => players.has(name),
    spare(names: string[]) {
      for (const name of names) spared.add(name.toLowerCase())
    },
    hide(text: string) {
      learn(namesIn(text.split('\n')))
      for (const mention of MENTIONS) learn([...text.matchAll(mention)].map(([, name]) => name!))
      const clean = withoutAddresses(withoutSecrets(text)).replace(UUID, (id) => cover(id, 'Uuid'))
      const plainer = pattern ? clean.replace(pattern, (name) => hidden.get(name)!) : clean
      return plainer.replace(WORD, (word) => {
        if (word.startsWith('\u001b')) return word
        const sign = /^[§&]/.test(word) ? word[0]! : ''
        const name = word.slice(sign.length)
        const whole = cloakOf(name)
        if (whole) return sign + whole
        const inner = sign && cloakOf(name.slice(1))
        return inner ? sign + name[0]! + inner : word
      })
    },
    show: (text: string) => text.replace(CLOAK, (cloak) => shown.get(cloak) ?? cloak),
  }
}

export function withoutChat(lines: string[], knows: Knows = () => false): string[] {
  return lines.flatMap((line) => {
    if (readSignal(line, () => false)?.kind === 'chat' || CHAT_THREAD.test(line)) return []
    const { headed, text } = readLine(line)
    const said = (words: string) => CHATTER.test(words) || [SPEAKER, SAYER].some((pattern) => knows(pattern.exec(words)?.[1] ?? ''))
    return said(text) || (!headed && said(plain(line).replace(SOME_HEAD, ''))) ? [] : [line.replace(PRIVATE_COMMAND, `$1 ${REMOVED}`)]
  })
}

export const withoutLoggedChat = (lines: string[], knows: Knows) =>
  lines.flatMap((line) => (readLine(line).headed ? withoutChat([line], knows) : [line]))

export function namesIn(lines: string[]): string[] {
  const names = new Set<string>()
  for (const line of lines) {
    const signal = readSignal(line, () => false)
    if (signal && 'player' in signal) names.add(signal.player)
  }
  return [...names]
}
