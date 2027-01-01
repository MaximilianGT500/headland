export interface DiffLine {
  kind: 'same' | 'less' | 'more'
  text: string
  before: number | null
  after: number | null
}

const MOST_CELLS = 6_000_000

export function diffOf(before: string, after: string): DiffLine[] {
  const old = before.split(/\r?\n/)
  const fresh = after.split(/\r?\n/)
  let start = 0
  while (start < old.length && start < fresh.length && old[start] === fresh[start]) start++
  let end = 0
  while (end < old.length - start && end < fresh.length - start && old.at(-1 - end) === fresh.at(-1 - end)) end++
  const left = old.slice(start, old.length - end)
  const right = fresh.slice(start, fresh.length - end)
  const lines: DiffLine[] = old.slice(0, start).map((text, index) => ({ kind: 'same', text, before: index + 1, after: index + 1 }))
  let a = start
  let b = start
  const less = () => lines.push({ kind: 'less', text: old[a]!, before: ++a, after: null })
  const more = () => lines.push({ kind: 'more', text: fresh[b]!, before: null, after: ++b })
  const same = () => lines.push({ kind: 'same', text: old[a]!, before: ++a, after: ++b })
  if (left.length * right.length <= MOST_CELLS) {
    const width = right.length + 1
    const longest = new Uint32Array((left.length + 1) * width)
    for (let i = left.length - 1; i >= 0; i--)
      for (let j = right.length - 1; j >= 0; j--)
        longest[i * width + j] =
          left[i] === right[j]
            ? longest[(i + 1) * width + j + 1]! + 1
            : Math.max(longest[(i + 1) * width + j]!, longest[i * width + j + 1]!)
    let i = 0
    let j = 0
    while (i < left.length && j < right.length) {
      if (left[i] === right[j]) {
        same()
        i++
        j++
      } else if (longest[(i + 1) * width + j]! >= longest[i * width + j + 1]!) {
        less()
        i++
      } else {
        more()
        j++
      }
    }
  }
  while (a < old.length - end) less()
  while (b < fresh.length - end) more()
  while (a < old.length) same()
  return lines
}
