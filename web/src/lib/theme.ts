import { useSyncExternalStore } from 'react'
import { type Brand, brandStyle, PLAIN_BRAND, type Look } from '@shared/look.ts'

const STORE = 'headland.look'
const CHANGED = 'headland-look'

let current: Partial<Look> | null = null
let whole: Look | null = null

const fallback = (): Look => {
  const { mode = PLAIN_BRAND.mode, dark = PLAIN_BRAND.dark, light = PLAIN_BRAND.light } = document.documentElement.dataset as Partial<Look>
  return { mode, dark, light, size: 'normal' }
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
  Object.assign(root.dataset, { mode, dark, light, choice: brand.choice ? 'yes' : 'no' })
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
