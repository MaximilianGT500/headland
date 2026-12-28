const REGION = 512
const REGIONS = 4
const WINDOW = REGION * REGIONS
const CHUNK = 16
const COARSE = WINDOW / CHUNK
const NOTHING = -32768
const LOWEST = 2048
const LENS = 2.1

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
uniform vec3 eye;
uniform mat3 look;
uniform vec2 size;
uniform vec2 range;
uniform vec3 sun;
uniform vec3 haze;
uniform float reach;
uniform bool fine;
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

void main() {
  vec2 spot = (gl_FragCoord.xy * 2.0 - size) / size.y;
  vec3 way = normalize(look * vec3(spot, ${LENS.toFixed(1)}));
  way += vec3(equal(way, vec3(0.0))) * 1e-5;
  float far;
  vec3 side;
  ivec2 cell;
  if (!march(eye, way, 900, far, side, cell)) {
    result = vec4(0.0);
    return;
  }
  vec3 at = eye + way * far;
  vec3 color = texelFetch(colors, cell, 0).rgb;
  float height = float(texelFetch(heights, cell, 0).r);
  bool water = color.b > color.r * 1.55 && color.b > color.g * 1.12;
  float light = 1.0;
  if (side.y > 0.5) {
    vec2 inside = fract(at.xz);
    light *= corner(cell, ivec2(-1, 0), height, inside.x) * corner(cell, ivec2(1, 0), height, 1.0 - inside.x);
    light *= corner(cell, ivec2(0, -1), height, inside.y) * corner(cell, ivec2(0, 1), height, 1.0 - inside.y);
    if (water) {
      float glance = pow(1.0 - max(0.0, -way.y), 3.0);
      color = mix(color, vec3(0.72, 0.85, 1.0), glance * 0.45);
    }
  } else {
    float depth = height + 1.0 - at.y;
    vec3 rock = mix(vec3(0.42, 0.31, 0.21), vec3(0.42), smoothstep(3.0, 7.0, depth));
    color = mix(color, rock, smoothstep(0.9, 1.6, depth) * (water ? 0.35 : 0.85));
    color *= 0.92 + 0.08 * step(0.5, fract(at.y * 0.5));
    light *= abs(side.x) > 0.5 ? 0.78 : 0.62;
  }
  if (fine) {
    float block;
    vec3 ignored;
    ivec2 other;
    float facing = dot(side, sun);
    if (facing <= 0.0 || march(at + side * 0.02, sun, 260, block, ignored, other)) light *= 0.6;
  }
  color *= light * 1.06;
  float mist = smoothstep(reach * 0.55, reach, far);
  result = vec4(mix(color, haze, mist * 0.75), 1.0);
}`

type Three = [x: number, y: number, z: number]

export interface Camera {
  x: number
  z: number
  far: number
  turn: number
  tilt: number
}

interface Tile {
  picture: HTMLImageElement
  heights: Int16Array
}

export interface ReliefSource {
  regions: [x: number, z: number, changedAt: number][]
  addressOf: (x: number, z: number, changedAt: number, heights: boolean) => string
  haze: [red: number, green: number, blue: number]
  onLoad: (left: number) => void
}

export type Relief = NonNullable<ReturnType<typeof createRelief>>

const load = (address: string) =>
  new Promise<HTMLImageElement>((done, fail) => {
    const picture = new Image()
    picture.decoding = 'async'
    picture.onload = () => (picture.naturalWidth > 0 ? done(picture) : fail(new Error(address)))
    picture.onerror = () => fail(new Error(address))
    picture.src = address
  })

function readHeights(picture: HTMLImageElement): Int16Array {
  const sheet = new OffscreenCanvas(REGION, REGION)
  const pen = sheet.getContext('2d', { willReadFrequently: true })!
  pen.drawImage(picture, 0, 0)
  const { data } = pen.getImageData(0, 0, REGION, REGION)
  return Int16Array.from({ length: REGION * REGION }, (_, index) =>
    data[index * 4 + 3] === 0 ? NOTHING : ((data[index * 4]! << 8) | data[index * 4 + 1]!) - LOWEST,
  )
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
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2)

  const known = new Map(source.regions.map((region) => [`${region[0]} ${region[1]}`, region]))
  const tiles = new Map<string, Tile | 'loading' | 'none'>()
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

  const put = (x: number, z: number, tile: Tile | null) => {
    const [left, top] = [(x - corner[0]) * REGION, (z - corner[1]) * REGION]
    const heights = tile?.heights ?? new Int16Array(REGION * REGION).fill(NOTHING)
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
  const fetchTile = async (key: string, [x, z, changedAt]: [number, number, number]) => {
    tiles.set(key, 'loading')
    source.onLoad(waiting())
    try {
      const [picture, heights] = await Promise.all([
        load(source.addressOf(x, z, changedAt, false)),
        load(source.addressOf(x, z, changedAt, true)),
      ])
      tiles.set(key, { picture, heights: readHeights(heights) })
    } catch {
      tiles.set(key, 'none')
    }
    if (dropped) return
    source.onLoad(waiting())
    if (x >= corner[0] && z >= corner[1] && x < corner[0] + REGIONS && z < corner[1] + REGIONS) {
      const tile = tiles.get(key)
      put(x, z, typeof tile === 'object' ? tile : null)
      wake()
    }
  }
  const follow = () => {
    const wanted: [number, number] = [Math.round(camera.x / REGION) - REGIONS / 2, Math.round(camera.z / REGION) - REGIONS / 2]
    const near = [camera.x / REGION - corner[0], camera.z / REGION - corner[1]].every((share) => share > 1.2 && share < REGIONS - 1.2)
    if (near) return
    corner = wanted
    range = [0, 1]
    for (let z = wanted[1]; z < wanted[1] + REGIONS; z++)
      for (let x = wanted[0]; x < wanted[0] + REGIONS; x++) {
        const key = `${x} ${z}`
        const tile = tiles.get(key)
        put(x, z, typeof tile === 'object' ? tile : null)
        const region = known.get(key)
        if (region && !tile) void fetchTile(key, region)
      }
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
    gl.uniform3f(place('sun'), 0.52, 0.62, -0.59)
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
