import { resolve } from 'node:path'
import { readTextIn, writeIn } from './fence.ts'
import { createTurns } from './jobs.ts'

const FILE = 'server.properties'
const LARGEST = 1024 * 1024

const unescape = (text: string) =>
  text.replace(/\\(?:u([\da-fA-F]{4})|(.))/g, (_all, code: string | undefined, letter: string | undefined) =>
    code ? String.fromCharCode(parseInt(code, 16)) : letter === 'n' ? '\n' : letter === 't' ? '\t' : letter === 'r' ? '\r' : letter!,
  )

const escapeValue = (text: string) =>
  text
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
    .replace(/\r/g, '\\r')
    .replace(/^ /, '\\ ')
    .replace(/[^\u0020-\u007e]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`)

const LINE = /^\s*((?:\\.|[^=:\s\\])+)(?:\s*[=:]\s*|\s+)([^]*)$/
const linesOf = (text: string) => text.split(/\r\n|\n|\r/)

export function parseProperties(text: string): Record<string, string> {
  const values: Record<string, string> = {}
  for (const line of linesOf(text)) {
    if (/^\s*[#!]/.test(line)) continue
    const match = LINE.exec(line)
    if (match) values[unescape(match[1]!)] = unescape(match[2]!)
  }
  return values
}

export function changeProperties(text: string, patch: Record<string, string>): string {
  const wanted = new Map(Object.entries(patch))
  const left = new Map(wanted)
  const lines = linesOf(text).map((line) => {
    if (/^\s*[#!]/.test(line)) return line
    const match = LINE.exec(line)
    const key = match ? unescape(match[1]!) : null
    if (key === null || !wanted.has(key)) return line
    left.delete(key)
    return `${match![1]}=${escapeValue(wanted.get(key)!)}`
  })
  while (lines.length > 0 && lines.at(-1) === '') lines.pop()
  for (const [key, value] of left) lines.push(`${key.replace(/[ =:]/g, '\\$&')}=${escapeValue(value)}`)
  return `${lines.join('\n')}\n`
}

const textIn = (folder: string) =>
  readTextIn(folder, FILE, LARGEST).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  })

export const readProperties = async (folder: string) => parseProperties(await textIn(folder).catch(() => ''))

const inTurn = createTurns()

export const writeProperties = (folder: string, patch: Record<string, string>): Promise<void> =>
  inTurn(resolve(folder), async () => {
    const before = await textIn(folder)
    const after = changeProperties(before, patch)
    if (after !== before) await writeIn(folder, FILE, after)
  })
