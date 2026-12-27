import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { SOFTWARE_INFO } from '../shared/software.ts'

const ROOT = resolve(import.meta.dirname, '..')
const REPOSITORY = 'https://github.com/MaximilianGT500/headland/'
const RAW = 'https://raw.githubusercontent.com/MaximilianGT500/headland/main/'
const GUIDES: [german: string, english: string][] = [
  ['installation.md', 'installation.md'],
  ['env.md', 'env.md'],
  ['https.md', 'https.md'],
  ['server.md', 'servers.md'],
  ['nodes.md', 'nodes.md'],
  ['betrieb.md', 'operations.md'],
]
const BY_HAND = new Set(['PORT', 'HOST', 'DATA_DIR'])
const INTERNAL = new Set(['DEMO'])
const FOR_COMPOSE = ['COMPOSE_PROFILES', 'HEADLAND_LANGUAGE', 'HEADLAND_FROM']

const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const withoutCode = (text: string) => text.replace(/^( *)(```|~~~)[\s\S]*?^\1\2/gm, '')
const headings = (path: string) => [...withoutCode(read(path)).matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => heading!)
const anchorOf = (heading: string) =>
  heading
    .replace(/[`*]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')

function broken(place: string, link: string): string | null {
  const target = link.startsWith(RAW) ? link.slice(RAW.length) : /^(?:blob|tree)\/main\/(.+)$/.exec(link.slice(REPOSITORY.length))?.[1]
  if (!target) return null
  const [file, anchor] = target.split('#') as [string, string?]
  if (!existsSync(join(ROOT, file))) return `${place}: ${link} führt ins Leere`
  if (!anchor || statSync(join(ROOT, file)).isDirectory()) return null
  return headings(file).map(anchorOf).includes(decodeURIComponent(anchor)) ? null : `${place}: den Abschnitt ${link} gibt es nicht`
}

const configured = () =>
  [...(/z\.object\(\{([\s\S]*?)\n\}\)/.exec(read('server/config.ts'))?.[1] ?? '').matchAll(/^ {2}([A-Z_]+):/gm)].map(([, name]) => name!)
const composed = () => [...read('compose.yaml').matchAll(/\$\{([A-Z_]+)/g)].map(([, name]) => name!)

test('Adressen ins eigene Repository führen ans Ziel', () => {
  const places = [
    '.env.example',
    '.env.en.example',
    'install.sh',
    'docker/headland-host',
    'web/src/pages/nodes.tsx',
    'README.md',
    'README.en.md',
    ...readdirSync(join(ROOT, '.github/ISSUE_TEMPLATE')).map((name) => `.github/ISSUE_TEMPLATE/${name}`),
    ...GUIDES.flatMap(([german, english]) => [`docs/${german}`, `docs/en/${english}`]),
  ]
  const problems = places.flatMap((place) =>
    [...read(place).matchAll(/https:\/\/(?:github\.com|raw\.githubusercontent\.com)\/MaximilianGT500\/headland\/[^\s)"'`$\\]+/g)].map(
      ([link]) => broken(place, link),
    ),
  )
  assert.deepEqual(problems.filter(Boolean), [])
})

for (const [language, template, guide] of [
  ['Deutsch', '.env.example', 'docs/env.md'],
  ['Englisch', '.env.en.example', 'docs/en/env.md'],
] as const)
  test(`Jede Umgebungsvariable steht in Vorlage und Anleitung auf ${language}`, () => {
    const listed = new Set([...read(template).matchAll(/^(?:# )?([A-Z_]+)=/gm)].map(([, name]) => name!))
    const known = [...new Set([...configured(), ...composed(), ...FOR_COMPOSE])].filter((name) => !INTERNAL.has(name))
    const text = read(guide)
    assert.ok(known.length > 15)
    assert.deepEqual(
      known.filter((name) => !BY_HAND.has(name) && !listed.has(name)),
      [],
    )
    assert.deepEqual(
      known.filter((name) => !text.includes(`\`${name}\``)),
      [],
    )
    assert.deepEqual(
      [...listed].filter((name) => !known.includes(name)),
      [],
    )
  })

test('Die englischen Anleitungen haben dieselben Abschnitte wie die deutschen', () => {
  for (const [german, english] of GUIDES)
    assert.equal(headings(`docs/en/${english}`).length, headings(`docs/${german}`).length, `docs/en/${english}`)
  assert.equal(headings('README.en.md').length, headings('README.md').length)
})

test('Die Anleitung nennt jede Software, die es zur Auswahl gibt', () => {
  const titles = Object.values(SOFTWARE_INFO).map(({ title }) => title)
  const german = read('docs/server.md')
  assert.deepEqual(
    titles.filter((title) => !german.includes(`| ${title} `)),
    [],
  )
})
