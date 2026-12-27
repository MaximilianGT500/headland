import { m, type Text } from './speech.ts'

export type Shade = 'dark' | 'light'
export type Mode = Shade | 'system'

export interface ThemeInfo {
  title: Text
  hint: Text
  shade: Shade
  ground: string
}

export const THEMES = {
  dark: { title: m`Schwarz`, hint: m`Reines Schwarz, spart auf OLED Strom`, shade: 'dark', ground: '#000000' },
  slate: { title: m`Schiefer`, hint: m`Weiches Grau, ruhig für lange Abende`, shade: 'dark', ground: '#17181b' },
  ocean: { title: m`Tiefsee`, hint: m`Dunkles Blau`, shade: 'dark', ground: '#0c1521' },
  spruce: { title: m`Fichte`, hint: m`Dunkles Grün`, shade: 'dark', ground: '#0f1814' },
  ember: { title: m`Glut`, hint: m`Warm und mit wenig Blau, angenehm bei Nacht`, shade: 'dark', ground: '#1b1410' },
  dusk: { title: m`Dämmerung`, hint: m`Dunkles Violett`, shade: 'dark', ground: '#19131f' },
  contrast: { title: m`Kontrast`, hint: m`Helle Schrift und klare Linien, leicht zu lesen`, shade: 'dark', ground: '#000000' },
  light: { title: m`Weiß`, hint: m`Hell und neutral`, shade: 'light', ground: '#ffffff' },
  birch: { title: m`Birke`, hint: m`Warmes Papier, blendet weniger`, shade: 'light', ground: '#f7f3ea' },
  frost: { title: m`Raureif`, hint: m`Kühles Hellblau`, shade: 'light', ground: '#eef5fa' },
  blossom: { title: m`Kirschblüte`, hint: m`Zartes Rosa`, shade: 'light', ground: '#fbf1f2' },
} as const satisfies Record<string, ThemeInfo>

export type Theme = keyof typeof THEMES
export const THEME_IDS = Object.keys(THEMES) as Theme[]
export const isTheme = (value: unknown): value is Theme => typeof value === 'string' && value in THEMES

export type Size = 'small' | 'normal' | 'large'

export interface Look {
  mode: Mode
  dark: Theme
  light: Theme
  size: Size
}

export const DOOR_DESIGNS = {
  plain: { title: m`Schlicht`, hint: m`Nur das Nötige, in der Mitte` },
  split: { title: m`Geteilt`, hint: m`Links anmelden, rechts der Hintergrund` },
  card: { title: m`Karte¦Feld`, hint: m`Ein Feld über dem ganzen Hintergrund` },
  live: { title: m`Lagebild`, hint: m`Daneben steht, welche Server laufen und wer spielt` },
  console: { title: m`Konsole`, hint: m`Wie die Eingabe im Terminal` },
} as const satisfies Record<string, { title: Text; hint: Text }>
export type DoorDesign = keyof typeof DOOR_DESIGNS
export const DOOR_IDS = Object.keys(DOOR_DESIGNS) as DoorDesign[]

export type Back = 'world' | 'picture' | 'none'
export type Corners = 'sharp' | 'soft' | 'round'
export const BRAND_FILES = ['logo', 'icon', 'picture'] as const
export type BrandFile = (typeof BRAND_FILES)[number]

export interface Brand {
  name: string
  show: 'both' | 'logo' | 'name'
  accent: string | null
  corners: Corners
  mode: Mode
  dark: Theme
  light: Theme
  choice: boolean
  door: { design: DoorDesign; title: string; text: string; back: Back; seed: string; dim: number }
  status: { title: string; text: string }
  links: { label: string; url: string }[]
  credit: boolean
  styled: string | null
  files: Record<BrandFile, string | null>
}

export const PLAIN_BRAND: Brand = {
  name: 'Headland',
  show: 'both',
  accent: null,
  corners: 'soft',
  mode: 'dark',
  dark: 'dark',
  light: 'light',
  choice: true,
  door: { design: 'plain', title: '', text: '', back: 'world', seed: 'Schmiede', dim: 20 },
  status: { title: '', text: '' },
  links: [],
  credit: true,
  styled: null,
  files: { logo: null, icon: null, picture: null },
}

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number]
const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
const fromLinear = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055)

const brightness = (hex: string) => {
  const [red, green, blue] = channels(hex).map(toLinear) as [number, number, number]
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

export function contrast(one: string, other: string): number {
  const [low, high] = [brightness(one), brightness(other)].sort((a, b) => a - b) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

function toLab(hex: string): [number, number, number] {
  const [red, green, blue] = channels(hex).map(toLinear) as [number, number, number]
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
  const middle = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)
  return [
    0.2104542553 * long + 0.793617785 * middle - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * middle + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * middle - 0.808675766 * short,
  ]
}

function fromLab(light: number, green: number, blue: number): string {
  const long = (light + 0.3963377774 * green + 0.2158037573 * blue) ** 3
  const middle = (light - 0.1055613458 * green - 0.0638541728 * blue) ** 3
  const short = (light - 0.0894841775 * green - 1.291485548 * blue) ** 3
  return `#${[
    4.0767416621 * long - 3.3077115913 * middle + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * middle - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * middle + 1.707614701 * short,
  ]
    .map((value) =>
      Math.round(fromLinear(Math.min(1, Math.max(0, value))) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

const VISIBLE = 3.2

export function accentOn(accent: string, theme: Theme): { bright: string; onbright: string } {
  const { ground, shade } = THEMES[theme]
  let [light, green, blue] = toLab(accent)
  let bright = accent.toLowerCase()
  while (contrast(bright, ground) < VISIBLE && (shade === 'dark' ? light < 1 : light > 0)) {
    light += shade === 'dark' ? 0.02 : -0.02
    green *= 0.99
    blue *= 0.99
    bright = fromLab(light, green, blue)
  }
  return { bright, onbright: contrast('#ffffff', bright) >= 4.5 ? '#ffffff' : '#000000' }
}

const RADII: Record<Corners, [sm: number, md: number, lg: number]> = { sharp: [0, 0, 0], soft: [4, 6, 10], round: [6, 10, 18] }

export function brandStyle({ accent, corners }: Pick<Brand, 'accent' | 'corners'>): string {
  const [small, middle, large] = RADII[corners]
  const rounded = corners === 'soft' ? '' : `:root{--radius-sm:${small}px;--radius-md:${middle}px;--radius-lg:${large}px}`
  const painted = accent
    ? THEME_IDS.map((theme) => {
        const { bright, onbright } = accentOn(accent, theme)
        return `[data-theme='${theme}']{--color-bright:${bright};--color-onbright:${onbright}}`
      })
    : []
  return rounded + painted.join('')
}

export const cornersOf = (corners: Corners) => {
  const [small, middle, large] = RADII[corners]
  return { '--radius-sm': `${small}px`, '--radius-md': `${middle}px`, '--radius-lg': `${large}px` }
}
