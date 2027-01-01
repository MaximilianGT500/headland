import { decodePng, encodePng, type Picture } from '../png.ts'
import { openQuickly, type QuickZip } from '../zip.ts'
import { drawItem } from './draw.ts'
import { split, type Source } from './model.ts'

export type Spaces = Record<string, string[]>

export const SIDE = 64
const MOST_OPEN = 24
const MOST_KEPT = 4000
const MOST_WEIGHT = 64 * 1024 * 1024
const MOST_ENTRIES = 200_000
const MOST_PAPER = 2 * 1024 * 1024

interface Store<T> {
  kept: Map<string, T>
  weight: number
}

const jars = new Map<string, QuickZip | null>()
const drawings: Store<Picture | null> = { kept: new Map(), weight: 0 }
const papers: Store<unknown> = { kept: new Map(), weight: 0 }

function jarAt(path: string, root: string | null): QuickZip | null {
  const key = `${root ?? ''}\0${path}`
  const known = jars.get(key)
  if (known !== undefined) {
    jars.delete(key)
    jars.set(key, known)
    return known
  }
  for (const [old, jar] of jars) {
    if (jars.size < MOST_OPEN) break
    jar?.close()
    jars.delete(old)
  }
  let jar: QuickZip | null = null
  try {
    jar = openQuickly(path, root, MOST_ENTRIES)
  } catch {
    jar = null
  }
  jars.set(key, jar)
  return jar
}

function remember<T>(store: Store<T>, key: string, make: () => [value: T, weight: number]): T {
  const known = store.kept.get(key)
  if (known !== undefined) return known
  const [value, weight] = make()
  if (store.kept.size >= MOST_KEPT || store.weight + weight > MOST_WEIGHT) {
    store.kept.clear()
    store.weight = 0
  }
  store.kept.set(key, value)
  store.weight += weight
  return value
}

function sourceOf(spaces: Spaces, root: string | null): Source {
  const read = (space: string, path: string, most?: number): Buffer | null => {
    for (const place of spaces[space] ?? []) {
      const body = jarAt(place, space === 'minecraft' ? null : root)?.read(path, most)
      if (body) return body
    }
    return null
  }
  const mark = (space: string) => `${space === 'minecraft' ? '' : root}|${(spaces[space] ?? []).join('|')}`
  return {
    json(path) {
      const space = path.split('/', 2)[1]!
      return remember(papers, `${mark(space)} ${path}`, () => {
        const text = (() => {
          try {
            return (
              read(space, path, MOST_PAPER)
                ?.toString('utf8')
                .replace(/^\uFEFF/, '') ?? 'null'
            )
          } catch {
            return 'null'
          }
        })()
        try {
          return [JSON.parse(text) as unknown, text.length * 8]
        } catch {
          return [null, 0]
        }
      })
    },
    picture(id) {
      const [space, path] = split(id)
      return remember(drawings, `${mark(space)} ${id}`, () => {
        try {
          const found = read(space, `assets/${space}/textures/${path}.png`)
          const picture = found && decodePng(found)
          return [picture, picture?.pixels.length ?? 0]
        } catch {
          return [null, 0]
        }
      })
    },
  }
}

export function drawPicture(spaces: Spaces, id: string, tint: number | null, root: string | null = null): Uint8Array | null {
  const pixels = drawItem(sourceOf(spaces, root), id, SIDE, tint)
  return pixels && encodePng(pixels, SIDE, SIDE, 9)
}

export function spacesIn(paths: string[], root: string | null = null): Spaces {
  const spaces: Spaces = {}
  for (const path of paths) {
    let jar: QuickZip
    try {
      jar = openQuickly(path, root, MOST_ENTRIES)
    } catch {
      continue
    }
    const found = new Set<string>()
    for (const name of jar.names()) {
      const space = /^assets\/([\w.-]+)\/(?:items|models|textures)\//.exec(name)?.[1]
      if (space && space !== 'minecraft') found.add(space)
    }
    jar.close()
    for (const space of found) if (space !== '__proto__') (spaces[space] ??= []).push(path)
  }
  return spaces
}
