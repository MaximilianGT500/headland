import { NOTHING, readGround, REGION, type Ground } from '@shared/tiles.ts'
import { loadPicture, type RegionMark, type TileSet } from '../lib/tiles.ts'

const REGIONS = 4
const WINDOW = REGION * REGIONS
const CHUNK = 16
const COARSE = WINDOW / CHUNK
const LENS = 2.1
const KEPT = 40

const VERTEX = `#version 300 es
void main() {
  vec2 spot = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(spot, 0.0, 1.0);
}`

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp isampler2D;
uniform isampler2D heights;
uniform isampler2D peaks;
uniform sampler2D colors;
uniform sampler2D shine;
uniform vec3 eye;
uniform mat3 look;
uniform vec2 size;
uniform vec2 range;
uniform vec3 sun;
uniform vec3 haze;
uniform float reach;
uniform bool fine;
uniform bool timed;
uniform vec3 orb;
uniform vec3 light;
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 blaze;
uniform float dark;
uniform float shade;
out vec4 result;

const float EDGE = ${WINDOW}.0;
const int NOTHING = ${NOTHING};

bool march(vec3 from, vec3 way, int most, out float far, out vec3 side, out ivec2 cell) {
  vec3 turned = 1.0 / way;
  vec2 one = (vec2(0.0) - from.xz) * turned.xz;
  vec2 two = (vec2(EDGE) - from.xz) * turned.xz;
  vec2 near = min(one, two);
  vec2 last = max(one, two);
  far = max(max(near.x, near.y), 0.0);
  float end = min(last.x, last.y);
  side = far > 0.0 ? (near.x > near.y ? vec3(-sign(way.x), 0.0, 0.0) : vec3(0.0, 0.0, -sign(way.z))) : vec3(0.0, 1.0, 0.0);
  if (from.y > range.y) {
    if (way.y >= 0.0) return false;
    float down = (range.y - from.y) * turned.y;
    if (down > far) {
      far = down;
      side = vec3(0.0, 1.0, 0.0);
    }
  }
  vec2 ahead = step(0.0, way.xz);
  for (int step = 0; step < most; step++) {
    if (far >= end) return false;
    vec3 spot = from + way * (far + 0.0008);
    if (spot.y < range.x || (way.y > 0.0 && spot.y > range.y)) return false;
    cell = clamp(ivec2(floor(spot.xz)), ivec2(0), ivec2(${WINDOW - 1}));
    ivec2 chunk = cell >> 4;
    vec2 out16 = ((vec2(chunk) + ahead) * 16.0 - from.xz) * turned.xz;
    float leave = max(min(out16.x, out16.y), far + 0.0008);
    float peak = float(texelFetch(peaks, chunk, 0).r) + 1.0;
    if (min(spot.y, from.y + way.y * leave) >= peak) {
      far = leave;
      side = out16.x < out16.y ? vec3(-sign(way.x), 0.0, 0.0) : vec3(0.0, 0.0, -sign(way.z));
      continue;
    }
    int found = texelFetch(heights, cell, 0).r;
    vec2 out1 = ((vec2(cell) + ahead) - from.xz) * turned.xz;
    float next = max(min(out1.x, out1.y), far + 0.0008);
    if (found != NOTHING) {
      float top = float(found) + 1.0;
      if (spot.y < top - 0.001) return true;
      if (from.y + way.y * next < top) {
        far = (top - from.y) * turned.y;
        side = vec3(0.0, 1.0, 0.0);
        return true;
      }
    }
    far = next;
    side = out1.x < out1.y ? vec3(-sign(way.x), 0.0, 0.0) : vec3(0.0, 0.0, -sign(way.z));
  }
  return false;
}

float corner(ivec2 cell, ivec2 shift, float height, float gap) {
  ivec2 beside = cell + shift;
  if (beside.x < 0 || beside.y < 0 || beside.x >= ${WINDOW} || beside.y >= ${WINDOW}) return 1.0;
  float other = float(texelFetch(heights, beside, 0).r);
  return other > height ? 1.0 - 0.38 * (1.0 - gap) * (1.0 - gap) : 1.0;
}

float noise(vec3 cell) {
  cell = fract(cell * vec3(0.1031, 0.1130, 0.0973));
  cell += dot(cell, cell.yzx + 33.33);
  return fract((cell.x + cell.y) * cell.z);
}

float square(vec3 way, vec3 middle, float half_) {
  float along = dot(way, middle);
  if (along <= 0.0) return 0.0;
  vec3 across = normalize(cross(middle, vec3(0.0, 0.0, 1.0)));
  vec3 above = cross(middle, across);
  vec2 spot = abs(vec2(dot(way, across), dot(way, above)) / along);
  return step(max(spot.x, spot.y), half_);
}

vec3 heaven(vec3 way) {
  float up = clamp(way.y, 0.0, 1.0);
  vec3 color = mix(horizon, zenith, pow(up, 0.6));
  float around = max(dot(way, orb), 0.0);
  color += blaze * (pow(around, 5.0) * 0.55 + pow(around, 60.0) * 0.5) * (1.0 - up * 0.6);
  float above = smoothstep(-0.004, 0.004, way.y);
  if (dark > 0.0 && above > 0.0) {
    vec3 size = abs(way);
    vec3 cell = size.y > max(size.x, size.z) ? vec3(floor(way.xz / size.y * 110.0), 3.0)
      : size.x > size.z ? vec3(floor(way.yz / size.x * 110.0), sign(way.x))
      : vec3(floor(way.xy / size.z * 110.0), 5.0 + sign(way.z));
    float pick = noise(cell + 311.0);
    color += dark * step(0.9945, pick) * (0.25 + 0.75 * noise(cell + 97.0)) * smoothstep(0.02, 0.3, up);
  }
  color = mix(color, vec3(1.0, 0.97, 0.82), square(way, orb, 0.055) * above);
  return mix(color, vec3(0.86, 0.9, 1.0), square(way, -orb, 0.04) * dark * above);
}

void main() {
  vec2 spot = (gl_FragCoord.xy * 2.0 - size) / size.y;
  vec3 way = normalize(look * vec3(spot, ${LENS.toFixed(1)}));
  way += vec3(equal(way, vec3(0.0))) * 1e-5;
  float far;
  vec3 side;
  ivec2 cell;
  if (!march(eye, way, 900, far, side, cell)) {
    result = timed ? vec4(heaven(normalize(way)), 1.0) : vec4(0.0);
    return;
  }
  vec3 at = eye + way * far;
  vec3 color = texelFetch(colors, cell, 0).rgb;
  float height = float(texelFetch(heights, cell, 0).r);
  vec2 own = texelFetch(shine, cell, 0).rg;
  bool water = own.g > 0.5;
  float lit = 1.0;
  float lamp = own.r;
  if (side.y > 0.5) {
    vec2 inside = fract(at.xz);
    lit *= corner(cell, ivec2(-1, 0), height, inside.x) * corner(cell, ivec2(1, 0), height, 1.0 - inside.x);
    lit *= corner(cell, ivec2(0, -1), height, inside.y) * corner(cell, ivec2(0, 1), height, 1.0 - inside.y);
    if (water) {
      float glance = pow(1.0 - max(0.0, -way.y), 3.0);
      color = mix(color, vec3(0.72, 0.85, 1.0), glance * 0.45);
    }
  } else {
    float depth = height + 1.0 - at.y;
    vec3 rock = mix(vec3(0.42, 0.31, 0.21), vec3(0.42), smoothstep(3.0, 7.0, depth));
    color = mix(color, rock, smoothstep(0.9, 1.6, depth) * (water ? 0.35 : 0.85));
    color *= 0.92 + 0.08 * step(0.5, fract(at.y * 0.5));
    lit *= abs(side.x) > 0.5 ? 0.78 : 0.62;
    if (timed) {
      ivec2 front = clamp(cell + ivec2(side.xz), ivec2(0), ivec2(${WINDOW - 1}));
      float floor_ = float(texelFetch(heights, front, 0).r) + 1.0;
      lamp = max(own.r - depth / 15.0, texelFetch(shine, front, 0).r - abs(at.y - floor_) / 15.0);
    }
  }
  if (fine) {
    float block;
    vec3 ignored;
    ivec2 other;
    float facing = dot(side, sun);
    if (facing <= 0.0 || march(at + side * 0.02, sun, 260, block, ignored, other)) lit *= shade;
  }
  float mist = smoothstep(reach * 0.55, reach, far);
  if (!timed) {
    result = vec4(mix(color * lit * 1.06, haze, mist * 0.75), 1.0);
    return;
  }
  float warm = clamp(lamp, 0.0, 1.0);
  vec3 torch = vec3(1.0, 0.74, 0.42) * warm * warm * 1.25;
  vec3 whole = max(light * lit * 1.06, torch * (0.6 + 0.4 * lit));
  color *= whole + min(light * lit, torch) * 0.35;
  result = vec4(mix(color, horizon, mist * 0.75), 1.0);
}`

type Three = [x: number, y: number, z: number]

export interface Camera {
  x: number
  z: number
  far: number
  turn: number
  tilt: number
}

interface Tile extends Ground {
  picture: HTMLImageElement
}

export interface ReliefSource {
  haze: [red: number, green: number, blue: number]
  onLoad: (left: number) => void
}

export type Relief = NonNullable<ReturnType<typeof createRelief>>

const mix = (a: Three, b: Three, share: number) => a.map((value, at) => value + (b[at]! - value) * share) as Three
const smooth = (low: number, high: number, value: number) => {
  const share = Math.max(0, Math.min(1, (value - low) / (high - low)))
  return share * share * (3 - 2 * share)
}

export function skyAt(hour: number) {
  const angle = ((hour - 6) / 24) * Math.PI * 2
  const size = Math.hypot(1, 0.32)
  const orb: Three = [Math.cos(angle) / size, Math.sin(angle) / size, -0.32 / size]
  const high = Math.sin(angle)
  const day = smooth(-0.14, 0.3, high)
  const dusk = Math.exp(-((high / 0.2) ** 2))
  const dark = 1 - smooth(-0.22, 0.02, high)
  return {
    orb,
    sun: (high > -0.03 ? [orb[0], Math.max(0.08, orb[1]), orb[2]] : orb.map((value) => -value)) as Three,
    light: mix(mix([0.19, 0.24, 0.42], [1, 1, 1], day), [1.02, 0.7, 0.5], dusk * 0.62),
    zenith: mix(mix([0.012, 0.018, 0.055], [0.36, 0.6, 0.94], day), [0.2, 0.2, 0.42], dusk * 0.5),
    horizon: mix(mix([0.04, 0.055, 0.12], [0.74, 0.86, 0.98], day), [0.93, 0.56, 0.36], dusk * 0.52),
    blaze: [1, 0.52, 0.2].map((value) => value * (0.12 * day + 0.95 * dusk)) as Three,
    dark,
    shade: 0.55 + 0.27 * dark,
  }
}

export function createRelief(canvas: HTMLCanvasElement, source: ReliefSource) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, preserveDrawingBuffer: true })
  if (!gl) return null
  const program = gl.createProgram()
  for (const [kind, text] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(kind)!
    gl.shaderSource(shader, text)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(program), ...(gl.getAttachedShaders(program) ?? []).map((shader) => gl.getShaderInfoLog(shader)))
    return null
  }
  gl.useProgram(program)
  gl.bindVertexArray(gl.createVertexArray())
  const places = new Map<string, WebGLUniformLocation | null>()
  const place = (name: string) => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name))
    return places.get(name)!
  }
  const texture = (unit: number, name: string, format: number, side: number) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, side, side)
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.NEAREST)
    for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE)
    gl.uniform1i(place(name), unit)
  }
  texture(0, 'heights', gl.R16I, WINDOW)
  texture(1, 'peaks', gl.R16I, COARSE)
  texture(2, 'colors', gl.RGBA8, WINDOW)
  texture(3, 'shine', gl.RG8, WINDOW)
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2)

  let shown: TileSet | null = null
  let known = new Map<string, RegionMark>()
  const tiles = new Map<string, Tile | 'loading' | 'none'>()
  const laid = new Map<string, string>()
  const blank = { heights: new Int16Array(REGION * REGION).fill(NOTHING), shine: new Uint8Array(REGION * REGION * 2) }
  const field = new Int16Array(WINDOW * WINDOW).fill(NOTHING)
  const peaks = new Int16Array(COARSE * COARSE).fill(NOTHING)
  let corner: [x: number, z: number] = [Number.NaN, Number.NaN]
  let range: [low: number, high: number] = [0, 1]
  let camera: Camera = { x: 0, z: 0, far: 320, turn: 0.6, tilt: 0.75 }
  let ground = 64
  let settled = false
  let [frame, idle, dropped] = [0, 0, false]
  let [scale, before] = [0.5, 0]
  let watcher: () => void = () => undefined
  let hour: number | null = null

  const put = (x: number, z: number, tile: Tile | null) => {
    const [left, top] = [(x - corner[0]) * REGION, (z - corner[1]) * REGION]
    const { heights, shine } = tile ?? blank
    for (let row = 0; row < REGION; row++) field.set(heights.subarray(row * REGION, (row + 1) * REGION), (top + row) * WINDOW + left)
    for (let cz = 0; cz < REGION / CHUNK; cz++)
      for (let cx = 0; cx < REGION / CHUNK; cx++) {
        let most = NOTHING
        for (let dz = 0; dz < CHUNK; dz++)
          for (let dx = 0; dx < CHUNK; dx++) {
            const value = heights[(cz * CHUNK + dz) * REGION + cx * CHUNK + dx]!
            if (value > most) most = value
          }
        peaks[(top / CHUNK + cz) * COARSE + left / CHUNK + cx] = most
      }
    gl.activeTexture(gl.TEXTURE0)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, left, top, REGION, REGION, gl.RED_INTEGER, gl.SHORT, heights)
    gl.activeTexture(gl.TEXTURE1)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, COARSE, COARSE, gl.RED_INTEGER, gl.SHORT, peaks)
    if (tile) {
      gl.activeTexture(gl.TEXTURE2)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, left, top, gl.RGBA, gl.UNSIGNED_BYTE, tile.picture)
      gl.activeTexture(gl.TEXTURE3)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, left, top, REGION, REGION, gl.RG, gl.UNSIGNED_BYTE, shine)
    }
    let [low, high] = [Infinity, -Infinity]
    for (const peak of peaks) if (peak > high) high = peak
    for (const height of heights) if (height !== NOTHING && height < low) low = height
    if (high === NOTHING) range = [0, 1]
    else range = [Math.min(range[0] === 0 && range[1] === 1 ? high - 12 : range[0], low - 12), high + 1.01]
  }
  const heightAt = (x: number, z: number): number | null => {
    const [column, row] = [Math.floor(x) - corner[0] * REGION, Math.floor(z) - corner[1] * REGION]
    if (column < 0 || row < 0 || column >= WINDOW || row >= WINDOW) return null
    const value = field[row * WINDOW + column]!
    return value === NOTHING ? null : value
  }
  const waiting = () => [...tiles.values()].filter((tile) => tile === 'loading').length
  const keyOf = ([x, z, stamp]: RegionMark) => `${x} ${z} ${stamp}`
  const lay = (x: number, z: number) => {
    if (x < corner[0] || z < corner[1] || x >= corner[0] + REGIONS || z >= corner[1] + REGIONS) return
    const spot = `${x} ${z}`
    const region = known.get(spot)
    const key = region ? keyOf(region) : ''
    const tile = tiles.get(key)
    if (region && !tile) void fetchTile(key, region)
    if (region && typeof tile !== 'object' && tile !== 'none' && laid.has(spot)) return
    const next = typeof tile === 'object' ? key : ''
    if (laid.get(spot) === next) return
    laid.set(spot, next)
    put(x, z, typeof tile === 'object' ? tile : null)
    wake()
  }
  const fetchTile = async (key: string, mark: RegionMark) => {
    const from = shown!
    const [x, z] = mark
    tiles.set(key, 'loading')
    source.onLoad(waiting())
    try {
      const [picture, ground] = await Promise.all([loadPicture(from.addressOf(mark)), from.groundOf(mark).then(readGround)])
      tiles.set(key, { picture, ...ground })
    } catch {
      tiles.set(key, 'none')
    }
    if (dropped) return
    const needed = new Set([...laid.values(), ...[...known.values()].map(keyOf)])
    for (const old of tiles.keys()) if (tiles.size > KEPT && !needed.has(old) && tiles.get(old) !== 'loading') tiles.delete(old)
    source.onLoad(waiting())
    lay(x, z)
  }
  const layAll = () => {
    for (let z = corner[1]; z < corner[1] + REGIONS; z++) for (let x = corner[0]; x < corner[0] + REGIONS; x++) lay(x, z)
  }
  const follow = () => {
    const wanted: [number, number] = [Math.round(camera.x / REGION) - REGIONS / 2, Math.round(camera.z / REGION) - REGIONS / 2]
    const near = [camera.x / REGION - corner[0], camera.z / REGION - corner[1]].every((share) => share > 1.2 && share < REGIONS - 1.2)
    if (near) return
    corner = wanted
    range = [0, 1]
    laid.clear()
    field.fill(NOTHING)
    peaks.fill(NOTHING)
    for (let z = wanted[1]; z < wanted[1] + REGIONS; z++) for (let x = wanted[0]; x < wanted[0] + REGIONS; x++) put(x, z, null)
    layAll()
  }

  const pose = () => {
    const { turn, tilt, far } = camera
    const forward: Three = [Math.sin(turn) * Math.cos(tilt), -Math.sin(tilt), -Math.cos(turn) * Math.cos(tilt)]
    const right: Three = [Math.cos(turn), 0, Math.sin(turn)]
    const up: Three = [
      right[1] * forward[2] - right[2] * forward[1],
      right[2] * forward[0] - right[0] * forward[2],
      right[0] * forward[1] - right[1] * forward[0],
    ]
    const eye: Three = [camera.x - forward[0] * far, ground - forward[1] * far, camera.z - forward[2] * far]
    return { eye, forward, right, up }
  }

  const draw = (fine: boolean) => {
    const [wide, high] = [canvas.clientWidth, canvas.clientHeight]
    if (wide === 0 || dropped) return
    const ratio = fine ? Math.min(1.5, window.devicePixelRatio || 1) : scale
    const [width, height] = [Math.max(2, Math.round(wide * ratio)), Math.max(2, Math.round(high * ratio))]
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    const { eye, forward, right, up } = pose()
    gl.viewport(0, 0, width, height)
    gl.uniform3f(place('eye'), eye[0] - corner[0] * REGION, eye[1], eye[2] - corner[1] * REGION)
    gl.uniformMatrix3fv(place('look'), false, [...right, ...up, ...forward])
    gl.uniform2f(place('size'), width, height)
    gl.uniform2f(place('range'), ...range)
    const sky = hour === null ? null : skyAt(hour)
    gl.uniform3f(place('sun'), ...(sky?.sun ?? ([0.52, 0.62, -0.59] as const)))
    gl.uniform1f(place('shade'), sky?.shade ?? 0.6)
    gl.uniform1i(place('timed'), sky ? 1 : 0)
    if (sky) {
      for (const name of ['orb', 'light', 'zenith', 'horizon', 'blaze'] as const) gl.uniform3f(place(name), ...sky[name])
      gl.uniform1f(place('dark'), sky.dark)
    }
    gl.uniform3f(place('haze'), ...source.haze)
    gl.uniform1f(place('reach'), camera.far + 1500)
    gl.uniform1i(place('fine'), fine ? 1 : 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    settled = fine
    watcher()
  }
  const wake = () => {
    clearTimeout(idle)
    idle = window.setTimeout(() => draw(true), 140)
    if (frame) return
    frame = requestAnimationFrame((now) => {
      frame = 0
      const gap = now - before
      before = now
      if (gap < 400) scale = Math.max(0.25, Math.min(0.75, scale * (gap > 42 ? 0.88 : gap < 20 ? 1.03 : 1)))
      const wanted = heightAt(camera.x, camera.z)
      if (wanted !== null) ground += (wanted - ground) * 0.18
      draw(false)
      if (wanted !== null && Math.abs(wanted - ground) > 0.5) wake()
    })
  }

  const wayOf = (x: number, y: number): { eye: Three; way: Three } => {
    const { eye, forward, right, up } = pose()
    const [wide, high] = [canvas.clientWidth, canvas.clientHeight]
    const [across, above] = [(x * 2 - wide) / high, (high - y * 2) / high]
    const way = forward.map((value, axis) => value * LENS + right[axis]! * across + up[axis]! * above) as Three
    const size = Math.hypot(...way)
    return { eye, way: way.map((value) => value / size) as Three }
  }

  return {
    get camera() {
      return camera
    },
    show(next: TileSet) {
      shown = next
      known = new Map(next.regions.map((region) => [`${region[0]} ${region[1]}`, region]))
      if (!Number.isNaN(corner[0])) layAll()
    },
    dawn(next: number | null) {
      hour = next
      wake()
    },
    busy: () => waiting() > 0,
    move(patch: Partial<Camera>) {
      camera = { ...camera, ...patch }
      camera.far = Math.max(24, Math.min(1400, camera.far))
      camera.tilt = Math.max(0.18, Math.min(1.5, camera.tilt))
      follow()
      wake()
    },
    onDraw(work: () => void) {
      watcher = work
    },
    isSettled: () => settled,
    heightAt,
    onPlane(x: number, y: number): [x: number, z: number] | null {
      const { eye, way } = wayOf(x, y)
      if (way[1] > -0.02) return null
      const far = (ground - eye[1]) / way[1]
      return [eye[0] + way[0] * far, eye[2] + way[2] * far]
    },
    pick(x: number, y: number): Three | null {
      const { eye, way } = wayOf(x, y)
      for (let far = 0; far < 3200; far += 0.45) {
        const spot = way.map((value, axis) => eye[axis]! + value * far) as Three
        if (spot[1] > range[1]) continue
        const height = heightAt(spot[0], spot[2])
        if (height !== null && spot[1] <= height + 1) return [Math.floor(spot[0]), height, Math.floor(spot[2])]
      }
      return null
    },
    spotOf(point: Three): { left: number; top: number; far: number; hidden: boolean } | null {
      const { eye, forward, right, up } = pose()
      const way = point.map((value, axis) => value - eye[axis]!) as Three
      const along = (axis: Three) => way[0] * axis[0] + way[1] * axis[1] + way[2] * axis[2]
      const deep = along(forward)
      if (deep < 1) return null
      const [wide, high] = [canvas.clientWidth, canvas.clientHeight]
      const far = Math.hypot(...way)
      let hidden = false
      if (settled)
        for (let step = 0; step < 160 && !hidden; step++) {
          const share = step / 160
          const height = heightAt(eye[0] + way[0] * share, eye[2] + way[2] * share)
          hidden = height !== null && eye[1] + way[1] * share < height && far * (1 - share) > 4
        }
      return {
        left: wide / 2 + (along(right) / deep) * LENS * (high / 2),
        top: high / 2 - (along(up) / deep) * LENS * (high / 2),
        far,
        hidden,
      }
    },
    wake,
    async picture() {
      draw(true)
      return canvas
    },
    drop() {
      dropped = true
      cancelAnimationFrame(frame)
      clearTimeout(idle)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
