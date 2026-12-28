import { usePainted } from '../lib/theme.ts'
import { Scene } from '../ui/scene.tsx'

export function Ambient() {
  const { theme, scene, calm } = usePainted()
  return scene === 'none' ? null : <Scene scene={scene} mark={theme} moving={!calm} className="fixed inset-0 -z-10" />
}
