import type { Scene } from '@shared/look.ts'
import { DAYLIGHT } from '../charts/tones.ts'

type Color = [red: number, green: number, blue: number]

export interface Paint {
  ground: Color
  accent: Color
  second: Color
  ink: Color
  deep: Color
}

type Step = (time: number) => void

const hex = (text: string) => [1, 3, 5].map((at) => parseInt(text.slice(at, at + 2), 16) || 0) as Color
const BLACK = hex(DAYLIGHT.black)
const WHITE = hex(DAYLIGHT.white)

const pack = ([red, green, blue]: Color) => ((255 << 24) | (Math.round(blue) << 16) | (Math.round(green) << 8) | Math.round(red)) >>> 0
const mix = (from: Color, to: Color, share: number): Color => [
  from[0] + (to[0] - from[0]) * share,
  from[1] + (to[1] - from[1]) * share,
  from[2] + (to[2] - from[2]) * share,
]
const ramp = (stops: Color[], count: number) =>
  Uint32Array.from({ length: count }, (_, index) => {
    const at = (index / Math.max(1, count - 1)) * (stops.length - 1)
    const low = Math.min(stops.length - 2, Math.floor(at))
    return pack(mix(stops[low]!, stops[low + 1]!, at - low))
  })

const chance = (x: number, y: number, seed = 1) => {
  let hash = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed, 2246822519)
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177)
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296
}
const smooth = (value: number) => value * value * (3 - 2 * value)
const noise = (x: number, y: number, seed = 1) => {
  const [left, top] = [Math.floor(x), Math.floor(y)]
  const [across, down] = [smooth(x - left), smooth(y - top)]
  const upper = chance(left, top, seed) * (1 - across) + chance(left + 1, top, seed) * across
  const lower = chance(left, top + 1, seed) * (1 - across) + chance(left + 1, top + 1, seed) * across
  return upper * (1 - down) + lower * down
}
const layered = (x: number, y: number, seed: number) =>
  noise(x, y, seed) * 0.55 + noise(x * 2.1, y * 2.1, seed + 1) * 0.3 + noise(x * 4.3, y * 4.3, seed + 2) * 0.15

class Sheet {
  readonly image: ImageData
  readonly wide: number
  readonly high: number
  readonly pixels: Uint32Array
  constructor(image: ImageData) {
    this.image = image
    this.wide = image.width
    this.high = image.height
    this.pixels = new Uint32Array(image.data.buffer)
  }
  box(x: number, y: number, wide: number, high: number, color: number) {
    const [left, right] = [Math.max(0, Math.round(x)), Math.min(this.wide, Math.round(x + wide))]
    const [top, bottom] = [Math.max(0, Math.round(y)), Math.min(this.high, Math.round(y + high))]
    if (right <= left) return
    for (let row = top; row < bottom; row++) this.pixels.fill(color, row * this.wide + left, row * this.wide + right)
  }
  dot(x: number, y: number, color: number) {
    const [left, top] = [Math.round(x), Math.round(y)]
    if (left >= 0 && top >= 0 && left < this.wide && top < this.high) this.pixels[top * this.wide + left] = color
  }
  veil(x: number, y: number, [red, green, blue]: Color, share: number) {
    const [left, top] = [Math.round(x), Math.round(y)]
    if (left < 0 || top < 0 || left >= this.wide || top >= this.high || share <= 0) return
    const at = (top * this.wide + left) * 4
    const { data } = this.image
    data[at] = data[at]! + (red - data[at]!) * share
    data[at + 1] = data[at + 1]! + (green - data[at + 1]!) * share
    data[at + 2] = data[at + 2]! + (blue - data[at + 2]!) * share
  }
  glow(x: number, y: number, radius: number, color: Color, share: number) {
    for (let dy = -radius; dy <= radius; dy++)
      for (let dx = -radius; dx <= radius; dx++) {
        const far = Math.hypot(dx, dy) / radius
        if (far < 1) this.veil(x + dx, y + dy, color, (1 - far) ** 2 * share)
      }
  }
  fall(top: number, bottom: number, colors: Uint32Array) {
    const steps = colors.length
    for (let row = Math.max(0, Math.floor(top)); row < Math.min(this.high, bottom); row++) {
      const exact = ((row - top) / (bottom - top)) * (steps - 1)
      const low = Math.floor(exact)
      const share = exact - low
      for (let column = 0; column < this.wide; column++) {
        const over = share > ((column + row * 2) % 4) / 4 + 0.125 ? 1 : 0
        this.pixels[row * this.wide + column] = colors[Math.min(steps - 1, low + over)]!
      }
    }
  }
}

const kept = (sheet: Sheet, draw: () => void) => {
  draw()
  const copy = sheet.pixels.slice()
  return () => sheet.pixels.set(copy)
}

const ridge = (count: number, height: (at: number) => number) => Int16Array.from({ length: count }, (_, at) => Math.round(height(at)))

const sprinkle = (count: number, seed: number) =>
  Array.from({ length: count }, (_, index) => ({
    x: chance(index, 1, seed),
    y: chance(index, 2, seed),
    speed: 0.5 + chance(index, 3, seed),
    turn: chance(index, 4, seed) * Math.PI * 2,
    size: chance(index, 5, seed),
  }))

function lava(sheet: Sheet, { ground, accent, second, ink, deep }: Paint): Step {
  const { wide, high, pixels } = sheet
  const lake = Math.round(high * 0.8)
  const glow = ramp([mix(ground, deep, 0.35), ground, mix(ground, accent, 0.14), mix(ground, accent, 0.34)], 14)
  const heat = ramp([mix(accent, deep, 0.55), mix(accent, deep, 0.25), accent, second, mix(second, ink, 0.6)], 9)
  const far = pack(mix(ground, accent, 0.09))
  const near = pack(mix(ground, deep, 0.45))
  const roof = ridge(wide, (x) => high * (0.05 + layered(x / 38, 3, 5) ** 2 * 0.34 + (noise(x / 5, 1, 9) > 0.72 ? 0.05 : 0)))
  const back = ridge(wide, (x) => high * (0.86 - layered(x / 46, 8, 14) * 0.42))
  const front = ridge(wide, (x) => high * (1.02 - Math.max(0, layered(x / 30, 2, 31) - 0.42) * 1.3))
  const falls = [0.17, 0.62, 0.86].map((x, index) => ({ x: Math.round(wide * x), size: 3 + ((index * 5) % 4) }))
  const restore = kept(sheet, () => {
    sheet.fall(0, high, glow)
    for (let x = 0; x < wide; x++) sheet.box(x, Math.floor(back[x]! / 3) * 3, 1, high, far)
  })
  const sparks = sprinkle(Math.round(wide / 5), 77)
  return (time) => {
    restore()
    for (const { x, size } of falls)
      for (let y = Math.floor(roof[x]! / 2); y < lake; y++)
        for (let dx = 0; dx < size; dx++) {
          const flow = noise((x + dx) / 2, y / 7 - time * 2.2, 4)
          pixels[y * wide + x + dx] = heat[Math.min(8, Math.floor(2 + flow * 5))]!
        }
    for (let x = 0; x < wide; x++) sheet.box(x, 0, 1, Math.floor(roof[x]! / 3) * 3, near)
    for (let y = lake; y < high; y++) {
      const depth = (y - lake) / (high - lake)
      for (let x = 0; x < wide; x++) {
        const value = noise(x / 11 + time * 0.12, y / 4 - time * 0.09, 3) * 0.65 + noise(x / 5 - time * 0.2, y / 2.5, 6) * 0.35
        pixels[y * wide + x] = heat[Math.max(0, Math.min(8, Math.floor(value * 10.5 - depth * 2.4)))]!
      }
    }
    for (let x = 0; x < wide; x++) sheet.box(x, Math.floor(front[x]! / 2) * 2, 1, high, near)
    for (const { x, y, speed, turn, size } of sparks) {
      const life = (y + time * 0.045 * speed) % 1
      const left = x * wide + Math.sin(time * 0.7 * speed + turn) * 6
      const top = lake - life * lake * 0.95
      const share = (1 - life) * 0.95
      sheet.veil(left, top, size > 0.6 ? second : accent, share)
      if (size > 0.82) sheet.glow(left, top, 3, accent, share * 0.35)
    }
  }
}

interface Island {
  x: number
  y: number
  wide: number
  deep: number
  seed: number
}

function stars(sheet: Sheet, { ground, accent, second, ink, deep }: Paint): Step {
  const { wide, high, pixels } = sheet
  const cloud = ramp([mix(ground, deep, 0.4), ground, mix(ground, second, 0.2), mix(ground, second, 0.42)], 10)
  const restore = kept(sheet, () => {
    for (let y = 0; y < high; y++)
      for (let x = 0; x < wide; x++) {
        const band = 1 - Math.min(1, Math.abs(y - high * 0.42 + (x - wide / 2) * 0.28) / (high * 0.62))
        const value = layered(x / 40, y / 26, 12) * 0.9 * band + chance(x, y, 3) * 0.05
        pixels[y * wide + x] = cloud[Math.max(0, Math.min(9, Math.floor(value * 13)))]!
      }
  })
  const sky = sprinkle(Math.round((wide * high) / 260), 21)
  const stone = [mix(accent, ink, 0.25), mix(accent, ground, 0.25), mix(accent, ground, 0.5), mix(accent, ground, 0.72)].map(pack)
  const plant = [pack(mix(second, ink, 0.15)), pack(mix(second, ground, 0.35))]
  const islands: Island[] = [
    { x: 0.8, y: 0.3, wide: 0.22, deep: 0.2, seed: 1 },
    { x: 0.1, y: 0.62, wide: 0.17, deep: 0.17, seed: 2 },
    { x: 0.5, y: 0.13, wide: 0.08, deep: 0.08, seed: 3 },
    { x: 0.62, y: 0.86, wide: 0.13, deep: 0.12, seed: 4 },
    { x: 0.3, y: 0.24, wide: 0.05, deep: 0.05, seed: 5 },
  ]
  const float = ({ x, y, wide: share, deep, seed }: Island, time: number) => {
    const half = Math.max(5, Math.round((share * wide) / 2))
    const middle = Math.round(x * wide)
    const top = Math.round(y * high + Math.sin(time * 0.35 + seed * 2) * 2)
    for (let dx = -half; dx <= half; dx++) {
      const edge = 1 - Math.abs(dx) / half
      const down = Math.round(edge ** 0.7 * deep * high * (0.55 + noise(dx / 3 + 40, seed, 8) * 0.6))
      const rise = Math.round(noise(dx / 6 + 90, seed, 5) * 3 * edge)
      for (let dy = -rise; dy <= down; dy++) {
        const shade = dy <= -rise + 1 ? 0 : dy < down * 0.35 ? 1 : dy < down * 0.7 ? 2 : 3
        const rough = chance(dx, dy, seed) > 0.8 ? 1 : 0
        sheet.dot(middle + dx, top + dy, stone[Math.min(3, shade + rough)]!)
      }
      if (half > 9 && dx % 7 === (seed % 5) - 2 && edge > 0.25) {
        const tall = 4 + Math.floor(chance(dx, 9, seed) * 9)
        sheet.box(middle + dx, top - rise - tall, 1, tall, plant[1]!)
        if (tall > 6) sheet.box(middle + dx - 2, top - rise - tall + 2, 5, 1, plant[1]!)
        sheet.box(middle + dx - 1, top - rise - tall - 1, 3, 2, plant[0]!)
      }
    }
  }
  return (time) => {
    restore()
    for (const { x, y, speed, turn, size } of sky) {
      const share = 0.25 + (Math.sin(time * speed + turn) + 1) * 0.35
      sheet.veil(x * wide, y * high, size > 0.75 ? accent : ink, share * (0.35 + size * 0.6))
      if (size > 0.965) sheet.glow(x * wide, y * high, 3, second, share * 0.8)
    }
    islands.forEach((island) => float(island, time))
    for (const { x, y, speed, turn } of sky.slice(0, Math.round(wide / 14))) {
      const life = (turn + time * 0.05 * speed) % 1
      sheet.veil(x * wide + Math.sin(time * 0.4 + turn) * 5, (y + 0.15 - life * 0.3) * high, second, Math.sin(life * Math.PI) * 0.8)
    }
  }
}

const trees = (sheet: Sheet, line: Int16Array, color: number, gap: number, tall: number, seed: number) => {
  for (let slot = 0; slot * gap < sheet.wide; slot++) {
    const x = Math.round(slot * gap + chance(slot, 1, seed) * gap)
    const height = Math.round(tall * (0.6 + chance(slot, 2, seed) * 0.6))
    const foot = line[Math.min(sheet.wide - 1, x)]! + 1
    for (let up = 0; up < height; up++) {
      const half = Math.floor(((up % 4) + 1 + ((height - up) / height) * -1 + (1 - up / height) * height * 0.24) / 1.35)
      sheet.box(x - half, foot - up, half * 2 + 1, 1, color)
    }
  }
}

function aurora(sheet: Sheet, { ground, accent, second, ink, deep }: Paint): Step {
  const { wide, high } = sheet
  const sky = ramp([mix(ground, deep, 0.3), ground, mix(ground, second, 0.13)], 12)
  const hills = ridge(wide, (x) => high * (0.93 - layered(x / 44, 2, 40) ** 1.4 * 0.62))
  const near = ridge(wide, (x) => high * (0.97 - layered(x / 60, 5, 60) * 0.16))
  const [rock, dark, snow] = [mix(ground, ink, 0.12), mix(ground, deep, 0.45), mix(ground, ink, 0.5)].map(pack) as [number, number, number]
  const restore = kept(sheet, () => sheet.fall(0, high, sky))
  const dots = sprinkle(Math.round((wide * high) / 420), 8)
  const curtains = [accent, second, accent].map((tone) => Array.from({ length: 12 }, (_, at) => mix(tone, second, at / 14)))
  const front = () => {
    for (let x = 0; x < wide; x++) {
      const top = hills[x]!
      sheet.box(x, top, 1, high, rock)
      sheet.box(x, top, 1, Math.max(0, Math.round((high * 0.74 - top) * 0.5) + (chance(x, 1, 2) > 0.5 ? 1 : 0)), snow)
      sheet.box(x, near[x]!, 1, high, dark)
    }
    trees(sheet, near, dark, 9, high * 0.13, 5)
  }
  return (time) => {
    restore()
    for (const { x, y, speed, turn, size } of dots)
      sheet.veil(x * wide, y * high * 0.75, ink, (0.2 + (Math.sin(time * speed + turn) + 1) * 0.25) * (0.4 + size * 0.6))
    for (let band = 0; band < 3; band++) {
      const tones = curtains[band]!
      for (let x = 0; x < wide; x++) {
        const way = x / wide
        const foot =
          high * (0.25 + band * 0.11) +
          Math.sin(way * 5 + time * 0.16 + band * 2) * high * 0.085 +
          Math.sin(way * 13 - time * 0.23 + band) * high * 0.03
        const tall = high * (0.2 + noise(x / 9 + band * 30, time * 0.35, band + 1) * 0.22)
        const strong = 0.18 + noise(x / 14 - time * 0.4, band * 9 + time * 0.12, 7) * 0.62
        const fade = Math.sin(Math.min(1, Math.max(0, way * 1.1 + 0.02 - band * 0.06)) * Math.PI) ** 0.6
        for (let up = 0; up < tall; up++) {
          const share = up < 2 ? 0.6 + up * 0.2 : (1 - up / tall) ** 1.6
          sheet.veil(x, foot - up, tones[Math.min(11, Math.floor((up / tall) * 12))]!, share * strong * fade)
        }
      }
    }
    front()
  }
}

function sun(sheet: Sheet, { ground, accent, second, ink, deep }: Paint): Step {
  const { wide, high, pixels } = sheet
  const floor = Math.round(high * 0.5)
  const sky = ramp([mix(ground, deep, 0.35), ground, mix(ground, accent, 0.2), mix(ground, accent, 0.45)], 16)
  const disc = ramp([mix(second, WHITE, 0.1), mix(accent, WHITE, 0.45), accent, mix(accent, ground, 0.3)], 16)
  const middle = wide * 0.5
  const radius = high * 0.3
  const peaks = ridge(wide, (x) => {
    const side = Math.min(1, Math.abs(x - middle) / (wide * 0.5))
    return floor - Math.max(0, side - 0.28) * high * 0.42 * (0.35 + Math.abs(((x / 17) % 2) - 1) * 0.4 + noise(x / 9, 3, 4) * 0.5)
  })
  const shine = pack(mix(second, ground, 0.15))
  const rock = pack(mix(ground, second, 0.08))
  const low = pack(mix(ground, deep, 0.3))
  const restore = kept(sheet, () => {
    sheet.fall(0, floor, sky)
    for (let y = Math.floor(floor - radius * 1.35); y < floor; y++) {
      const share = (y - (floor - radius * 1.35)) / (radius * 1.9)
      const from = floor - radius * 0.35 - y
      const half = Math.sqrt(Math.max(0, radius ** 2 - from ** 2))
      const cut = share > 0.38 && (floor - y) % 7 < share * 5 - 1
      if (y >= 0 && half > 0 && !cut) sheet.box(middle - half, y, half * 2, 1, disc[Math.min(15, Math.floor(share * 16))]!)
    }
    for (let x = 0; x < wide; x++) {
      sheet.box(x, peaks[x]!, 1, floor - peaks[x]!, rock)
      if (peaks[x]! < floor - 1) sheet.dot(x, peaks[x]!, shine)
    }
  })
  const dots = sprinkle(Math.round(wide / 3), 6)
  return (time) => {
    restore()
    for (const { x, y, speed, turn } of dots)
      if (y * high * 0.4 < floor - radius * 1.35 || Math.abs(x * wide - middle) > radius)
        sheet.veil(x * wide, y * high * 0.42, ink, 0.2 + (Math.sin(time * speed + turn) + 1) * 0.25)
    for (let y = floor; y < high; y++) pixels.fill(low, y * wide, (y + 1) * wide)
    const depth = high - floor
    for (let line = 0; line < 16; line++) {
      const near = ((line + time * 0.5) % 16) / 16
      sheet.box(0, floor + near ** 2.4 * depth, wide, 1, pack(mix(ground, second, 0.18 + near * 0.6)))
    }
    for (let y = floor; y < high; y++) {
      const near = (y - floor) / depth
      const gap = 5 + near * wide * 0.13
      const color = mix(ground, accent, 0.25 + near * 0.6)
      for (let line = 0; line * gap < wide / 2 + gap; line++) {
        sheet.dot(middle + line * gap, y, pack(color))
        sheet.dot(middle - line * gap, y, pack(color))
      }
    }
    sheet.box(0, floor, wide, 1, pack(mix(second, WHITE, 0.3)))
  }
}

function rings(sheet: Sheet, { ground, accent, second, deep }: Paint): Step {
  const { wide, high, pixels } = sheet
  const tones = ramp([mix(ground, deep, 0.45), ground, mix(ground, second, 0.35), mix(ground, second, 0.7)], 8)
  const veins: [x: number, y: number, turn: number][] = []
  const restore = kept(sheet, () => {
    for (let y = 0; y < high; y++)
      for (let x = 0; x < wide; x++) {
        const value = layered(x / 13, y / 11, 6)
        const thread = Math.abs(noise(x / 17, y / 14, 30) - 0.5)
        if (thread < 0.022 && value > 0.4) veins.push([x, y, chance(x >> 2, y >> 2, 2) * 6.28])
        pixels[y * wide + x] = tones[Math.max(0, Math.min(5, Math.floor(value * 7 - 1 + chance(x, y, 4) * 0.9)))]!
      }
  })
  const spots = [
    [0.86, 0.2],
    [0.14, 0.72],
    [0.58, 0.9],
  ].map(([x, y]) => [Math.round(x! * wide), Math.round(y! * high)] as const)
  const sensor = (x: number, y: number, lit: number) => {
    sheet.box(x - 4, y, 9, 4, tones[7]!)
    sheet.box(x - 3, y + 1, 7, 2, pack(mix(second, accent, lit)))
    for (const side of [-4, 4]) {
      sheet.box(x + side, y - 4 - lit * 2, 1, 5, pack(mix(second, accent, lit)))
      sheet.box(x + side * 0.5, y - 3, 1, 3, tones[7]!)
    }
  }
  return (time) => {
    restore()
    for (const [x, y, turn] of veins) sheet.veil(x, y, accent, 0.12 + Math.max(0, Math.sin(time * 0.8 + turn)) * 0.5)
    spots.forEach(([middle, center], index) => {
      const life = ((time + index * 2.7) % 8) / 5
      if (life < 1) {
        const radius = life * Math.max(wide, high) * 0.45
        const count = Math.ceil(radius * 6.4)
        for (let ring = 0; ring < 3; ring++)
          for (let at = 0; at < count; at++) {
            const angle = (at / count) * Math.PI * 2
            const far = radius - ring * 5
            if (far > 0)
              sheet.veil(middle + Math.cos(angle) * far, center + Math.sin(angle) * far * 0.8, accent, (1 - life) * (0.6 - ring * 0.17))
          }
      }
      sheet.glow(middle, center, 14, accent, 0.1 + Math.max(0, 1 - life * 2) * 0.4)
      sensor(middle, center, Math.max(0, 1 - life * 2))
    })
  }
}

interface Puff {
  x: number
  y: number
  wide: number
  high: number
}

const puffs = (count: number, top: number, bottom: number, size: number, seed: number): Puff[] =>
  Array.from({ length: count }, (_, index) => ({
    x: (index + chance(index, 1, seed) * 0.7) / count,
    y: top + chance(index, 2, seed) * (bottom - top),
    wide: Math.round((3 + chance(index, 3, seed) * 5) * size),
    high: size,
  }))

const drift = (sheet: Sheet, { x, y, wide, high }: Puff, shift: number, top: number, under: number, seed: number) => {
  const span = sheet.wide + wide * 2
  const left = Math.round(((((x * span + shift) % span) + span) % span) - wide)
  const base = Math.round(y * sheet.high)
  sheet.box(left, base, wide, high, top)
  sheet.box(left + high, base - high, wide - high * (1 + (seed % 3)), high, top)
  if (wide > high * 5) sheet.box(left + high * 2, base - high * 2, wide - high * 5, high, top)
  sheet.box(left, base + high - Math.max(1, Math.round(high / 3)), wide, Math.max(1, Math.round(high / 3)), under)
}

const hill = (
  sheet: Sheet,
  seed: number,
  shift: number,
  base: number,
  tall: number,
  colors: [grass: number, side: number, earth: number, deep: number],
) => {
  const block = 4
  const first = Math.floor(shift / block)
  for (let slot = 0; slot <= sheet.wide / block + 1; slot++) {
    const column = first + slot
    const left = column * block - Math.floor(shift)
    const top = Math.round((sheet.high * base - layered(column / 13, 1, seed) * sheet.high * tall) / block) * block
    for (let y = top; y < sheet.high; y += block) {
      const row = (y - top) / block
      const rough = chance(column, y, seed)
      sheet.box(left, y, block, block, row === 0 ? colors[1] : row < 3 ? colors[2] : colors[3])
      if (rough > 0.55) sheet.box(left + 1 + Math.floor(rough * 2), y + 1, 1, 1, row < 3 ? colors[3] : colors[2])
    }
    sheet.box(left, top, block, 1, colors[0])
    if (chance(column, 5, seed) > 0.5) sheet.box(left + 1, top + 1, 2, 1, colors[0])
  }
}

function night(sheet: Sheet, { ground, accent, second, ink, deep }: Paint): Step {
  const { wide, high } = sheet
  const sky = ramp([mix(ground, deep, 0.35), ground, mix(ground, second, 0.2), mix(ground, second, 0.35)], 12)
  const restore = kept(sheet, () => sheet.fall(0, high, sky))
  const dots = sprinkle(Math.round((wide * high) / 420), 15)
  const clouds = puffs(6, 0.09, 0.4, 5, 9)
  const pale = [mix(ground, ink, 0.24), mix(ground, ink, 0.16)].map(pack)
  const tone = (share: number): [number, number, number, number] => [
    pack(mix(ground, accent, 0.75 * share)),
    pack(mix(ground, mix(accent, second, 0.5), 0.5 * share)),
    pack(mix(ground, second, 0.42 * share)),
    pack(mix(ground, ink, 0.17 * share)),
  ]
  const [far, near] = [tone(0.45), tone(1)]
  const [moon, crater] = [pack(mix(ground, ink, 0.92)), pack(mix(ground, ink, 0.72))]
  return (time) => {
    restore()
    for (const { x, y, speed, turn, size } of dots)
      sheet.veil(x * wide, y * high * 0.7, ink, (0.2 + (Math.sin(time * speed + turn) + 1) * 0.3) * (0.4 + size * 0.6))
    const [left, top] = [Math.round(wide * 0.7), Math.round(high * 0.045)]
    sheet.glow(left + 8, top + 8, 34, ink, 0.2)
    sheet.box(left, top, 16, 16, moon)
    for (const [x, y, size] of [
      [3, 3, 4],
      [10, 5, 3],
      [6, 11, 3],
      [12, 11, 2],
    ] as const)
      sheet.box(left + x, top + y, size, size, crater)
    clouds.forEach((cloud, index) => drift(sheet, cloud, time * 1.6, pale[0]!, pale[1]!, index))
    hill(sheet, 71, time * 0.7 + 400, 0.96, 0.42, far)
    hill(sheet, 33, time * 1.5 + 90, 1.06, 0.36, near)
    for (let torch = 0; torch < 6; torch++) {
      const span = wide + 60
      const x = ((((torch * span) / 6 + 20 - time * 1.5) % span) + span) % span
      const column = Math.floor((x + Math.floor(time * 1.5 + 90)) / 4)
      const y = Math.round((high * 1.06 - layered(column / 13, 1, 33) * high * 0.36) / 4) * 4
      sheet.glow(x, y - 5, 11 + Math.round(Math.sin(time * 9 + torch)), hex(DAYLIGHT.torch), 0.5)
      sheet.box(x, y - 4, 1, 4, pack(mix(second, ink, 0.1)))
      sheet.box(x, y - 5, 1, 1, pack(hex(DAYLIGHT.flame)))
    }
  }
}

function fireflies(sheet: Sheet, { ground, accent, second, ink, deep }: Paint): Step {
  const { wide, high } = sheet
  const sky = ramp([mix(ground, deep, 0.25), ground, mix(ground, second, 0.24), mix(ground, second, 0.36)], 12)
  const trunk = (color: Color, gap: number, thick: number, crown: number, seed: number) => {
    const paint = pack(color)
    for (let slot = 0; slot * gap < wide + gap; slot++) {
      const x = slot * gap + (chance(slot, 1, seed) - 0.5) * gap * 0.7
      const size = Math.max(1, Math.round(thick * (0.7 + chance(slot, 2, seed) * 0.6)))
      sheet.box(x, 0, size, high, paint)
      const start = high * crown * (0.7 + chance(slot, 3, seed) * 0.5)
      for (let y = 0; y < start; y += 3)
        for (let side = -1; side <= 1; side += 2) {
          const reach = gap * 0.62 * (0.4 + noise(y / 7, slot * 9 + side, seed) * 0.8) * (1 - (y / start) ** 3 * 0.5)
          sheet.box(side < 0 ? x - reach : x, y, reach + size, 3, paint)
        }
    }
  }
  const floor = ridge(wide, (x) => high * (0.94 - layered(x / 50, 4, 9) * 0.12))
  const restore = kept(sheet, () => {
    sheet.fall(0, high, sky)
    sheet.glow(Math.round(wide * 0.68), Math.round(high * 0.3), Math.round(high * 0.42), ink, 0.26)
    trunk(mix(ground, second, 0.2), 23, 3, 0.18, 4)
    trunk(mix(ground, second, 0.1), 41, 5, 0.3, 7)
    trunk(mix(ground, deep, 0.35), 83, 9, 0.38, 11)
    const [soil, grass] = [pack(mix(ground, deep, 0.45)), pack(mix(ground, second, 0.22))]
    for (let x = 0; x < wide; x++) {
      sheet.box(x, floor[x]!, 1, high, soil)
      if (chance(x, 3, 3) > 0.45) sheet.box(x, floor[x]! - Math.floor(chance(x, 4, 3) * 5), 1, 5, soil)
      if (chance(x, 6, 3) > 0.9) sheet.dot(x, floor[x]! - 2, grass)
    }
  })
  const flies = sprinkle(Math.max(12, Math.round(wide / 7)), 13)
  return (time) => {
    restore()
    for (const { x, y, speed, turn, size } of flies) {
      const left = x * wide + Math.sin(time * 0.23 * speed + turn) * 22 + Math.sin(time * 0.61 + turn * 3) * 7
      const top = high * (0.3 + y * 0.62) + Math.cos(time * 0.31 * speed + turn * 2) * 11
      const lit = Math.max(0, Math.sin(time * 1.1 * speed + turn * 5)) ** 1.5
      sheet.glow(left, top, 3 + Math.round(size * 4), accent, lit * 0.5)
      sheet.veil(left, top, mix(accent, WHITE, 0.4), lit)
    }
  }
}

function veins(sheet: Sheet, { ground, accent, second, ink, deep }: Paint): Step {
  const { wide, high, pixels } = sheet
  const stone = ramp([mix(ground, deep, 0.5), ground, mix(ground, second, 0.2)], 7)
  const gold: [x: number, y: number, value: number][] = []
  const restore = kept(sheet, () => {
    for (let y = 0; y < high; y++)
      for (let x = 0; x < wide; x++) {
        const facet = layered((x + (y % 9)) / 15, (y + (x % 7)) / 12, 20)
        const crack = noise(x / 6, y / 6, 41) < 0.12 ? -1 : 0
        pixels[y * wide + x] = stone[Math.max(0, Math.min(6, Math.floor(facet * 8 - 0.6 + chance(x, y, 5) * 0.7) + crack))]!
        const line = Math.abs(noise(x / 30 + noise(x / 9, y / 9, 3) * 0.55, y / 22, 88) - 0.5)
        const rich = noise(x / 46, y / 34, 19)
        if (line < 0.014 + Math.max(0, rich - 0.55) * 0.11 && rich > 0.42) gold.push([x, y, 0.45 + chance(x, y, 9) * 0.5])
      }
    for (const [x, y, value] of gold) sheet.dot(x, y, pack(mix(ground, accent, value)))
  })
  const sparkle = gold.filter((_, index) => chance(index, 2, 2) > 0.972)
  return (time) => {
    restore()
    const sweep = ((time * 0.13) % 1.8) * (wide + high) - high * 0.4
    for (const [x, y] of gold) {
      const near = 1 - Math.abs(x + y * 0.6 - sweep) / 22
      if (near > 0) sheet.veil(x, y, mix(accent, WHITE, 0.55), near)
    }
    sparkle.forEach(([x, y], index) => {
      const lit = Math.max(0, Math.sin(time * 0.9 + index * 2.4)) ** 12
      if (lit < 0.05) return
      sheet.glow(x, y, 4, accent, lit * 0.6)
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const)
        sheet.veil(x + dx, y + dy, mix(accent, ink, 0.7), lit)
    })
  }
}

function clouds(sheet: Sheet, { ground, accent, second }: Paint): Step {
  const { wide, high } = sheet
  const sky = ramp([mix(ground, accent, 0.42), mix(ground, accent, 0.26), mix(ground, accent, 0.1), ground], 14)
  const restore = kept(sheet, () => {
    sheet.fall(0, high, sky)
    const [x, y] = [Math.round(wide * 0.7), Math.round(high * 0.04)]
    sheet.glow(x + 10, y + 10, 40, hex(DAYLIGHT.halo), 0.7)
    sheet.box(x, y, 20, 20, pack(hex(DAYLIGHT.sun)))
    sheet.box(x + 3, y + 3, 14, 14, pack(hex(DAYLIGHT.core)))
  })
  const [far, near] = [puffs(6, 0.07, 0.34, 4, 3), puffs(5, 0.14, 0.5, 7, 8)]
  const [white, shade, pale, dim] = [WHITE, mix(ground, accent, 0.16), mix(ground, WHITE, 0.6), mix(ground, accent, 0.2)].map(pack) as [
    number,
    number,
    number,
    number,
  ]
  const earth = hex(DAYLIGHT.earth)
  const tone = (share: number): [number, number, number, number] => [
    pack(mix(ground, mix(second, WHITE, 0.2), share)),
    pack(mix(ground, mix(second, earth, 0.4), share)),
    pack(mix(ground, earth, share)),
    pack(mix(ground, hex(DAYLIGHT.stone), share)),
  ]
  const [back, front] = [tone(0.45), tone(0.95)]
  return (time) => {
    restore()
    far.forEach((cloud, index) => drift(sheet, cloud, time * 1.2, pale, dim, index))
    near.forEach((cloud, index) => drift(sheet, cloud, time * 2.4, white, shade, index + 1))
    hill(sheet, 52, time * 0.8 + 700, 0.99, 0.32, back)
    hill(sheet, 18, time * 1.8 + 60, 1.08, 0.3, front)
  }
}

function petals(sheet: Sheet, { ground, accent, second }: Paint): Step {
  const { wide, high } = sheet
  const sky = ramp([mix(ground, accent, 0.2), mix(ground, accent, 0.08), ground, mix(ground, second, 0.12)], 12)
  const pinks = [0.75, 0.58, 0.42, 0.3].map((share) => pack(mix(WHITE, accent, share)))
  const bark = [pack(mix(second, BLACK, 0.15)), pack(second)]
  const tree = (middle: number, foot: number, size: number, seed: number) => {
    const tall = high * 0.62 * size
    for (let up = 0; up < tall; up++) {
      const x = middle + Math.sin(up / 14 + seed) * 5 * size
      const thick = Math.max(2, Math.round((7 - (up / tall) * 4) * size))
      sheet.box(x - thick / 2, foot - up, thick, 1, bark[0]!)
      sheet.box(x - thick / 2, foot - up, 1, 1, bark[1]!)
    }
    for (let ball = 0; ball < 26; ball++) {
      const x = middle + (chance(ball, 1, seed) - 0.5) * wide * 0.3 * size
      const y = foot - tall * (0.72 + chance(ball, 2, seed) * 0.5)
      const radius = (9 + chance(ball, 3, seed) * 12) * size
      for (let dy = -radius; dy < radius; dy += 3)
        for (let dx = -radius; dx < radius; dx += 3) {
          if (dx * dx + dy * dy * 1.7 > radius * radius) continue
          const light = dy / radius + chance(dx + ball * 50, dy, seed) * 0.9
          const left = Math.round((x + dx) / 3) * 3
          const top = Math.round((y + dy) / 3) * 3
          sheet.box(left, top, 3, 3, pinks[light < -0.35 ? 3 : light < 0.15 ? 2 : light < 0.75 ? 1 : 0]!)
        }
    }
  }
  const meadow = ridge(wide, (x) => high * (0.97 - layered(x / 60, 3, 6) * 0.09))
  const grass = [pack(mix(ground, hex(DAYLIGHT.meadow), 0.75)), pack(mix(ground, hex(DAYLIGHT.field), 0.8))]
  const restore = kept(sheet, () => {
    sheet.fall(0, high, sky)
    tree(wide * 0.52, high * 0.93, 0.5, 5)
    tree(wide * 0.02, high * 0.98, 1.1, 1)
    tree(wide * 0.97, high * 0.98, 1, 2)
    for (let x = 0; x < wide; x++) {
      sheet.box(x, meadow[x]!, 1, high, grass[0]!)
      sheet.box(x, meadow[x]! + 3 + Math.floor(chance(x, 1, 1) * 2), 1, high, grass[1]!)
      if (chance(x, 2, 6) > 0.7) sheet.dot(x, meadow[x]! + chance(x, 3, 6) * 6, pinks[1]!)
    }
  })
  const leaves = sprinkle(Math.round(wide / 5), 31)
  return (time) => {
    restore()
    for (const { x, y, speed, turn, size } of leaves) {
      const life = (y + time * 0.035 * speed) % 1
      const left = (((x * wide - time * 4 * speed + Math.sin(time * speed + turn) * 9) % wide) + wide) % wide
      const flat = Math.sin(time * 2.2 * speed + turn) > 0
      sheet.box(left, life * high * 1.04 - 3, flat ? 2 : 1, flat ? 1 : 2, pinks[size > 0.6 ? 0 : 1]!)
    }
  }
}

const SCENES_DRAWN: Partial<Record<Scene, (sheet: Sheet, paint: Paint) => Step>> = {
  lava,
  stars,
  aurora,
  sun,
  rings,
  night,
  fireflies,
  veins,
  clouds,
  petals,
}

const colorOf = (style: CSSStyleDeclaration, name: string): Color => {
  const text = style.getPropertyValue(name).trim()
  const long = text.length === 4 ? text.replace(/[^#]/g, '$&$&') : text
  return hex(long)
}

const MOST = 90_000

export const isDrawn = (scene: Scene) => Object.hasOwn(SCENES_DRAWN, scene)

export function paintScene(canvas: HTMLCanvasElement, scene: Scene, wide: number, high: number, style: CSSStyleDeclaration): Step | null {
  const build = SCENES_DRAWN[scene]
  const pen = canvas.getContext('2d', { alpha: false })
  if (!build || !pen) return null
  canvas.width = wide
  canvas.height = high
  const image = pen.createImageData(wide, high)
  const ground = colorOf(style, '--color-ground')
  const second = colorOf(style, '--color-second')
  const step = build(new Sheet(image), {
    ground,
    accent: colorOf(style, '--color-bright'),
    second,
    ink: colorOf(style, '--color-ink'),
    deep: ground[0] + ground[1] + ground[2] > 380 ? mix(ground, second, 0.4) : BLACK,
  })
  return (time) => {
    step(time)
    pen.putImageData(image, 0, 0)
  }
}

export function startScene(canvas: HTMLCanvasElement, scene: Scene, least: number): Step | null {
  const { clientWidth, clientHeight } = canvas
  const block = Math.max(least, Math.ceil(Math.sqrt((clientWidth * clientHeight) / MOST)))
  return paintScene(
    canvas,
    scene,
    Math.max(40, Math.ceil(clientWidth / block)),
    Math.max(30, Math.ceil(clientHeight / block)),
    getComputedStyle(canvas),
  )
}
