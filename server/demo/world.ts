import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { deflateSync, gzipSync } from 'node:zlib'
import { cartsBy, chestsIn } from './chests.ts'
import { nbtOf, packRegion, tag } from './region.ts'
import { RULES } from './services.ts'

const DATA_VERSION = 5141
const BOTTOM = -64
const HEIGHT = 384
const LAYER = 256
const TOWN = { x: 8, z: 8, side: 52 }
const QUARRY = { x: -118, z: -74 }
const JETTY = { x: 74, z: 21 }
const LOOKOUT = { x: 186, z: 199 }
const LIVELY = [
  { ...TOWN, hours: 46, wide: 46 },
  { ...QUARRY, hours: 19, wide: 26 },
  { ...JETTY, hours: 9, wide: 22 },
  { ...LOOKOUT, hours: 4, wide: 18 },
]
export const STAGES = 5
const LOT = 26
const HOME = 77
const ROOFS = ['spruce_planks', 'dark_oak_planks', 'bricks', 'red_terracotta', 'cobblestone', 'blue_terracotta']

type Dimension = 'overworld' | 'the_nether' | 'the_end'

class Writer {
  #data = Buffer.allocUnsafe(1 << 16)
  #at = 0

  #need(bytes: number) {
    if (this.#at + bytes <= this.#data.length) return
    const larger = Buffer.allocUnsafe(Math.max(this.#data.length * 2, this.#at + bytes))
    this.#data.copy(larger, 0, 0, this.#at)
    this.#data = larger
  }
  byte(value: number) {
    this.#need(1)
    this.#data[this.#at++] = value & 255
    return this
  }
  int(value: number) {
    this.#need(4)
    this.#at = this.#data.writeInt32BE(value, this.#at)
    return this
  }
  words(text: string) {
    this.#need(2 + text.length * 3)
    const size = this.#data.write(text, this.#at + 2, 'utf8')
    this.#data.writeUInt16BE(size, this.#at)
    this.#at += 2 + size
    return this
  }
  open(type: number, name: string) {
    return this.byte(type).words(name)
  }
  packed(name: string, values: Uint16Array, bits: number) {
    const per = Math.floor(64 / bits)
    const count = Math.ceil(values.length / per)
    this.open(12, name).int(count)
    this.#need(count * 8)
    for (let cell = 0; cell < values.length; cell += per) {
      let low = 0
      let high = 0
      for (let place = 0; place < per && cell + place < values.length; place++) {
        const value = values[cell + place]!
        const shift = place * bits
        if (shift < 32) {
          low |= value << shift
          if (shift + bits > 32) high |= value >>> (32 - shift)
        } else high |= value << (shift - 32)
      }
      this.#at = this.#data.writeInt32BE(high, this.#at)
      this.#at = this.#data.writeInt32BE(low, this.#at)
    }
    return this
  }
  raw(body: Buffer) {
    this.#need(body.length)
    this.#at += body.copy(this.#data, this.#at)
    return this
  }
  long(name: string, value: number) {
    this.open(4, name)
    this.#need(8)
    this.#at = this.#data.writeBigInt64BE(BigInt(Math.round(value)), this.#at)
    return this
  }
  done = () => this.#data.subarray(0, this.#at)
}

export function createWorld(seed: number, stage = STAGES) {
  const names = ['minecraft:air']
  const ids = new Map([['air', 0]])
  const blocks = new Uint16Array(HEIGHT * LAYER)

  const id = (name: string) => {
    const known = ids.get(name)
    if (known !== undefined) return known
    ids.set(name, names.push(`minecraft:${name}`) - 1)
    return names.length - 1
  }
  const random = (x: number, z: number, salt: number) => {
    let value = Math.imul(x, 0x27d4eb2d) ^ Math.imul(z, 0x165667b1) ^ Math.imul(salt + seed, 0x9e3779b1)
    value = Math.imul(value ^ (value >>> 15), 0x85ebca6b)
    value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35)
    return ((value ^ (value >>> 16)) >>> 0) / 4294967296
  }
  const noise = (x: number, z: number, salt: number) => {
    const left = Math.floor(x)
    const top = Math.floor(z)
    const u = (x - left) ** 2 * (3 - 2 * (x - left))
    const v = (z - top) ** 2 * (3 - 2 * (z - top))
    const upper = random(left, top, salt) * (1 - u) + random(left + 1, top, salt) * u
    const lower = random(left, top + 1, salt) * (1 - u) + random(left + 1, top + 1, salt) * u
    return upper * (1 - v) + lower * v
  }
  const layers = (x: number, z: number, salt: number) =>
    noise(x, z, salt) * 0.55 +
    noise(x * 2.1, z * 2.1, salt + 1) * 0.27 +
    noise(x * 4.3, z * 4.3, salt + 2) * 0.12 +
    noise(x * 9, z * 9, salt + 3) * 0.06
  const ground = (x: number, z: number) => {
    const land = layers(x / 210, z / 210, 1)
    const peaks = (1 - Math.abs(layers(x / 150, z / 150, 7) * 2 - 1)) ** 3
    const river = Math.abs(layers(x / 260, z / 260, 13) * 2 - 1)
    let height = 44 + land * 46 + peaks * 46 * Math.max(0, land - 0.42) * 3
    if (river < 0.045) height = Math.min(height, 56 + river * 160)
    const calm = Math.min(1, Math.hypot(x - TOWN.x, z - TOWN.z) / 70)
    return Math.round(height * calm + 67 * (1 - calm))
  }
  const put = (dx: number, y: number, dz: number, block: number) => {
    blocks[(y - BOTTOM) * LAYER + dz * 16 + dx] = block
  }
  const near = (x: number, z: number, side: number) => Math.abs(x - TOWN.x) < side && Math.abs(z - TOWN.z) < side

  const builtIn = (houseX: number, houseZ: number) =>
    Math.min(STAGES - 1, Math.floor((Math.hypot(houseX, houseZ) * 0.9 + random(houseX, houseZ, 57) * 2.4) * 0.9))
  const isBuilt = (x: number, z: number) => near(x, z, TOWN.side) && builtIn(Math.floor(x / LOT), Math.floor(z / LOT)) < stage

  const village = (dx: number, top: number, dz: number, x: number, z: number) => {
    const column = ((x % LOT) + LOT) % LOT
    const row = ((z % LOT) + LOT) % LOT
    if ((column === 3 && row === 3) || (column === 16 && row === 3)) {
      put(dx, top + 1, dz, id('oak_fence'))
      put(dx, top + 2, dz, id('oak_fence'))
      return put(dx, top + 3, dz, id('lantern'))
    }
    if (column < 3 || row < 3) return put(dx, top, dz, id('dirt_path'))
    if (column < 6 || column > 18 || row < 7 || row > 17) return
    const [houseX, houseZ] = [Math.floor(x / LOT), Math.floor(z / LOT)]
    if (random(houseX, houseZ, 51) < 0.3) {
      put(dx, top, dz, id(column % 5 === 0 ? 'water' : 'farmland'))
      if (column % 5 !== 0) put(dx, top + 1, dz, id('wheat'))
      return
    }
    const roof = ROOFS[Math.floor(random(houseX, houseZ, 52) * ROOFS.length)]!
    const edge = Math.min(column - 6, 18 - column, row - 7, 17 - row)
    if (edge === 1) for (let y = 1; y <= 4; y++) put(dx, top + y, dz, id(y === 3 && (column + row) % 4 === 0 ? 'glowstone' : 'oak_planks'))
    if (edge === 0 && (column === 9 || column === 15) && (row === 7 || row === 17)) put(dx, top + 1, dz, id('torch'))
    else put(dx, top + 4 + Math.min(4, edge), dz, id(column === 8 && row === 12 && edge === 2 ? 'campfire' : roof))
  }

  const extras = (dx: number, top: number, dz: number, x: number, z: number): boolean => {
    const pit = Math.max(Math.abs(x - QUARRY.x), Math.abs(z - QUARRY.z))
    const deep = stage * 3
    if (stage > 1 && pit <= deep + 6) {
      const floor = top - Math.max(0, Math.ceil((deep + 6 - pit) / 2)) * 2
      for (let y = floor + 1; y <= top + 1; y++) put(dx, y, dz, 0)
      put(dx, floor, dz, id(pit % 2 === 0 ? 'cobblestone' : 'stone'))
      if (pit % 6 === 3 && Math.abs(x - QUARRY.x) % 6 === 3 && Math.abs(z - QUARRY.z) % 6 === 3) put(dx, floor + 1, dz, id('torch'))
      return true
    }
    if (stage > 2 && Math.abs(z - JETTY.z) <= 1 && x >= JETTY.x - 14 && x <= JETTY.x + 14 && top < 63) {
      put(dx, 63, dz, id('oak_planks'))
      if (z !== JETTY.z && (x - JETTY.x) % 7 === 0) {
        put(dx, 64, dz, id('oak_fence'))
        put(dx, 65, dz, id('lantern'))
      }
      return true
    }
    const light = Math.max(Math.abs(x - JETTY.x - 17), Math.abs(z - JETTY.z))
    if (stage > 4 && light <= 2) {
      for (let y = top; y <= 74; y++) put(dx, y, dz, id(y > 63 && Math.floor(y / 3) % 2 === 0 ? 'red_concrete' : 'white_concrete'))
      if (light <= 1) for (let y = 75; y <= 76; y++) put(dx, y, dz, id('sea_lantern'))
      if (light <= 1) put(dx, 77, dz, id('red_concrete'))
      return true
    }
    const tower = Math.max(Math.abs(x - LOOKOUT.x), Math.abs(z - LOOKOUT.z))
    if (stage > 3 && tower <= 3) {
      const height = 17
      if (tower === 3) for (let y = 1; y <= height; y++) put(dx, top + y, dz, id('stone_bricks'))
      put(dx, top + height, dz, id('spruce_planks'))
      if (tower === 3 && (x + z) % 2 === 0) put(dx, top + height + 1, dz, id('stone_brick_wall'))
      if (tower === 0) put(dx, top + height + 1, dz, id('campfire'))
      return true
    }
    return false
  }

  const tree = (dx: number, top: number, dz: number, wood: string, size: number) => {
    for (let y = 1; y < size; y++) put(dx, top + y, dz, id(`${wood}_log`))
    for (let ox = -2; ox <= 2; ox++)
      for (let oz = -2; oz <= 2; oz++)
        for (let y = size - 2; y <= size + 1; y++) {
          const reach = y >= size ? 1 : 2
          const outside = Math.abs(ox) > reach || Math.abs(oz) > reach || Math.abs(ox) + Math.abs(oz) > 3
          if (!outside && (ox !== 0 || oz !== 0 || y >= size)) put(dx + ox, top + y, dz + oz, id(`${wood}_leaves`))
        }
  }

  const paint: Record<Dimension, (chunkX: number, chunkZ: number) => void> = {
    overworld(chunkX, chunkZ) {
      const tops = new Int16Array(LAYER)
      const heats = new Float32Array(LAYER)
      for (let dz = 0; dz < 16; dz++)
        for (let dx = 0; dx < 16; dx++) {
          const x = chunkX * 16 + dx
          const z = chunkZ * 16 + dz
          const top = (tops[dz * 16 + dx] = ground(x, z))
          const heat = (heats[dz * 16 + dx] = layers(x / 330, z / 330, 21))
          const cold = heat < 0.4
          const desert = heat > 0.6
          const shore = top <= 63
          const cover = shore
            ? top < 55
              ? 'gravel'
              : 'sand'
            : top > 104
              ? 'snow_block'
              : top > 92
                ? 'stone'
                : desert
                  ? 'sand'
                  : 'grass_block'
          const soil = id(desert || shore ? 'sand' : 'dirt')
          put(dx, BOTTOM, dz, id('bedrock'))
          for (let y = BOTTOM + 1; y < top - 3; y++) put(dx, y, dz, id(y < 0 ? 'deepslate' : 'stone'))
          for (let y = top - 3; y < top; y++) put(dx, y, dz, soil)
          put(dx, top, dz, id(cover))
          for (let y = top + 1; y <= 62; y++) put(dx, y, dz, id('water'))
          if (cold && top < 62) put(dx, 62, dz, id('ice'))
          if (cold && top > 63 && top <= 92) {
            put(dx, top + 1, dz, id('snow'))
            if (cover === 'grass_block') put(dx, top, dz, id('grass_block[snowy=true]'))
          }
          if (extras(dx, top, dz, x, z)) continue
          if (isBuilt(x, z) && top > 62) village(dx, top, dz, x, z)
          else if (cover === 'grass_block' && random(x, z, 31) < 0.02)
            put(dx, top + 1, dz, id(random(x, z, 32) < 0.5 ? 'poppy' : 'dandelion'))
          else if (cover === 'sand' && desert && top > 64 && random(x, z, 33) < 0.004)
            for (let y = 1; y < 4; y++) put(dx, top + y, dz, id('cactus'))
        }
      for (let dz = 2; dz < 14; dz++)
        for (let dx = 2; dx < 14; dx++) {
          const x = chunkX * 16 + dx
          const z = chunkZ * 16 + dz
          const top = tops[dz * 16 + dx]!
          const heat = heats[dz * 16 + dx]!
          if (
            top < 65 ||
            top > 92 ||
            heat > 0.6 ||
            isBuilt(x, z) ||
            isBuilt(x + 4, z) ||
            isBuilt(x - 4, z) ||
            isBuilt(x, z + 4) ||
            isBuilt(x, z - 4)
          )
            continue
          if (Math.max(Math.abs(x - QUARRY.x), Math.abs(z - QUARRY.z)) < 24) continue
          if (random(x, z, 42) > (layers(x / 95, z / 95, 41) > 0.52 ? 0.035 : near(x, z, TOWN.side) ? 0.012 : 0.002)) continue
          tree(dx, top, dz, heat < 0.45 ? 'spruce' : random(x, z, 43) < 0.25 ? 'birch' : 'oak', 5 + Math.floor(random(x, z, 44) * 3))
        }
    },
    the_nether(chunkX, chunkZ) {
      for (let dz = 0; dz < 16; dz++)
        for (let dx = 0; dx < 16; dx++) {
          const x = chunkX * 16 + dx
          const z = chunkZ * 16 + dz
          const floor = Math.floor(18 + layers(x / 70, z / 70, 61) * 52)
          const roof = Math.floor(84 + layers(x / 60, z / 60, 67) * 26)
          const zone = layers(x / 140, z / 140, 71)
          const cover = zone < 0.4 ? 'warped_nylium' : zone > 0.6 ? 'crimson_nylium' : zone > 0.53 ? 'soul_sand' : 'netherrack'
          for (let y = 0; y < 128; y++)
            if (y === 0 || y === 127) put(dx, y, dz, id('bedrock'))
            else if (y < floor || y > roof) put(dx, y, dz, id('netherrack'))
            else if (y === floor) put(dx, y, dz, id(y > 31 ? cover : 'netherrack'))
            else if (y <= 31) put(dx, y, dz, id('lava'))
        }
    },
    the_end(chunkX, chunkZ) {
      for (let dz = 0; dz < 16; dz++)
        for (let dx = 0; dx < 16; dx++) {
          const x = chunkX * 16 + dx
          const z = chunkZ * 16 + dz
          const far = Math.hypot(x, z)
          const edge = 92 + layers(x / 30, z / 30, 81) * 40
          if (far > edge) continue
          for (let y = 60 - Math.floor(Math.min(30, (edge - far) * 0.8)); y <= 60; y++) put(dx, y, dz, id('end_stone'))
          for (let pillar = 0; pillar < 10; pillar++) {
            const angle = (pillar * Math.PI) / 5
            if (Math.hypot(x - Math.cos(angle) * 42, z - Math.sin(angle) * 42) < 3.5)
              for (let y = 61; y < 90 + pillar * 2; y++) put(dx, y, dz, id('obsidian'))
          }
        }
    },
  }

  const biomeOf = (dimension: Dimension, x: number, z: number): string => {
    if (dimension === 'the_end') return Math.hypot(x, z) < 110 ? 'the_end' : 'small_end_islands'
    if (dimension === 'the_nether') {
      const zone = layers(x / 140, z / 140, 71)
      return zone < 0.4 ? 'warped_forest' : zone > 0.6 ? 'crimson_forest' : zone > 0.53 ? 'soul_sand_valley' : 'nether_wastes'
    }
    const top = ground(x, z)
    const heat = layers(x / 330, z / 330, 21)
    const woods = layers(x / 95, z / 95, 41) > 0.52
    if (top <= 61) return heat < 0.4 ? 'frozen_river' : 'river'
    if (top > 104) return 'frozen_peaks'
    if (top > 92) return 'stony_peaks'
    if (top <= 63) return heat < 0.4 ? 'snowy_beach' : 'beach'
    if (heat > 0.6) return 'desert'
    if (heat < 0.4) return woods ? 'snowy_taiga' : 'snowy_plains'
    if (woods) return heat < 0.45 ? 'taiga' : 'forest'
    return layers(x / 120, z / 120, 45) > 0.6 ? 'meadow' : 'plains'
  }

  const chunk = (dimension: Dimension, chunkX: number, chunkZ: number, inhabited: number): Buffer => {
    blocks.fill(0)
    paint[dimension](chunkX, chunkZ)
    const climates: string[] = []
    const quarters = new Uint16Array(64)
    for (let cell = 0; cell < 16; cell++) {
      const climate = biomeOf(dimension, chunkX * 16 + (cell % 4) * 4 + 2, chunkZ * 16 + Math.floor(cell / 4) * 4 + 2)
      const place = climates.includes(climate) ? climates.indexOf(climate) : climates.push(climate) - 1
      for (let layer = 0; layer < 4; layer++) quarters[layer * 16 + cell] = place
    }
    const surface = new Uint16Array(LAYER)
    for (let column = 0; column < LAYER; column++)
      for (let y = HEIGHT - 1; y >= 0; y--)
        if (blocks[y * LAYER + column] !== 0) {
          surface[column] = y + 1
          break
        }
    const out = new Writer().open(10, '')
    out.open(3, 'DataVersion').int(DATA_VERSION).open(3, 'xPos').int(chunkX).open(3, 'zPos').int(chunkZ)
    out
      .open(3, 'yPos')
      .int(BOTTOM / 16)
      .open(8, 'status')
      .words('minecraft:full')
    out.long('InhabitedTime', inhabited).long('LastUpdate', 1000)
    out.open(10, 'Heightmaps').packed('WORLD_SURFACE', surface, 9).packed('MOTION_BLOCKING', surface, 9).byte(0)
    out
      .open(9, 'sections')
      .byte(10)
      .int(HEIGHT / 16)
    const cells = new Uint16Array(4096)
    for (let section = 0; section < HEIGHT / 16; section++) {
      const palette = new Map<number, number>()
      const order: number[] = []
      for (let cell = 0; cell < 4096; cell++) {
        const block = blocks[section * 4096 + cell]!
        let place = palette.get(block)
        if (place === undefined) {
          place = order.push(block) - 1
          palette.set(block, place)
        }
        cells[cell] = place
      }
      out
        .open(1, 'Y')
        .byte(section + BOTTOM / 16)
        .open(10, 'block_states')
        .open(9, 'palette')
      const parts = order.map((block) => /^(.+?)(?:\[(\w+)=(\w+)\])?$/.exec(names[block]!)!)
      if (parts.every(([, , property]) => !property)) {
        out.byte(8).int(parts.length)
        for (const [, name] of parts) out.words(name!)
      } else {
        out.byte(10).int(parts.length)
        for (const [, name, property, value] of parts)
          if (property) out.open(8, 'id').words(name!).open(10, 'properties').open(8, property).words(value!).byte(0).byte(0)
          else out.open(8, '').words(name!).byte(0)
      }
      if (order.length > 1) out.packed('data', cells, Math.max(4, 32 - Math.clz32(order.length - 1)))
      out.byte(0).open(10, 'biomes').open(9, 'palette').byte(8).int(climates.length)
      for (const climate of climates) out.words(`minecraft:${climate}`)
      if (climates.length > 1) out.packed('data', quarters, 32 - Math.clz32(climates.length - 1))
      out.byte(0).byte(0)
    }
    const chests = seed === HOME ? chestsIn(dimension, chunkX, chunkZ) : []
    out.open(9, 'block_entities').byte(10).int(chests.length)
    for (const chest of chests) out.raw(chest)
    out.byte(0)
    return out.done()
  }

  const region = (dimension: Dimension, regionX: number, regionZ: number, radius: number, at: number): Buffer | null => {
    const chunks: Parameters<typeof packRegion>[0] = []
    for (let index = 0; index < 1024; index++) {
      const x = regionX * 32 + (index % 32)
      const z = regionZ * 32 + Math.floor(index / 32)
      const far = Math.hypot(x + 0.5, z + 0.5)
      if (far > radius) continue
      const lived = LIVELY.reduce(
        (sum, spot) =>
          sum + spot.hours * 72_000 * Math.exp(-(((x * 16 + 8 - spot.x) / spot.wide) ** 2) - ((z * 16 + 8 - spot.z) / spot.wide) ** 2),
        90_000 / (1 + far),
      )
      chunks.push({ x, z, at, data: deflateSync(chunk(dimension, x, z, far > radius * 0.7 ? 0 : lived), { level: 6 }) })
    }
    return chunks.length > 0 ? packRegion(chunks) : null
  }

  const write = async (
    folder: string,
    name: string,
    radius: number,
    at = Date.now(),
    dimensions: Dimension[] = ['overworld', 'the_nether', 'the_end'],
  ) => {
    const save = async (path: string, data: Buffer) => {
      await mkdir(dirname(join(folder, path)), { recursive: true })
      await writeFile(join(folder, path), data)
    }
    const { byte, int, list, long, map, real, text, ints } = tag
    await save(
      'level.dat',
      gzipSync(
        nbtOf({
          Data: map({
            LevelName: text(name),
            DataVersion: int(DATA_VERSION),
            LastPlayed: long(at),
            Time: long(1_284_000),
            Version: map({ Id: int(DATA_VERSION), Name: text('26.4.1'), Series: text('main'), Snapshot: byte(0) }),
            difficulty_settings: map({ difficulty: text('normal'), hardcore: byte(0), locked: byte(0) }),
            spawn: map({ pos: ints([TOWN.x, 68, TOWN.z]), dimension: text('minecraft:overworld') }),
            DataPacks: map({ Enabled: list([text('vanilla')]), Disabled: list([]) }),
          }),
        }),
      ),
    )
    const rules = Object.entries(RULES).map(([key, value]) => [
      `minecraft:${key}`,
      typeof value === 'number' ? int(value) : byte(Number(value)),
    ])
    await save('data/minecraft/game_rules.dat', gzipSync(nbtOf({ DataVersion: int(DATA_VERSION), data: map(Object.fromEntries(rules)) })))
    await save(
      'data/minecraft/world_gen_settings.dat',
      gzipSync(nbtOf({ data: map({ seed: long(seed), generate_structures: byte(1), bonus_chest: byte(0) }) })),
    )
    await save(
      'dimensions/minecraft/overworld/data/minecraft/world_border.dat',
      gzipSync(
        nbtOf({
          DataVersion: int(DATA_VERSION),
          data: map({ center_x: real(TOWN.x), center_z: real(TOWN.z), size: real(radius * 32 - 64) }),
        }),
      ),
    )
    const reach = Math.ceil(radius / 32)
    const sizes: Record<Dimension, number> = { overworld: radius, the_nether: Math.min(radius, 12), the_end: Math.min(radius, 8) }
    for (const dimension of dimensions)
      for (let regionX = -reach; regionX < reach; regionX++)
        for (let regionZ = -reach; regionZ < reach; regionZ++) {
          const data = region(dimension, regionX, regionZ, sizes[dimension], at)
          if (data) await save(`dimensions/minecraft/${dimension}/region/r.${regionX}.${regionZ}.mca`, data)
          const carts = seed === HOME ? cartsBy(dimension).filter(({ x, z }) => x >> 5 === regionX && z >> 5 === regionZ) : []
          if (carts.length > 0)
            await save(
              `dimensions/minecraft/${dimension}/entities/r.${regionX}.${regionZ}.mca`,
              packRegion(carts.map((cart) => ({ ...cart, at, data: deflateSync(cart.data) }))),
            )
        }
  }
  return Object.assign(write, { biomeOf })
}
