import type { Picture } from '../png.ts'
import { chain, moved, SAME, shapeOf, shift, stretch, times, turn, type Face, type Matrix, type Vec } from './shapes.ts'

export interface Source {
  json: (path: string) => unknown
  picture: (path: string) => Picture | null
}

export interface Part {
  faces: Face[]
  view: Matrix
  front: boolean
}

interface Display {
  rotation?: number[]
  translation?: number[]
  scale?: number[]
}
interface RawFace {
  uv?: number[]
  texture?: string
  rotation?: number
  tintindex?: number
}
interface Element {
  from?: number[]
  to?: number[]
  rotation?: { origin?: number[]; axis?: 'x' | 'y' | 'z'; angle?: number; rescale?: boolean; x?: number; y?: number; z?: number }
  faces?: Record<string, RawFace | undefined>
}
interface Raw {
  parent?: string
  textures?: Record<string, unknown>
  elements?: Element[]
  display?: Record<string, Display | undefined>
  gui_light?: string
}
interface Model {
  textures: Record<string, string>
  elements: Element[] | null
  display: Display | null
  front: boolean
  flat: boolean
}
type Definition = Record<string, unknown>

const DEEPEST = 24
const LAYERS = 8
const MOST_ELEMENTS = 2000
const DEGREE = Math.PI / 180
const WHITE = 0xffffff

const numbers = (value: unknown, size: number, usual: number): Vec =>
  Array.from({ length: size }, (_, index) => {
    const entry = Array.isArray(value) ? Number(value[index]) : Number.NaN
    return Number.isFinite(entry) ? entry : usual
  }) as Vec
const isObject = (value: unknown): value is Definition => typeof value === 'object' && value !== null && !Array.isArray(value)
const plain = (name: unknown) => String(name ?? '').replace(/^minecraft:/, '')

export function split(id: string): [space: string, path: string] {
  const at = id.indexOf(':')
  return at < 0 ? ['minecraft', id] : [id.slice(0, at), id.slice(at + 1)]
}
const fileOf = (kind: string, id: string, ending: string) => {
  const [space, path] = split(id)
  return `assets/${space}/${kind}/${path}${ending}`
}

function modelOf(source: Source, id: string): Model | null {
  const model: Model = { textures: {}, elements: null, display: null, front: false, flat: false }
  let light: string | null = null
  let next: string | undefined = id
  for (let depth = 0; next !== undefined && depth < DEEPEST; depth++) {
    const name = plain(next)
    if (name === 'builtin/generated' || name === 'builtin/entity') {
      model.flat = name === 'builtin/generated'
      break
    }
    const raw = source.json(fileOf('models', next, '.json')) as Raw | null
    if (typeof raw !== 'object' || raw === null) {
      if (depth === 0) return null
      break
    }
    for (const [key, value] of Object.entries(raw.textures ?? {})) {
      const name = typeof value === 'string' ? value : isObject(value) && typeof value.sprite === 'string' ? value.sprite : null
      if (name !== null) model.textures[key] ??= name
    }
    model.elements ??= Array.isArray(raw.elements) ? raw.elements.slice(0, MOST_ELEMENTS) : null
    model.display ??= raw.display?.gui ?? null
    light ??= raw.gui_light ?? null
    next = raw.parent
  }
  model.front = light === 'front'
  return model
}

function textureOf({ textures }: Model, name: string | undefined): string | null {
  let at = name !== undefined && textures[name] !== undefined ? `#${name}` : name
  for (let depth = 0; at !== undefined && depth < DEEPEST; depth++) {
    if (!at.startsWith('#')) return at
    at = textures[at.slice(1)]
  }
  return null
}

function viewOf(display: Display | null): Matrix {
  const [x, y, z] = numbers(display?.rotation, 3, 0)
  const move = numbers(display?.translation, 3, 0).map((value) => value / 16) as Vec
  return chain(
    shift(move),
    turn('x', x * DEGREE),
    turn('y', y * DEGREE),
    turn('z', z * DEGREE),
    stretch(numbers(display?.scale, 3, 1)),
    shift([-0.5, -0.5, -0.5]),
  )
}

const CORNERS: Record<string, [x: 0 | 1, y: 0 | 1, z: 0 | 1][]> = {
  down: [
    [0, 0, 1],
    [0, 0, 0],
    [1, 0, 0],
    [1, 0, 1],
  ],
  up: [
    [0, 1, 0],
    [0, 1, 1],
    [1, 1, 1],
    [1, 1, 0],
  ],
  north: [
    [1, 1, 0],
    [1, 0, 0],
    [0, 0, 0],
    [0, 1, 0],
  ],
  south: [
    [0, 1, 1],
    [0, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
  ],
  west: [
    [0, 1, 0],
    [0, 0, 0],
    [0, 0, 1],
    [0, 1, 1],
  ],
  east: [
    [1, 1, 1],
    [1, 0, 1],
    [1, 0, 0],
    [1, 1, 0],
  ],
}

function usualUv(side: string, [x1, y1, z1]: Vec, [x2, y2, z2]: Vec): number[] {
  if (side === 'down') return [x1, 16 - z2, x2, 16 - z1]
  if (side === 'up') return [x1, z1, x2, z2]
  if (side === 'north') return [16 - x2, 16 - y2, 16 - x1, 16 - y1]
  if (side === 'south') return [x1, 16 - y2, x2, 16 - y1]
  if (side === 'west') return [z1, 16 - y2, z2, 16 - y1]
  return [16 - z2, 16 - y2, 16 - z1, 16 - y1]
}

function turned(rotation: Element['rotation']): Matrix {
  if (!rotation) return SAME
  const origin = numbers(rotation.origin, 3, 8).map((value) => value / 16) as Vec
  const back = origin.map((value) => -value) as Vec
  const { axis } = rotation
  if (!axis)
    return chain(
      shift(origin),
      turn('z', (rotation.z ?? 0) * DEGREE),
      turn('y', (rotation.y ?? 0) * DEGREE),
      turn('x', (rotation.x ?? 0) * DEGREE),
      shift(back),
    )
  const angle = (rotation.angle ?? 0) * DEGREE
  const more = rotation.rescale ? 1 / Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))) : 1
  const wide: Vec = [axis === 'x' ? 1 : more, axis === 'y' ? 1 : more, axis === 'z' ? 1 : more]
  return chain(shift(origin), stretch(wide), turn(axis, angle), shift(back))
}

function facesOf(model: Model): Face[] {
  return (model.elements ?? []).flatMap((element) => {
    const [from, to] = [numbers(element.from, 3, 0), numbers(element.to, 3, 16)]
    const place = turned(element.rotation)
    return Object.entries(element.faces ?? {}).flatMap(([side, face]): Face[] => {
      const corners = CORNERS[side]
      const texture = textureOf(model, face?.texture)
      if (!face || !corners || !texture) return []
      const [u1, v1, u2, v2] = Array.isArray(face.uv) && face.uv.length === 4 ? face.uv.map(Number) : usualUv(side, from, to)
      const quarter = Math.round((face.rotation ?? 0) / 90)
      return [
        {
          points: corners.map(([x, y, z]) =>
            moved(place, [(x ? to : from)[0] / 16, (y ? to : from)[1] / 16, (z ? to : from)[2] / 16]),
          ) as Face['points'],
          uv: [0, 1, 2, 3].map((index) => {
            const at = (index + quarter + 4) % 4
            return [(at < 2 ? u1! : u2!) / 16, (at === 0 || at === 3 ? v1! : v2!) / 16]
          }),
          texture,
          tint: face.tintindex ?? -1,
          color: null,
          open: false,
          flat: false,
        },
      ]
    })
  })
}

function layersOf(model: Model): Face[] {
  return Array.from({ length: LAYERS }).flatMap((_, index): Face[] => {
    const texture = textureOf(model, `#layer${index}`)
    if (!texture) return []
    const z = 0.5 + index / 1000
    return [
      {
        points: [
          [0, 1, z],
          [0, 0, z],
          [1, 0, z],
          [1, 1, z],
        ],
        uv: [
          [0, 0],
          [0, 1],
          [1, 1],
          [1, 0],
        ],
        texture,
        tint: index,
        color: null,
        open: true,
        flat: true,
      },
    ]
  })
}

function colorsOf(source: Source, tints: unknown, own: number | null): (number | null)[] {
  if (!Array.isArray(tints)) return []
  const packed = (value: unknown): number | null => {
    if (typeof value === 'number') return value & WHITE
    if (!Array.isArray(value) || value.length < 3) return null
    return value.slice(0, 3).reduce((sum: number, part) => (sum << 8) | Math.round(Math.max(0, Math.min(1, Number(part))) * 255), 0)
  }
  return tints.map((tint: unknown) => {
    if (!isObject(tint)) return null
    const kind = plain(tint.type)
    if (kind === 'constant') return packed(tint.value)
    if (kind !== 'grass') return own ?? packed(tint.default)
    const map = source.picture('minecraft:colormap/grass')
    if (!map) return null
    const warm = Math.max(0, Math.min(1, Number(tint.temperature ?? 0.5)))
    const wet = Math.max(0, Math.min(1, Number(tint.downfall ?? 1))) * warm
    const at = (Math.floor((1 - wet) * (map.height - 1)) * map.width + Math.floor((1 - warm) * (map.width - 1))) * 4
    return (map.pixels[at]! << 16) | (map.pixels[at + 1]! << 8) | map.pixels[at + 2]!
  })
}

function matrixOf(change: unknown): Matrix {
  if (Array.isArray(change) && change.length === 16) return change.slice(0, 12).map(Number)
  if (!isObject(change)) return SAME
  const spin = (value: unknown): Matrix => {
    if (isObject(value) && Array.isArray(value.axis)) {
      const [x, y, z] = numbers(value.axis, 3, 0)
      const half = Number(value.angle ?? 0) / 2
      return spin([x * Math.sin(half), y * Math.sin(half), z * Math.sin(half), Math.cos(half)])
    }
    if (!Array.isArray(value) || value.length !== 4) return SAME
    const [x, y, z, w] = value.map(Number) as [number, number, number, number]
    const size = Math.hypot(x, y, z, w) || 1
    const [a, b, c, d] = [x / size, y / size, z / size, w / size]
    return [
      1 - 2 * (b * b + c * c),
      2 * (a * b - c * d),
      2 * (a * c + b * d),
      0,
      2 * (a * b + c * d),
      1 - 2 * (a * a + c * c),
      2 * (b * c - a * d),
      0,
      2 * (a * c - b * d),
      2 * (b * c + a * d),
      1 - 2 * (a * a + b * b),
      0,
    ]
  }
  return chain(
    shift(numbers(change.translation, 3, 0)),
    spin(change.left_rotation),
    stretch(numbers(change.scale, 3, 1)),
    spin(change.right_rotation),
  )
}

const move = (faces: Face[], matrix: Matrix): Face[] =>
  matrix === SAME ? faces : faces.map((face) => ({ ...face, points: face.points.map((point) => moved(matrix, point)) as Face['points'] }))

function collect(source: Source, node: unknown, matrix: Matrix, parts: Part[], own: number | null, depth = 0): void {
  if (!isObject(node) || depth > DEEPEST) return
  const kind = plain(node.type)
  const place = node.transformation === undefined ? matrix : times(matrix, matrixOf(node.transformation))
  const go = (next: unknown) => collect(source, next, place, parts, own, depth + 1)
  if (kind === 'model' || (kind === '' && typeof node.model === 'string')) {
    const model = modelOf(source, String(node.model))
    if (!model) return
    const tints = colorsOf(source, node.tints, own)
    const faces = model.elements ? facesOf(model) : model.flat || model.textures.layer0 ? layersOf(model) : []
    const colored = faces.map((face) => ({ ...face, color: face.tint < 0 ? null : (tints[face.tint] ?? null) }))
    parts.push({ faces: move(colored, place), view: viewOf(model.display), front: model.front || !model.elements })
    return
  }
  if (kind === 'composite') {
    for (const next of Array.isArray(node.models) ? node.models : []) go(next)
    return
  }
  if (kind === 'condition') return go(node.on_false)
  if (kind === 'select') {
    const cases = (Array.isArray(node.cases) ? node.cases : []) as Definition[]
    const wanted =
      plain(node.property) === 'display_context' ? cases.find(({ when }) => [when].flat().map(plain).includes('gui')) : undefined
    return go(wanted?.model ?? node.fallback ?? cases[0]?.model)
  }
  if (kind === 'range_dispatch') {
    const entries = (Array.isArray(node.entries) ? node.entries : []) as Definition[]
    const reached = entries
      .filter(({ threshold }) => Number(threshold) <= 0)
      .sort((a, b) => Number(a.threshold) - Number(b.threshold))
      .at(-1)
    return go(reached?.model ?? node.fallback ?? entries[0]?.model)
  }
  if (kind !== 'special' || !isObject(node.model)) return
  const base = modelOf(source, String(node.base))
  const faces = shapeOf(node.model)
  if (base && faces) parts.push({ faces: move(faces, place), view: viewOf(base.display), front: base.front })
}

export function partsOf(source: Source, id: string, own: number | null): Part[] {
  const parts: Part[] = []
  const definition = source.json(fileOf('items', id, '.json'))
  const [space, path] = split(id)
  if (isObject(definition)) collect(source, definition.model, SAME, parts, own)
  else collect(source, { type: 'model', model: `${space}:item/${path}` }, SAME, parts, own)
  return parts
}
