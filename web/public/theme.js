{
  const root = document.documentElement
  const system = matchMedia('(prefers-color-scheme: light)')
  const STYLES = {
    blocks: 'block:pixel:night',
    nether: 'glow:tech:lava',
    ending: 'glass:wide:stars',
    deep: 'glow:wide:rings',
    aurora: 'glass:round:aurora',
    forest: 'soft:round:fireflies',
    neon: 'neon:tech:sun',
    tube: 'tube:mono:lines',
    draft: 'draft:mono:grid',
    gold: 'noble:roman:veins',
    sky: 'soft:round:clouds',
    orchard: 'glass:round:petals',
    pop: 'pop:bold:dots',
    sketch: 'sketch:hand:paper',
    office: 'office:geist:flat',
  }
  let picked = null
  const chosen = () => {
    const { mode = 'dark', dark = 'dark', light = 'light', choice = 'yes' } = root.dataset
    const fallback = { mode, dark, light, size: 'normal', calm: false }
    const own = picked ?? stored()
    if (choice === 'no') return { ...fallback, size: own.size ?? 'normal', calm: own.calm ?? false }
    return { ...fallback, ...own }
  }
  const stored = () => {
    try {
      return JSON.parse(localStorage.getItem('headland.look') ?? '{}')
    } catch {
      return {}
    }
  }
  const styleOf = (theme) => {
    const own = (root.dataset.own ?? '').split(' ').find((entry) => entry.startsWith(`${theme}:`))
    return (own ? own.slice(theme.length + 1) : (STYLES[theme] ?? 'plain:geist:none')).split(':')
  }
  const known = (theme, shade) =>
    theme.startsWith('own-') && !(root.dataset.own ?? '').split(' ').some((entry) => entry.startsWith(`${theme}:`)) ? shade : theme
  const paint = () => {
    const ground = getComputedStyle(root).getPropertyValue('--color-ground').trim()
    if (ground) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', ground)
  }
  const apply = () => {
    const look = chosen()
    const shade = look.mode === 'light' || (look.mode === 'system' && system.matches) ? 'light' : 'dark'
    root.dataset.shade = shade
    const theme = known(look[shade], shade)
    const [form, face, scene] = styleOf(theme)
    Object.assign(root.dataset, { theme, form, face, scene, size: look.size, calm: look.calm ? 'yes' : 'no' })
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
