import type { Picture } from '../png.ts'
import { partsOf, type Part, type Source } from './model.ts'
import { moved, type Vec } from './shapes.ts'

const FINE = 4
const FAINT = 0.1
const NEAR = 1e-5
const MOST_SHEETS = 12_000

const light = ([x, y, z]: Vec, front: boolean) =>
  front ? Math.min(1, 0.5 + 0.5 * z + 0.25 * Math.max(0, y)) : Math.max(0.5, Math.min(1, 0.699 - 0.141 * x + 0.259 * y + 0.15 * z))

interface Sheet {
  points: Vec[]
  uv: [number, number][]
  picture: Picture
  size: number
  color: Vec
  far: number
  clear: boolean
}

function sheetsOf(source: Source, parts: Part[], side: number): Sheet[] {
  const clearness = new Map<Picture, boolean>()
  const isClear = (picture: Picture) => {
    let known = clearness.get(picture)
    if (known === undefined) {
      known = false
      for (let at = 3; at < picture.width * picture.width * 4 && !known; at += 4)
        known = picture.pixels[at]! > 25 && picture.pixels[at]! < 250
      clearness.set(picture, known)
    }
    return known
  }
  return parts.flatMap(({ faces, view, front }) =>
    faces.flatMap((face): Sheet[] => {
      const picture = source.picture(face.texture)
      if (!picture) return []
      const seen = face.points.map((point) => moved(view, point))
      const [a, b, , d] = seen as [Vec, Vec, Vec, Vec]
      const [e, f] = [b.map((value, index) => value - a[index]!) as Vec, d.map((value, index) => value - a[index]!) as Vec]
      const normal: Vec = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]
      const size = Math.hypot(...normal)
      if (size < 1e-9) return []
      const away = normal[2] < 0
      if (away && !face.open) return []
      const shade = face.flat ? 1 : light(normal.map((value) => (away ? -value : value) / size) as Vec, front)
      const color = face.color ?? 0xffffff
      return [
        {
          points: seen.map(([x, y, z]) => [(0.5 + x) * side, (0.5 - y) * side, z]),
          uv: face.uv,
          picture,
          size: Math.min(picture.height, picture.width),
          color: [((color >> 16) / 255) * shade, (((color >> 8) & 255) / 255) * shade, ((color & 255) / 255) * shade],
          far: (a[2] + seen[2]![2]) / 2,
          clear: isClear(picture),
        },
      ]
    }),
  )
}

function paint(sheet: Sheet, side: number, colors: Float32Array, depths: Float32Array) {
  const [a, b, , d] = sheet.points as [Vec, Vec, Vec, Vec]
  const [ex, ey, fx, fy] = [b[0] - a[0], b[1] - a[1], d[0] - a[0], d[1] - a[1]]
  const area = ex * fy - ey * fx
  if (Math.abs(area) < 1e-6) return
  const [ua, va] = sheet.uv[0]!
  const [ue, ve] = [sheet.uv[1]![0] - ua, sheet.uv[1]![1] - va]
  const [uf, vf] = [sheet.uv[3]![0] - ua, sheet.uv[3]![1] - va]
  const { picture, size, color, clear } = sheet
  const { width, pixels } = picture
  const xs = sheet.points.map(([x]) => x)
  const ys = sheet.points.map(([, y]) => y)
  const [left, right] = [Math.max(0, Math.floor(Math.min(...xs))), Math.min(side - 1, Math.ceil(Math.max(...xs)))]
  const [top, bottom] = [Math.max(0, Math.floor(Math.min(...ys))), Math.min(side - 1, Math.ceil(Math.max(...ys)))]
  for (let row = top; row <= bottom; row++)
    for (let column = left; column <= right; column++) {
      const [x, y] = [column + 0.5 - a[0], row + 0.5 - a[1]]
      const s = (x * fy - y * fx) / area
      if (s < 0 || s > 1) continue
      const t = (ex * y - ey * x) / area
      if (t < 0 || t > 1) continue
      const z = a[2] + s * (b[2] - a[2]) + t * (d[2] - a[2])
      const at = row * side + column
      if (z < depths[at]! - NEAR) continue
      const u = Math.max(0, Math.min(width - 1, Math.floor((ua + s * ue + t * uf) * width)))
      const v = Math.max(
        0,
        Math.min(picture.height - 1, Math.floor((va + s * ve + t * vf) * (picture.height === width ? width : tall(picture, size)))),
      )
      const from = (v * width + u) * 4
      const alpha = pixels[from + 3]! / 255
      if (alpha < FAINT) continue
      const strong = clear ? alpha : 1
      const to = at * 4
      const rest = (1 - strong) * colors[to + 3]!
      const whole = strong + rest
      for (let part = 0; part < 3; part++)
        colors[to + part] = ((pixels[from + part]! / 255) * color[part]! * strong + colors[to + part]! * rest) / whole
      colors[to + 3] = whole
      depths[at] = z
    }
}

const tall = ({ width, height }: Picture, size: number) => (height > width && height % width === 0 ? size : height)

export function drawItem(source: Source, id: string, side: number, own: number | null = null): Uint8Array | null {
  const wide = side * FINE
  const sheets = sheetsOf(source, partsOf(source, id, own), wide).slice(0, MOST_SHEETS)
  if (sheets.length === 0) return null
  const colors = new Float32Array(wide * wide * 4)
  const depths = new Float32Array(wide * wide).fill(-1e9)
  for (const sheet of sheets.filter(({ clear }) => !clear)) paint(sheet, wide, colors, depths)
  for (const sheet of sheets.filter(({ clear }) => clear).sort((a, b) => a.far - b.far)) paint(sheet, wide, colors, depths)
  const pixels = new Uint8Array(side * side * 4)
  let visible = 0
  for (let row = 0; row < side; row++)
    for (let column = 0; column < side; column++) {
      let [red, green, blue, alpha] = [0, 0, 0, 0]
      for (let y = 0; y < FINE; y++)
        for (let x = 0; x < FINE; x++) {
          const at = ((row * FINE + y) * wide + column * FINE + x) * 4
          const weight = colors[at + 3]!
          red += colors[at]! * weight
          green += colors[at + 1]! * weight
          blue += colors[at + 2]! * weight
          alpha += weight
        }
      if (alpha === 0) continue
      visible++
      const at = (row * side + column) * 4
      pixels[at] = Math.round((red / alpha) * 255)
      pixels[at + 1] = Math.round((green / alpha) * 255)
      pixels[at + 2] = Math.round((blue / alpha) * 255)
      pixels[at + 3] = Math.round((alpha / (FINE * FINE)) * 255)
    }
  return visible > 0 ? pixels : null
}
