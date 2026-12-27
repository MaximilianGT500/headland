{
  const root = document.documentElement
  const system = matchMedia('(prefers-color-scheme: light)')
  let picked = null
  const chosen = () => {
    const { mode = 'dark', dark = 'dark', light = 'light', choice = 'yes' } = root.dataset
    const fallback = { mode, dark, light, size: 'normal' }
    if (choice === 'no') return { ...fallback, size: (picked ?? stored()).size ?? 'normal' }
    return { ...fallback, ...(picked ?? stored()) }
  }
  const stored = () => {
    try {
      return JSON.parse(localStorage.getItem('headland.look') ?? '{}')
    } catch {
      return {}
    }
  }
  const paint = () => {
    const ground = getComputedStyle(root).getPropertyValue('--color-ground').trim()
    if (ground) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', ground)
  }
  const apply = () => {
    const look = chosen()
    const shade = look.mode === 'light' || (look.mode === 'system' && system.matches) ? 'light' : 'dark'
    root.dataset.shade = shade
    root.dataset.theme = look[shade]
    root.dataset.size = look.size
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', shade)
    paint()
  }
  apply()
  addEventListener('load', paint)
  system.addEventListener('change', apply)
  addEventListener('storage', () => {
    picked = null
    apply()
  })
  addEventListener('headland-look', ({ detail }) => {
    picked = detail
    apply()
  })
}
