export const TONES = {
  ok: 'var(--tone-ok)',
  wait: 'var(--tone-wait)',
  fail: 'var(--tone-fail)',
  bright: 'var(--tone-bright)',
  grid: 'var(--tone-grid)',
  base: 'var(--tone-base)',
  axis: 'var(--tone-axis)',
  hover: 'var(--tone-hover)',
} as const

export const SERIES = ['var(--tone-bright)', 'var(--tone-way-1)', 'var(--tone-way-2)', 'var(--tone-way-3)', 'var(--tone-way-4)'] as const

export const WORLD = {
  deep: '#2f4fb4',
  water: '#4062d8',
  shallow: '#5c7fe0',
  sand: '#e3d6a0',
  grass: '#6fa83c',
  meadow: '#7db94a',
  leaves: '#2f6b1d',
  taiga: '#4f7f4a',
  stone: '#7b7b7b',
  gravel: '#8f8a86',
  snow: '#f1f6f6',
  flower: '#d8433f',
  bloom: '#f2df4c',
} as const

export const ACCENTS = [null, '#2f81f7', '#8f73ff', '#e5679e', '#e5484d', '#f08c2e', '#d9b01c', '#3fa86b', '#1fa5a5'] as const

export const DAYLIGHT = {
  black: '#000000',
  white: '#ffffff',
  torch: '#ffbe5a',
  flame: '#ffe28c',
  halo: '#fff4be',
  sun: '#ffee96',
  core: '#fffad6',
  earth: '#966f4c',
  stone: '#8a8a8a',
  meadow: '#74a85c',
  field: '#609450',
} as const

export const GRADIENTS = [
  ['#ffd23f', '#ff7a18'],
  ['#ff4bc8', '#28d7ff'],
  ['#56e6a4', '#3f8cff'],
  ['#ff5555', '#ffaa00', '#ffff55', '#55ff55', '#55ffff'],
  ['#ff2d2d', '#ffb347'],
  ['#c084fc', '#f0abfc'],
  ['#8de1ff', '#ffffff'],
  ['#ffffff'],
  ['#55ff55'],
  ['#ff5555'],
] as const

export const SLIME = '#4fd15a'
export const CHANGED = '#ff2fa0'
export const BORDER = '#ff4a4a'
export const BEYOND = 'rgb(255 60 60 / 0.16)'
export const RASTER = { chunk: 'rgb(0 0 0 / 0.32)', region: 'rgb(255 255 255 / 0.75)', under: '#000000' } as const
export const RULER = '#ffd447'
export const HEAT = ['#3b1c8c', '#8c2981', '#de4968', '#fe9f6d', '#fcfdbf'] as const

export function heatOf(share: number): string {
  const at = Math.max(0, Math.min(1, share)) * (HEAT.length - 1)
  const from = Math.min(HEAT.length - 2, Math.floor(at))
  const [low, high] = [HEAT[from]!, HEAT[from + 1]!]
  const part = (start: number) => {
    const [a, b] = [parseInt(low.slice(start, start + 2), 16), parseInt(high.slice(start, start + 2), 16)]
    return Math.round(a + (b - a) * (at - from))
      .toString(16)
      .padStart(2, '0')
  }
  return `#${part(1)}${part(3)}${part(5)}`
}

const BIOMES: [pattern: RegExp, tone: string][] = [
  [/frozen_ocean|frozen_river/, '#8fb8e8'],
  [/warm_ocean/, '#28b6d8'],
  [/lukewarm_ocean/, '#2f8fd0'],
  [/cold_ocean/, '#2b4fa0'],
  [/ocean/, '#2f5fc4'],
  [/river/, '#4a86e8'],
  [/stony_shore/, '#8a8f98'],
  [/snowy_beach/, '#e8ead2'],
  [/beach/, '#f0dc94'],
  [/desert/, '#f2b84b'],
  [/badlands/, '#d2622a'],
  [/savanna/, '#b8a43a'],
  [/mangrove/, '#5a7a3a'],
  [/swamp/, '#4f6b3c'],
  [/jungle/, '#2fa52f'],
  [/bamboo/, '#6cc14a'],
  [/cherry/, '#f29ac4'],
  [/mushroom/, '#a58ab8'],
  [/ice_spikes/, '#b8e0f2'],
  [/snowy_taiga/, '#7ea8a0'],
  [/taiga|old_growth_(?:pine|spruce)/, '#2f6b52'],
  [/snowy|frozen_peaks/, '#dfeaf2'],
  [/dark_forest|pale_garden/, '#3c5a34'],
  [/birch/, '#7fc27a'],
  [/flower_forest/, '#c678b8'],
  [/forest|grove/, '#3f9142'],
  [/meadow/, '#8fd06a'],
  [/sunflower/, '#d8d04a'],
  [/plains/, '#8cc152'],
  [/peaks|slopes|windswept/, '#9aa0a8'],
  [/lush_caves/, '#58a83a'],
  [/dripstone/, '#8c6f52'],
  [/deep_dark/, '#123a46'],
  [/crimson/, '#b8262a'],
  [/warped/, '#1c9c8c'],
  [/soul_sand/, '#6b5040'],
  [/basalt/, '#5a5a64'],
  [/nether/, '#8c2f2a'],
  [/the_void/, '#3a3a4a'],
  [/end/, '#dcd89a'],
]

const TURN = 137.5
const FULL = 360
export function biomeTone(name: string): string {
  const known = BIOMES.find(([pattern]) => pattern.test(name))
  if (known) return known[1]
  let sum = 7
  for (const letter of name) sum = (sum * 31 + letter.charCodeAt(0)) % 9973
  const hue = (sum * TURN) % FULL
  const part = (shift: number) => {
    const at = (shift + hue / 30) % 12
    return Math.round(255 * (0.55 - 0.22 * Math.max(-1, Math.min(at - 3, 9 - at, 1))))
      .toString(16)
      .padStart(2, '0')
  }
  return `#${part(0)}${part(8)}${part(4)}`
}
