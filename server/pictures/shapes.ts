export type Vec = [number, number, number]
export type Matrix = readonly number[]

export interface Face {
  points: [Vec, Vec, Vec, Vec]
  uv: [number, number][]
  texture: string
  tint: number
  color: number | null
  open: boolean
  flat: boolean
}

export const SAME: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]

export const times = (a: Matrix, b: Matrix): Matrix =>
  [0, 1, 2].flatMap((row) =>
    [0, 1, 2, 3].map(
      (column) =>
        a[row * 4]! * b[column]! +
        a[row * 4 + 1]! * b[4 + column]! +
        a[row * 4 + 2]! * b[8 + column]! +
        (column === 3 ? a[row * 4 + 3]! : 0),
    ),
  )

export const moved = (a: Matrix, [x, y, z]: Vec): Vec => [
  a[0]! * x + a[1]! * y + a[2]! * z + a[3]!,
  a[4]! * x + a[5]! * y + a[6]! * z + a[7]!,
  a[8]! * x + a[9]! * y + a[10]! * z + a[11]!,
]

export const shift = ([x, y, z]: Vec): Matrix => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z]
export const stretch = ([x, y, z]: Vec): Matrix => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0]

export function turn(axis: 'x' | 'y' | 'z', angle: number): Matrix {
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  if (axis === 'x') return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]
  if (axis === 'y') return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0]
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]
}

export const chain = (...all: Matrix[]) => all.reduce(times, SAME)

interface Box {
  at: Vec
  size: Vec
  uv: [number, number]
  sheet: [number, number]
  texture: string
  grow?: number
  mirror?: boolean
  only?: 'north'
  pose?: Matrix
  color?: number
}

export const pose = (offset: Vec, [x, y, z]: Vec = [0, 0, 0]): Matrix =>
  chain(shift(offset.map((value) => value / 16) as Vec), turn('z', z), turn('y', y), turn('x', x))

function box({ at, size, uv, sheet, texture, grow = 0, mirror = false, only, pose: place = SAME, color }: Box): Face[] {
  const [w, h, d] = size
  const [u, v] = uv
  const low = at.map((value) => (value - grow) / 16) as Vec
  const high = at.map((value, index) => (value + size[index]! + grow) / 16) as Vec
  const [x1, x2] = mirror ? [high[0], low[0]] : [low[0], high[0]]
  const [, y1, z1] = low
  const [, y2, z2] = high
  const corners: Vec[] = [
    [x2, y1, z1],
    [x2, y2, z1],
    [x1, y2, z1],
    [x1, y1, z2],
    [x2, y1, z2],
    [x2, y2, z2],
    [x1, y2, z2],
    [x1, y1, z1],
  ]
  const sides: [name: string, corners: number[], u1: number, v1: number, u2: number, v2: number][] = [
    ['down', [4, 3, 7, 0], u + d, v, u + d + w, v + d],
    ['up', [1, 2, 6, 5], u + d + w, v + d, u + d + w + w, v],
    ['west', [7, 3, 6, 2], u, v + d, u + d, v + d + h],
    ['north', [0, 7, 2, 1], u + d, v + d, u + d + w, v + d + h],
    ['east', [4, 0, 1, 5], u + d + w, v + d, u + d + w + d, v + d + h],
    ['south', [3, 4, 5, 6], u + d + w + d, v + d, u + d + w + d + w, v + d + h],
  ]
  const [width, height] = sheet
  return sides
    .filter(([name]) => !only || name === only)
    .map(([, places, u1, v1, u2, v2]) => ({
      points: places.map((index) => moved(place, corners[index]!)) as Face['points'],
      uv: [
        [u2 / width, v1 / height],
        [u1 / width, v1 / height],
        [u1 / width, v2 / height],
        [u2 / width, v2 / height],
      ],
      texture,
      tint: -1,
      color: color ?? null,
      open: true,
      flat: false,
    }))
}

const PI = Math.PI
const DYES: Record<string, number> = {
  white: 0xf9fffe,
  orange: 0xf9801d,
  magenta: 0xc74ebd,
  light_blue: 0x3ab3da,
  yellow: 0xfed83d,
  lime: 0x80c71f,
  pink: 0xf38baa,
  gray: 0x474f52,
  light_gray: 0x9d9d97,
  cyan: 0x169c9c,
  purple: 0x8932b8,
  blue: 0x3c44aa,
  brown: 0x835432,
  green: 0x5e7c16,
  red: 0xb02e26,
  black: 0x1d1d21,
}
const HEADS: Record<string, { texture: string; tall: boolean; hat: boolean }> = {
  skeleton: { texture: 'entity/skeleton/skeleton', tall: false, hat: false },
  wither_skeleton: { texture: 'entity/skeleton/wither_skeleton', tall: false, hat: false },
  creeper: { texture: 'entity/creeper/creeper', tall: false, hat: false },
  zombie: { texture: 'entity/zombie/zombie', tall: true, hat: true },
  player: { texture: 'entity/player/wide/steve', tall: true, hat: true },
}

const bare = (name: unknown) => String(name ?? '').replace(/^[\w.-]+:/, '')

function head(kind: string): Face[] | null {
  const plain = HEADS[kind]
  if (plain) {
    const { texture, tall, hat } = plain
    const sheet: [number, number] = [64, tall ? 64 : 32]
    return [
      ...box({ at: [-4, -8, -4], size: [8, 8, 8], uv: [0, 0], sheet, texture }),
      ...(hat ? box({ at: [-4, -8, -4], size: [8, 8, 8], uv: [32, 0], sheet, texture, grow: 0.25 }) : []),
    ]
  }
  if (kind === 'piglin') {
    const base = { sheet: [64, 64] as [number, number], texture: 'entity/piglin/piglin' }
    return [
      ...box({ ...base, at: [-5, -8, -4], size: [10, 8, 8], uv: [0, 0] }),
      ...box({ ...base, at: [-2, -4, -5], size: [4, 4, 1], uv: [31, 1] }),
      ...box({ ...base, at: [2, -2, -5], size: [1, 2, 1], uv: [2, 4] }),
      ...box({ ...base, at: [-3, -2, -5], size: [1, 2, 1], uv: [2, 0] }),
      ...box({ ...base, at: [0, 0, -2], size: [1, 5, 4], uv: [51, 6], pose: pose([4.5, -6, 0], [0, 0, -PI / 6]) }),
      ...box({ ...base, at: [-1, 0, -2], size: [1, 5, 4], uv: [39, 6], pose: pose([-4.5, -6, 0], [0, 0, PI / 6]) }),
    ]
  }
  if (kind !== 'dragon') return null
  const base = { sheet: [256, 256] as [number, number], texture: 'entity/enderdragon/dragon' }
  const skull = chain(pose([0, -7.986666, 0]), stretch([0.75, 0.75, 0.75]))
  return [
    ...box({ ...base, at: [-6, -1, -24], size: [12, 5, 16], uv: [176, 44], pose: skull }),
    ...box({ ...base, at: [-8, -8, -10], size: [16, 16, 16], uv: [112, 30], pose: skull }),
    ...box({ ...base, at: [-5, -12, -4], size: [2, 4, 6], uv: [0, 0], mirror: true, pose: skull }),
    ...box({ ...base, at: [-5, -3, -22], size: [2, 2, 4], uv: [112, 0], mirror: true, pose: skull }),
    ...box({ ...base, at: [3, -12, -4], size: [2, 4, 6], uv: [0, 0], pose: skull }),
    ...box({ ...base, at: [3, -3, -22], size: [2, 2, 4], uv: [112, 0], pose: skull }),
    ...box({ ...base, at: [-6, 0, -16], size: [12, 4, 16], uv: [176, 65], pose: chain(skull, pose([0, 4, -8], [0.2, 0, 0])) }),
  ]
}

function pot(): Face[] {
  const base = { sheet: [32, 32] as [number, number], texture: 'entity/decorated_pot/decorated_pot_base' }
  const side = {
    at: [0, 0, 0] as Vec,
    size: [14, 16, 0] as Vec,
    uv: [1, 0] as [number, number],
    sheet: [16, 16] as [number, number],
    texture: 'entity/decorated_pot/decorated_pot_side',
    only: 'north' as const,
  }
  const lid = { ...base, at: [0, 0, 0] as Vec, size: [14, 0, 14] as Vec, uv: [-14, 13] as [number, number] }
  const neck = pose([0, 37, 16], [PI, 0, 0])
  return [
    ...box({ ...base, at: [4, 17, 4], size: [8, 3, 8], uv: [0, 0], grow: -0.1, pose: neck }),
    ...box({ ...base, at: [5, 20, 5], size: [6, 1, 6], uv: [0, 5], grow: 0.2, pose: neck }),
    ...box({ ...lid, pose: pose([1, 16, 1]) }),
    ...box({ ...lid, pose: pose([1, 0, 1]) }),
    ...box({ ...side, pose: pose([15, 16, 1], [0, 0, PI]) }),
    ...box({ ...side, pose: pose([1, 16, 1], [0, -PI / 2, PI]) }),
    ...box({ ...side, pose: pose([15, 16, 15], [0, PI / 2, PI]) }),
    ...box({ ...side, pose: pose([1, 16, 15], [PI, 0, 0]) }),
  ]
}

function golem(texture: string): Face[] {
  const base = { sheet: [64, 64] as [number, number], texture }
  const from = (x: number, y: number) => chain(turn('z', PI), pose([x, y, 0]))
  return [
    ...box({ ...base, at: [-4, -6, -3], size: [8, 6, 6], uv: [0, 15], pose: from(0, -5) }),
    ...box({ ...base, at: [-4, -5, -5], size: [8, 5, 10], uv: [0, 0], pose: from(0, -11) }),
    ...box({ ...base, at: [-1, -2, -6], size: [2, 3, 2], uv: [56, 0], pose: from(0, -11) }),
    ...box({ ...base, at: [-1, -9, -1], size: [2, 4, 2], uv: [37, 8], pose: from(0, -11) }),
    ...box({ ...base, at: [-2, -13, -2], size: [4, 4, 4], uv: [37, 0], pose: from(0, -11) }),
    ...box({ ...base, at: [-3, -1, -2], size: [3, 10, 4], uv: [36, 16], pose: from(-4, -11) }),
    ...box({ ...base, at: [0, -1, -2], size: [3, 10, 4], uv: [50, 16], pose: from(4, -11) }),
    ...box({ ...base, at: [-4, 0, -2], size: [4, 5, 4], uv: [0, 27], pose: from(0, -5) }),
    ...box({ ...base, at: [0, 0, -2], size: [4, 5, 4], uv: [16, 27], pose: from(0, -5) }),
  ]
}

export function shapeOf(wish: Record<string, unknown>): Face[] | null {
  const kind = bare(wish.type)
  const square: [number, number] = [64, 64]
  if (kind === 'chest') {
    const base = { sheet: square, texture: `entity/chest/${bare(wish.texture) || 'normal'}` }
    return [
      ...box({ ...base, at: [1, 0, 1], size: [14, 10, 14], uv: [0, 19] }),
      ...box({ ...base, at: [1, 0, 0], size: [14, 5, 14], uv: [0, 0], pose: pose([0, 9, 1]) }),
      ...box({ ...base, at: [7, -2, 14], size: [2, 4, 1], uv: [0, 0], pose: pose([0, 9, 1]) }),
    ]
  }
  if (kind === 'shulker_box') {
    const base = { sheet: square, texture: `entity/shulker/${bare(wish.texture) || 'shulker'}`, pose: pose([0, 24, 0]) }
    return [
      ...box({ ...base, at: [-8, -8, -8], size: [16, 8, 16], uv: [0, 28] }),
      ...box({ ...base, at: [-8, -16, -8], size: [16, 12, 16], uv: [0, 0] }),
    ]
  }
  if (kind === 'banner') {
    const base = { sheet: square, texture: 'entity/banner/banner_base' }
    const flag = { at: [-10, 0, -2] as Vec, size: [20, 40, 1] as Vec, uv: [0, 0] as [number, number], pose: pose([0, -44, 0]) }
    return [
      ...box({ ...base, at: [-1, -42, -1], size: [2, 42, 2], uv: [44, 0] }),
      ...box({ ...base, at: [-10, -44, -1], size: [20, 2, 2], uv: [0, 42] }),
      ...box({ ...base, ...flag }),
      ...box({ ...base, ...flag, texture: 'entity/banner/base', grow: 0.01, color: DYES[bare(wish.color)] ?? 0xffffff }),
    ]
  }
  if (kind === 'head') return head(bare(wish.kind))
  if (kind === 'player_head') return head('player')
  if (kind === 'shield') {
    const base = { sheet: square, texture: 'entity/shield/shield_base_nopattern' }
    return [
      ...box({ ...base, at: [-6, -11, -2], size: [12, 22, 1], uv: [0, 0] }),
      ...box({ ...base, at: [-1, -3, -1], size: [2, 6, 6], uv: [26, 0] }),
    ]
  }
  if (kind === 'conduit') return box({ at: [-3, -3, -3], size: [6, 6, 6], uv: [0, 0], sheet: [32, 16], texture: 'entity/conduit/base' })
  if (kind === 'decorated_pot') return pot()
  if (kind === 'copper_golem_statue') return golem(bare(wish.texture).replace(/^textures\/|\.png$/g, ''))
  return null
}
