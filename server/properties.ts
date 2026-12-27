import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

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

const LINE = /^\s*((?:\\.|[^=:\s\\])+)\s*[=:\s]\s*(.*)$/

export function parseProperties(text: string): Record<string, string> {
  const values: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*[#!]/.test(line)) continue
    const match = LINE.exec(line)
    if (match) values[unescape(match[1]!)] = unescape(match[2]!)
  }
  return values
}

export function changeProperties(text: string, patch: Record<string, string>): string {
  const left = new Map(Object.entries(patch))
  const lines = text.split(/\r?\n/).map((line) => {
    if (/^\s*[#!]/.test(line)) return line
    const match = LINE.exec(line)
    const key = match ? unescape(match[1]!) : null
    if (key === null || !left.has(key)) return line
    const value = left.get(key)!
    left.delete(key)
    return `${match![1]}=${escapeValue(value)}`
  })
  while (lines.length > 0 && lines.at(-1) === '') lines.pop()
  for (const [key, value] of left) lines.push(`${key.replace(/[ =:]/g, '\\$&')}=${escapeValue(value)}`)
  return `${lines.join('\n')}\n`
}

export const readProperties = async (folder: string) =>
  parseProperties(await readFile(join(folder, 'server.properties'), 'utf8').catch(() => ''))

export async function writeProperties(folder: string, patch: Record<string, string>) {
  const file = join(folder, 'server.properties')
  const before = await readFile(file, 'utf8').catch(() => '')
  const after = changeProperties(before, patch)
  if (after === before) return
  await writeFile(`${file}.neu`, after)
  await rename(`${file}.neu`, file)
}
