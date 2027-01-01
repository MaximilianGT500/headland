import { type Field, type FieldValue, type Form, keyOf, Unreadable } from './base.ts'
import { readBraces } from './braces.ts'
import { readForge, readProperties } from './lines.ts'
import { readToml } from './toml.ts'
import { readYaml } from './yaml.ts'

export { type Field, type FieldKind, type FieldValue, type Form, isWhole, keyOf, NUMBER } from './base.ts'

const LARGEST = 1024 * 1024
const READERS: [pattern: RegExp, read: (text: string, before: Form | null) => Form][] = [
  [/\.ya?ml$|(?:^|\/)dynmap\/configuration\.txt$/i, readYaml],
  [/\.toml$/i, readToml],
  [/\.(?:json|jsonc|json5)$/i, (text) => readBraces(text, false)],
  [/\.(?:conf|hocon)$/i, (text) => readBraces(text, true)],
  [/\.properties$/i, readProperties],
  [/\.cfg$/i, readForge],
]

export const hasForm = (name: string) => READERS.some(([pattern]) => pattern.test(name))

export function readForm(name: string, text: string, before: Form | null = null): Form | null {
  const read = READERS.find(([pattern]) => pattern.test(name))?.[1]
  if (!read || text.length > LARGEST) return null
  try {
    const form = read(text, before)
    return form.fields.length > 0 ? form : null
  } catch (error) {
    if (error instanceof Unreadable || error instanceof RangeError) return null
    throw error
  }
}

const same = (one: FieldValue, other: FieldValue) => JSON.stringify(one) === JSON.stringify(other)

export function writeField(name: string, text: string, index: number, value: FieldValue, before: Form | null = null): string | null {
  const form = readForm(name, text, before)
  const field = form?.fields[index]
  if (!form || !field) return null
  if (same(field.value, value)) return text
  const next = text.slice(0, field.from) + field.write(value as never) + text.slice(field.to)
  const after = readForm(name, next, before ?? form)
  const fits =
    after?.fields.length === form.fields.length &&
    after.closed.length === form.closed.length &&
    after.fields.every(
      (entry, place) =>
        keyOf(entry.path) === keyOf(form.fields[place]!.path) && (place === index || same(entry.value, form.fields[place]!.value)),
    )
  const written = after?.fields[index]
  return fits && written && (same(written.value, value) || (field.kind === 'number' && Number(written.value) === Number(value)))
    ? next
    : null
}

export const groupsOf = (form: Form): { path: string[]; fields: { field: Field; index: number }[] }[] => {
  const groups = new Map<string, { path: string[]; fields: { field: Field; index: number }[] }>()
  for (const [index, field] of form.fields.entries()) {
    const path = field.path.slice(0, -1)
    const key = keyOf(path)
    const group = groups.get(key) ?? { path, fields: [] }
    group.fields.push({ field, index })
    groups.set(key, group)
  }
  return [...groups.values()]
}
