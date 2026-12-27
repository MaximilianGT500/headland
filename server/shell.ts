import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isLanguage, type Language } from '../shared/speech.ts'

const PATIENCE = 250
const ID = '[a-z0-9]{8}'

interface Paths {
  pages: Record<string, string[]>
  languages: Partial<Record<Language, string[]>>
}

const NEEDS: [page: RegExp, data: (id: string) => string[]][] = [
  [/^\/$/, () => ['overview']],
  [/^\/server$/, () => []],
  [new RegExp(`^/server/(${ID})$`), (id) => [`servers/${id}`]],
  [new RegExp(`^/server/(${ID})/[a-z]+$`), (id) => [`servers/${id}`]],
  [/^\/verwaltung$/, () => ['admin', 'nodes', 'main']],
  [/^\/verwaltung\/nodes$/, () => ['nodes', 'main']],
  [/^\/verwaltung\/personen$/, () => ['users', 'roles']],
]

const quiet = (data: unknown) =>
  JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
const patternOf = (route: string) => new RegExp(`^${route.replace(/\$[a-z]+/g, '[^/]+')}$`)

export function spokenIn(header: string): Language | null {
  const wanted = header
    .split(',')
    .map((entry) => {
      const [name = '', q] = entry.trim().split(/;\s*q=/)
      return { name: name.slice(0, 2).toLowerCase(), weight: q === undefined ? 1 : Number(q) || 0 }
    })
    .sort((one, other) => other.weight - one.weight)
  return wanted.map(({ name }) => name).find(isLanguage) ?? null
}

export const needsOf = (path: string): string[] => {
  for (const [page, data] of NEEDS) {
    const match = page.exec(path)
    if (match) return ['servers', ...data(match[1] ?? '')]
  }
  return ['servers']
}

export function createShell(webRoot: string) {
  const html = readFileSync(join(webRoot, 'index.html'), 'utf8')
  const map = join(webRoot, 'wege.json')
  const paths: Paths = existsSync(map) ? (JSON.parse(readFileSync(map, 'utf8')) as Paths) : { pages: {}, languages: {} }
  const pages = Object.entries(paths.pages)
    .filter(([route]) => route !== '*')
    .map(([route, files]) => ({ route: patternOf(route), files }))

  const files = (path: string, language: Language, inside: boolean) => [
    ...(paths.languages[language] ?? []),
    ...(paths.pages['*'] ?? []),
    ...(inside ? (pages.find(({ route }) => route.test(path))?.files ?? []) : []),
  ]

  return async (path: string, language: Language, session: unknown, ask: ((path: string) => Promise<unknown>) | null) => {
    const data: Record<string, unknown> = { session }
    if (ask) {
      const late = new Promise<undefined>((done) => void setTimeout(() => done(undefined), PATIENCE).unref())
      await Promise.all(
        needsOf(path).map(async (need) => {
          const answer = await Promise.race([ask(need).catch(() => undefined), late])
          if (answer !== undefined) data[need] = answer
        }),
      )
    }
    const links = files(path, language, ask !== null)
      .map((file) => `<link rel="modulepreload" crossorigin href="${file}" />`)
      .join('')
    return html
      .replace('</head>', () => `${links}</head>`)
      .replace('<div id="root"></div>', () => `<div id="root"></div><script id="anfang" type="application/json">${quiet(data)}</script>`)
  }
}
