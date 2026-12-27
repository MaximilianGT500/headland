import type { CommandNode } from '@shared/types.ts'

export interface Completion {
  start: number
  options: string[]
  hint: string | null
}

const LIMIT = 40

export function complete(tree: CommandNode | undefined, text: string, players: string[]): Completion {
  const lead = text.startsWith('/') ? 1 : 0
  const words = text.slice(lead).split(' ')
  const last = words.pop() ?? ''
  let node: CommandNode | undefined = tree
  for (const word of words) {
    const next: CommandNode | undefined = node?.n?.[word] ?? Object.values(node?.n ?? {}).find((child) => child.a)
    node = next
  }
  const start = text.length - last.length
  const children = Object.entries(node?.n ?? {})
  const literals = children.filter(([, child]) => !child.a).map(([name]) => name)
  const open = children.filter(([, child]) => child.a)
  const values = open.flatMap(([, child]) =>
    child.a === 'player' ? [...players, '@a', '@p', '@s', '@r'] : child.a === 'bool' ? ['true', 'false'] : [],
  )
  const wanted = last.toLowerCase()
  const options = [...new Set([...values, ...literals])].filter((option) => option.toLowerCase().startsWith(wanted) && option !== last)
  return {
    start,
    options: options.slice(0, LIMIT),
    hint: last === '' && options.length === 0 ? open.map(([name]) => `<${name}>`).join(' ') || null : null,
  }
}
