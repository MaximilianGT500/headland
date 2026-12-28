import { useEffect, useRef } from 'react'
import type { Scene as Name } from '@shared/look.ts'
import { cx } from './cx.ts'

const RATE = 1000 / 14
const START = 40
const DRAWN = new Set<Name>(['lava', 'stars', 'aurora', 'sun', 'rings', 'night', 'fireflies', 'veins', 'clouds', 'petals'])

export function Scene({
  scene,
  block = 5,
  moving = true,
  mark = '',
  className,
}: {
  scene: Name
  block?: number
  moving?: boolean
  mark?: string
  className?: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawn = DRAWN.has(scene)
  useEffect(() => {
    const target = canvas.current
    if (!target || !drawn) return
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    let step: ((time: number) => void) | null = null
    let [frame, before, time, over, timer] = [0, 0, START, false, 0]
    const run = (now: number) => {
      frame = requestAnimationFrame(run)
      if (now - before < RATE) return
      time += Math.min(0.2, (now - before) / 1000)
      before = now
      step?.(time)
    }
    const go = () => {
      cancelAnimationFrame(frame)
      step?.(time)
      if (moving && !still.matches && !document.hidden) frame = requestAnimationFrame(run)
    }
    void import('./scenes.ts').then(({ startScene }) => {
      if (over) return
      const build = () => {
        if (target.clientWidth === 0) return
        step = startScene(target, scene, block)
        go()
      }
      build()
      let size = `${target.clientWidth} ${target.clientHeight}`
      watch = new ResizeObserver(() => {
        const next = `${target.clientWidth} ${target.clientHeight}`
        if (next === size) return
        size = next
        clearTimeout(timer)
        timer = window.setTimeout(build, 150)
      })
      watch.observe(target)
    })
    let watch: ResizeObserver | null = null
    document.addEventListener('visibilitychange', go)
    still.addEventListener('change', go)
    return () => {
      over = true
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      watch?.disconnect()
      document.removeEventListener('visibilitychange', go)
      still.removeEventListener('change', go)
    }
  }, [scene, block, moving, drawn, mark])
  return (
    <span
      aria-hidden="true"
      data-ui="scene"
      data-scene={scene}
      data-moving={moving ? 'yes' : 'no'}
      className={cx('pointer-events-none block overflow-hidden', className)}
    >
      {drawn && <canvas ref={canvas} className="block size-full" style={{ imageRendering: 'pixelated' }} />}
    </span>
  )
}
