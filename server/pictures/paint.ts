import { decodePng, encodePng, type Picture } from '../png.ts'
import { openQuickly, type QuickZip } from '../zip.ts'
import { drawItem } from './draw.ts'
import { split, type Source } from './model.ts'

export type Spaces = Record<string, string[]>

export const SIDE = 64
const MOST_OPEN = 24
const MOST_KEPT = 4000

const jars = new Map<string, QuickZip | null>()
const drawings = new Map<string, Picture | null>()
const papers = new Map<string, unknown>()

function jarAt(path: string): QuickZip | null {
  const known = jars.get(path)
  if (known !== undefined) {
    jars.delete(path)
    jars.set(path, known)
    return known
  }
  for (const [old, jar] of jars) {
    if (jars.size < MOST_OPEN) break
    jar?.close()
    jars.delete(old)
  }
  let jar: QuickZip | null = null
  try {
    jar = openQuickly(path)
  } catch {
    jar = null
  }
  jars.set(path, jar)
  return jar
}

function remember<T>(store: Map<string, T>, key: string, make: () => T): T {
  const known = store.get(key)
  if (known !== undefined) return known
  if (store.size >= MOST_KEPT) store.clear()
  const value = make()
  store.set(key, value)
  return value
}

function sourceOf(spaces: Spaces): Source {
  const read = (space: string, path: string): [from: string, body: Buffer] | null => {
    for (const place of spaces[space] ?? []) {
      const body = jarAt(place)?.read(path)
      if (body) return [place, body]
    }
    return null
  }
  const mark = (space: string) => (spaces[space] ?? []).join('|')
  return {
    json(path) {
      const space = path.split('/', 2)[1]!
      return remember(papers, `${mark(space)} ${path}`, () => {
        try {
          return JSON.parse(
            read(space, path)?.[1]
              .toString('utf8')
              .replace(/^\uFEFF/, '') ?? 'null',
          ) as unknown
        } catch {
          return null
        }
      })
    },
    picture(id) {
      const [space, path] = split(id)
      return remember(drawings, `${mark(space)} ${id}`, () => {
        try {
          const found = read(space, `assets/${space}/textures/${path}.png`)
          return found && decodePng(found[1])
        } catch {
          return null
        }
      })
    },
  }
}

export function drawPicture(spaces: Spaces, id: string, tint: number | null): Uint8Array | null {
  const pixels = drawItem(sourceOf(spaces), id, SIDE, tint)
  return pixels && encodePng(pixels, SIDE, SIDE, 9)
}

export function spacesIn(paths: string[]): Spaces {
  const spaces: Spaces = {}
  for (const path of paths) {
    let jar: QuickZip
    try {
      jar = openQuickly(path)
    } catch {
      continue
    }
    const found = new Set<string>()
    for (const name of jar.names()) {
      const space = /^assets\/([\w.-]+)\/(?:items|models|textures)\//.exec(name)?.[1]
      if (space && space !== 'minecraft') found.add(space)
    }
    jar.close()
    for (const space of found) (spaces[space] ??= []).push(path)
  }
  return spaces
}
