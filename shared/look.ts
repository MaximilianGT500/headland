import { m, type Text } from './speech.ts'

export type Shade = 'dark' | 'light'
export type Mode = Shade | 'system'

export const FORMS = {
  plain: { title: m`Schlicht`, hint: m`Feine Linien, sonst nichts` },
  glass: { title: m`Glas`, hint: m`Durchscheinende Flächen mit weichen Ecken` },
  glow: { title: m`Leuchten`, hint: m`Knöpfe und Linien glimmen` },
  neon: { title: m`Neon`, hint: m`Leuchtröhren und schräge Kanten` },
  block: { title: m`Blöcke¦Stil`, hint: m`Dicke Kanten wie aus Stein gehauen` },
  tube: { title: m`Röhre`, hint: m`Bildschirm von früher, alles in Maschinenschrift` },
  draft: { title: m`Zeichnung`, hint: m`Gestrichelte Linien und Passkreuze` },
  noble: { title: m`Edel`, hint: m`Doppelte Linien und Kapitälchen` },
  soft: { title: m`Weich`, hint: m`Große Rundungen und sanfte Schatten` },
  pop: { title: m`Comic`, hint: m`Dicke Konturen und harte Schatten` },
  sketch: { title: m`Skizze`, hint: m`Wie mit der Hand gezogen` },
  office: { title: m`Büro`, hint: m`Graue Fenster mit gewölbten Knöpfen` },
} as const satisfies Record<string, { title: Text; hint: Text }>
export type Form = keyof typeof FORMS
export const FORM_IDS = Object.keys(FORMS) as Form[]

export const FACES = {
  geist: 'Geist',
  pixel: 'Pixelify Sans',
  tech: 'Oxanium',
  wide: 'Unbounded',
  round: 'Fredoka',
  roman: 'Cinzel',
  bold: 'Bricolage Grotesque',
  hand: 'Caveat',
  mono: 'Geist Mono',
} as const
export type Face = keyof typeof FACES
export const FACE_IDS = Object.keys(FACES) as Face[]

export const SCENES = {
  none: m`Keiner`,
  lava: m`Lavasee`,
  stars: m`Inseln im All`,
  aurora: m`Polarlicht`,
  sun: m`Neonsonne`,
  rings: m`Tiefe`,
  night: m`Hügel bei Nacht`,
  fireflies: m`Glühwürmchen`,
  veins: m`Goldadern`,
  clouds: m`Wolken`,
  petals: m`Kirschblüten`,
  lines: m`Bildzeilen`,
  grid: m`Raster`,
  dots: m`Punkte`,
  paper: m`Papier`,
  flat: m`Einfarbig`,
} as const satisfies Record<string, Text>
export type Scene = keyof typeof SCENES
export const SCENE_IDS = Object.keys(SCENES) as Scene[]

export interface Style {
  form: Form
  face: Face
  scene: Scene
}

export interface ThemeInfo {
  title: Text
  hint: Text
  shade: Shade
  ground: string
  style?: Style
}

const PLAIN_STYLE: Style = { form: 'plain', face: 'geist', scene: 'none' }

export const THEMES = {
  dark: { title: m`Schwarz`, hint: m`Reines Schwarz, spart auf OLED Strom`, shade: 'dark', ground: '#000000' },
  slate: { title: m`Schiefer`, hint: m`Weiches Grau, ruhig für lange Abende`, shade: 'dark', ground: '#17181b' },
  ocean: { title: m`Tiefsee`, hint: m`Dunkles Blau`, shade: 'dark', ground: '#0c1521' },
  spruce: { title: m`Fichte`, hint: m`Dunkles Grün`, shade: 'dark', ground: '#0f1814' },
  ember: { title: m`Glut`, hint: m`Warm und mit wenig Blau, angenehm bei Nacht`, shade: 'dark', ground: '#1b1410' },
  dusk: { title: m`Dämmerung`, hint: m`Dunkles Violett`, shade: 'dark', ground: '#19131f' },
  contrast: { title: m`Kontrast`, hint: m`Helle Schrift und klare Linien, leicht zu lesen`, shade: 'dark', ground: '#000000' },
  blocks: {
    title: m`Blockwelt`,
    hint: m`Stein, Gras und eine Nacht voller Hügel`,
    shade: 'dark',
    ground: '#1b1c20',
    style: { form: 'block', face: 'pixel', scene: 'night' },
  },
  nether: {
    title: m`Nether`,
    hint: m`Unten brodelt die Lava, oben fliegen Funken`,
    shade: 'dark',
    ground: '#170a08',
    style: { form: 'glow', face: 'tech', scene: 'lava' },
  },
  ending: {
    title: m`Das Ende`,
    hint: m`Schwebende Inseln vor violetten Sternen`,
    shade: 'dark',
    ground: '#0f0a18',
    style: { form: 'glass', face: 'wide', scene: 'stars' },
  },
  deep: {
    title: m`Tiefes Dunkel`,
    hint: m`Türkise Wellen, als würde etwas zuhören`,
    shade: 'dark',
    ground: '#041114',
    style: { form: 'glow', face: 'wide', scene: 'rings' },
  },
  aurora: {
    title: m`Polarlicht`,
    hint: m`Grüne Schleier über verschneiten Bergen`,
    shade: 'dark',
    ground: '#07121d',
    style: { form: 'glass', face: 'round', scene: 'aurora' },
  },
  forest: {
    title: m`Glühwürmchen`,
    hint: m`Ein Wald im Mondlicht`,
    shade: 'dark',
    ground: '#0a140f',
    style: { form: 'soft', face: 'round', scene: 'fireflies' },
  },
  neon: {
    title: m`Neonnacht`,
    hint: m`Sonne, Raster und Leuchtröhren`,
    shade: 'dark',
    ground: '#0f0722',
    style: { form: 'neon', face: 'tech', scene: 'sun' },
  },
  tube: {
    title: m`Röhre`,
    hint: m`Grüner Phosphor mit Bildzeilen`,
    shade: 'dark',
    ground: '#040b06',
    style: { form: 'tube', face: 'mono', scene: 'lines' },
  },
  draft: {
    title: m`Blaupause`,
    hint: m`Weiße Linien auf blauem Raster`,
    shade: 'dark',
    ground: '#0b2a59',
    style: { form: 'draft', face: 'mono', scene: 'grid' },
  },
  gold: {
    title: m`Goldader`,
    hint: m`Obsidian mit Gold, das ab und zu aufblitzt`,
    shade: 'dark',
    ground: '#0d0b11',
    style: { form: 'noble', face: 'roman', scene: 'veins' },
  },
  light: { title: m`Weiß`, hint: m`Hell und neutral`, shade: 'light', ground: '#ffffff' },
  birch: { title: m`Birke`, hint: m`Warmes Papier, blendet weniger`, shade: 'light', ground: '#f7f3ea' },
  frost: { title: m`Raureif`, hint: m`Kühles Hellblau`, shade: 'light', ground: '#eef5fa' },
  blossom: { title: m`Kirschblüte`, hint: m`Zartes Rosa`, shade: 'light', ground: '#fbf1f2' },
  sky: {
    title: m`Wolkenhimmel`,
    hint: m`Eckige Wolken ziehen über grüne Hügel`,
    shade: 'light',
    ground: '#f3f9ff',
    style: { form: 'soft', face: 'round', scene: 'clouds' },
  },
  orchard: {
    title: m`Kirschgarten`,
    hint: m`Blütenblätter fallen durchs Bild`,
    shade: 'light',
    ground: '#fff5f8',
    style: { form: 'glass', face: 'round', scene: 'petals' },
  },
  pop: {
    title: m`Comic`,
    hint: m`Dicke Konturen, harte Schatten, laute Farben`,
    shade: 'light',
    ground: '#fff6da',
    style: { form: 'pop', face: 'bold', scene: 'dots' },
  },
  sketch: {
    title: m`Skizzenbuch`,
    hint: m`Kariertes Papier und Kugelschreiber`,
    shade: 'light',
    ground: '#fcfaf3',
    style: { form: 'sketch', face: 'hand', scene: 'paper' },
  },
  office: {
    title: m`Altes Büro`,
    hint: m`Graue Fenster mit blauer Titelleiste`,
    shade: 'light',
    ground: '#d6d3cb',
    style: { form: 'office', face: 'geist', scene: 'flat' },
  },
} as const satisfies Record<string, ThemeInfo>

export type Built = keyof typeof THEMES
export type Own = `own-${string}`
export type Theme = Built | Own
export const THEME_IDS = Object.keys(THEMES) as Built[]
export const isBuilt = (value: unknown): value is Built => typeof value === 'string' && Object.hasOwn(THEMES, value)
export const OWN_ID = /^own-[a-z0-9]{6}$/

export interface OwnTheme extends Style {
  id: Own
  title: string
  shade: Shade
  ground: string
  accent: string
  second: string
}

export interface ThemeFacts extends Style {
  title: Text
  hint: Text
  shade: Shade
  ground: string
}

export function themeOf(id: Theme, own: OwnTheme[], shade: Shade = 'dark'): ThemeFacts {
  const mine = own.find((entry) => entry.id === id)
  if (mine) return { ...mine, title: m`${mine.title}`, hint: FORMS[mine.form].title }
  const info: ThemeInfo = THEMES[isBuilt(id) ? id : shade]
  return { ...PLAIN_STYLE, ...info.style, title: info.title, hint: info.hint, shade: info.shade, ground: info.ground }
}

export type Size = 'small' | 'normal' | 'large'

export interface Look {
  mode: Mode
  dark: Theme
  light: Theme
  size: Size
  calm: boolean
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

export type Back = 'world' | 'picture' | 'scene' | 'none'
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
  own: OwnTheme[]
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
  own: [],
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
const READABLE = 4.6
const COMFORTABLE = 7

const blend = (one: string, other: string, share: number) => {
  const [from, to] = [toLab(one), toLab(other)]
  const [light, green, blue] = from.map((value, at) => value + (to[at]! - value) * share) as [number, number, number]
  return fromLab(light, green, blue)
}

function until(color: string, shade: Shade, fits: (color: string) => boolean): string {
  let [light, green, blue] = toLab(color)
  let found = color.toLowerCase()
  while (!fits(found) && (shade === 'dark' ? light < 1 : light > 0)) {
    light += shade === 'dark' ? 0.01 : -0.01
    green *= 0.995
    blue *= 0.995
    found = fromLab(light, green, blue)
  }
  return found
}

const onTop = (color: string) => (contrast('#ffffff', color) >= 4.5 ? '#ffffff' : '#000000')

export interface Seed {
  shade: Shade
  ground: string
  accent: string
  second: string
  ink?: string
}

export function paletteOf({ shade, ground, accent, second, ink = shade === 'dark' ? '#f6f6f6' : '#121212' }: Seed): Record<string, string> {
  const dark = shade === 'dark'
  const tinted = until(blend(ink, accent, 0.05), shade, (color) => contrast(color, ground) >= 12)
  const sheet = dark ? blend(ground, tinted, 0.05) : blend(ground, '#ffffff', 0.6)
  const raise = blend(ground, tinted, dark ? 0.13 : 0.07)
  const reads =
    (most: number, ...under: string[]) =>
    (color: string) =>
      under.every((back) => contrast(color, back) >= most)
  const bright = until(accent, shade, (color) => contrast(color, ground) >= VISIBLE)
  const other = until(second, shade, (color) => contrast(color, ground) >= VISIBLE)
  const signal = (color: string) => until(color, shade, reads(READABLE, ground, sheet))
  const good = signal(dark ? '#12a37f' : '#007452')
  const wait = signal(dark ? '#f0a020' : '#975500')
  const fail = signal(dark ? '#ff5147' : '#be2323')
  const faint = until(blend(ground, tinted, dark ? 0.5 : 0.62), shade, reads(READABLE, ground, sheet))
  const soft = until(
    blend(ground, tinted, dark ? 0.68 : 0.76),
    shade,
    (color) => reads(COMFORTABLE - 1, ground)(color) && reads(READABLE, raise)(color),
  )
  const line = blend(ground, tinted, 0.15)
  const edge = blend(ground, tinted, 0.32)
  return {
    '--color-ground': ground,
    '--color-bright': bright,
    '--color-onbright': onTop(bright),
    '--color-second': other,
    '--color-onsecond': onTop(other),
    '--color-sheet': sheet,
    '--color-raise': raise,
    '--color-line': line,
    '--color-edge': edge,
    '--color-ink': tinted,
    '--color-soft': soft,
    '--color-faint': faint,
    '--color-good': good,
    '--color-wait': wait,
    '--color-fail': fail,
    '--tone-ok': good,
    '--tone-wait': wait,
    '--tone-fail': fail,
    '--tone-bright': bright,
    '--tone-grid': line,
    '--tone-base': edge,
    '--tone-axis': faint,
    '--tone-hover': tinted,
  }
}

export const FIRST_OWN: Record<Shade, Pick<OwnTheme, 'ground' | 'accent' | 'second' | 'scene'>> = {
  dark: { ground: '#0b1220', accent: '#4cc9f0', second: '#f72585', scene: 'aurora' },
  light: { ground: '#f4f7ff', accent: '#4056c9', second: '#c9477a', scene: 'clouds' },
}

export const SEEDS: Partial<Record<Built, { accent: string; second: string; ink?: string }>> = {
  blocks: { accent: '#7ccb46', second: '#b98a5c' },
  nether: { accent: '#ff7429', second: '#ffc23a', ink: '#ffeadf' },
  ending: { accent: '#e4e08f', second: '#a77bff', ink: '#f2edff' },
  deep: { accent: '#26d9e6', second: '#1c7f8c', ink: '#ddf8f7' },
  aurora: { accent: '#56e6a4', second: '#9a6bff', ink: '#e8f7f5' },
  forest: { accent: '#d3e24f', second: '#5fb87a', ink: '#eff6e6' },
  neon: { accent: '#ff4bc8', second: '#28d7ff', ink: '#f7ebff' },
  tube: { accent: '#38f47a', second: '#1f9b4c', ink: '#bdfbcb' },
  draft: { accent: '#ffd23f', second: '#9cc4ff', ink: '#edf5ff' },
  gold: { accent: '#dcb35a', second: '#8d6bd8', ink: '#f7f0e2' },
  sky: { accent: '#1868d8', second: '#3f9b3a', ink: '#0f2438' },
  orchard: { accent: '#c63568', second: '#7a4f3a', ink: '#301921' },
  pop: { accent: '#e02a1a', second: '#1557d6', ink: '#0d0d0d' },
  sketch: { accent: '#2f4db8', second: '#c2452f', ink: '#22283a' },
  office: { accent: '#0a1f8f', second: '#0b7d7d', ink: '#050505' },
}

const inBlock = (id: string, values: Record<string, string>) =>
  `[data-theme='${id}']{${Object.entries(values)
    .map(([name, value]) => `${name}:${value}`)
    .join(';')}}`

export const seededStyle = () =>
  THEME_IDS.flatMap((id) => {
    const seed = SEEDS[id]
    return seed ? [inBlock(id, paletteOf({ ...THEMES[id], ...seed }))] : []
  }).join('\n')

export function accentOn(accent: string, { ground, shade }: { ground: string; shade: Shade }): { bright: string; onbright: string } {
  const bright = until(accent, shade, (color) => contrast(color, ground) >= VISIBLE)
  return { bright, onbright: onTop(bright) }
}

const RADII: Record<Corners, [sm: number, md: number, lg: number]> = { sharp: [0, 0, 0], soft: [4, 6, 10], round: [6, 10, 18] }

export function brandStyle({ accent, corners, own }: Pick<Brand, 'accent' | 'corners' | 'own'>): string {
  const [small, middle, large] = RADII[corners]
  const rounded = corners === 'soft' ? '' : `[data-form='plain']{--radius-sm:${small}px;--radius-md:${middle}px;--radius-lg:${large}px}`
  const mine = own.map((theme) => inBlock(theme.id, paletteOf(theme)))
  const painted = accent
    ? THEME_IDS.filter((id) => !SEEDS[id]).map((id) => {
        const { bright, onbright } = accentOn(accent, THEMES[id])
        return `[data-theme='${id}']{--color-bright:${bright};--color-onbright:${onbright}}`
      })
    : []
  return [rounded, ...painted, ...mine].join('')
}

export const stylesOf = (own: OwnTheme[]) => own.map(({ id, form, face, scene }) => `${id}:${form}:${face}:${scene}`).join(' ')

export const cornersOf = (corners: Corners) => {
  const [small, middle, large] = RADII[corners]
  return { '--radius-sm': `${small}px`, '--radius-md': `${middle}px`, '--radius-lg': `${large}px` }
}
