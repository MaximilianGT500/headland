import { useSyncExternalStore } from 'react'
import {
  type Brand,
  brandStyle,
  PLAIN_BRAND,
  type Look,
  type OwnTheme,
  type Scene,
  type Shade,
  stylesOf,
  type Theme,
  themeOf,
} from '@shared/look.ts'

const STORE = 'headland.look'
const CHANGED = 'headland-look'

let current: Partial<Look> | null = null
let whole: Look | null = null

const fallback = (): Look => {
  const { mode = PLAIN_BRAND.mode, dark = PLAIN_BRAND.dark, light = PLAIN_BRAND.light } = document.documentElement.dataset as Partial<Look>
  return { mode, dark, light, size: 'normal', calm: false }
}

function stored(): Partial<Look> {
  if (current) return current
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Look>
  } catch {
    return {}
  }
}

const read = (): Look => (whole ??= { ...fallback(), ...stored() })

export function chooseLook(patch: Partial<Look>) {
  current = { ...stored(), ...patch }
  whole = null
  dispatchEvent(new CustomEvent(CHANGED, { detail: current }))
  try {
    localStorage.setItem(STORE, JSON.stringify(current))
  } catch {
    return
  }
}

export function takeBrand(brand: Brand) {
  const root = document.documentElement
  const { mode, dark, light } = brand
  Object.assign(root.dataset, { mode, dark, light, choice: brand.choice ? 'yes' : 'no', own: stylesOf(brand.own) })
  const style =
    document.getElementById('marke') ?? document.head.appendChild(Object.assign(document.createElement('style'), { id: 'marke' }))
  const wanted = brandStyle(brand)
  if (style.textContent !== wanted) style.textContent = wanted
  whole = null
  dispatchEvent(new CustomEvent(CHANGED, { detail: stored() }))
}

export function takeLook(look: Look | null) {
  if (look && JSON.stringify({ ...stored(), ...look }) !== JSON.stringify(stored())) chooseLook(look)
}

function subscribe(update: () => void) {
  const onStorage = () => {
    current = null
    whole = null
    update()
  }
  addEventListener(CHANGED, update)
  addEventListener('storage', onStorage)
  return () => {
    removeEventListener(CHANGED, update)
    removeEventListener('storage', onStorage)
  }
}

export const useLook = (): Look => useSyncExternalStore(subscribe, read)

const PAINTED = ['data-theme', 'data-scene', 'data-calm']

function subscribePainted(update: () => void) {
  const watch = new MutationObserver(update)
  watch.observe(document.documentElement, { attributeFilter: PAINTED })
  return () => watch.disconnect()
}

export const usePainted = () => {
  const text = useSyncExternalStore(subscribePainted, () => {
    const { theme = 'dark', scene = 'none', calm = 'no' } = document.documentElement.dataset
    return `${theme} ${scene} ${calm}`
  })
  const [theme, scene, calm] = text.split(' ') as [Theme, Scene, string]
  return { theme, scene, calm: calm === 'yes' }
}

export function paintOf(id: Theme, own: OwnTheme[], shade?: Shade) {
  const { shade: found, form, face, scene } = themeOf(id, own, shade)
  return { 'data-theme': id, 'data-shade': found, 'data-form': form, 'data-face': face, 'data-scene': scene }
}
