export type Kind = 'plain' | 'faint' | 'key' | 'value'

export function tokensOf(line: string, language: 'data' | 'json' | 'plain'): [kind: Kind, text: string][] {
  if (language === 'plain') return [['plain', line]]
  if (/^\s*(?:#|\/\/|;|!)/.test(line)) return [['faint', line]]
  const match = language === 'json' ? /^(\s*"(?:\\.|[^"\\])*"\s*:)(.*)$/.exec(line) : /^(\s*(?:- )?[^\s=:#[][^=:#]*[:=])(.*)$/.exec(line)
  if (match)
    return [
      ['key', match[1]!],
      ['value', match[2]!],
    ]
  return /^\s*\[/.test(line) ? [['key', line]] : [['plain', line]]
}

export const languageOf = (name: string) =>
  /\.json5?$|\.mcmeta$/i.test(name) ? 'json' : /\.(?:ya?ml|toml|properties|conf|cfg|ini|txt|snbt|secret)$/i.test(name) ? 'data' : 'plain'
