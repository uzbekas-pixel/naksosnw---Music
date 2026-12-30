import { useEffect, useRef } from 'react'

interface Flake {
  x: number
  y: number
  r: number
  speed: number
  sway: number
  phase: number
  alpha: number
}

/** Deterministic pseudo-random, so the first static frame (reduced motion) is stable. */
function seeded(seed: number): () => number {
  let value = seed
  return () => {
    value = (value * 1664525 + 1013904223) % 4294967296
    return value / 4294967296
  }
}

/**
 * Fine light-snow overlay for the winter / New Year season, mounted once at app level. A small
 * fixed canvas draws soft flakes with per-flake size, fall speed, sway and depth (alpha), plus a
 * slow shared breeze that shifts over time, so the drift never repeats in lockstep. The loop runs
 * at ~30 fps, pauses while the tab is hidden and stops completely under `prefers-reduced-motion`
 * (one frozen frame is drawn instead). It is `pointer-events-none`, low opacity and above the app
 * layers, so it drifts across every screen and never blocks clicks on the player bar, navigation
 * or dialogs.
 */
export function SeasonalSnow({ active }: { active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!active) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const compact = window.innerWidth <= 767
    const rand = seeded(20251225)
    const flakes: Flake[] = Array.from({ length: compact ? 16 : 34 }, () => ({
      x: rand(),
      y: rand(),
      r: 0.7 + rand() * 1.7,
      speed: 0.018 + rand() * 0.038,
      sway: 0.008 + rand() * 0.02,
      phase: rand() * Math.PI * 2,
      alpha: 0.12 + rand() * 0.3,
    }))

    let width = 0
    let height = 0
    let raf = 0
    let last = 0
    let time = 0
    let visible = document.visibilityState !== 'hidden'
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')

    const resize = () => {
      const nextWidth = Math.max(1, window.innerWidth)
      const nextHeight = Math.max(1, window.innerHeight)
      const dpr = Math.min(compact ? 1.5 : 2, window.devicePixelRatio || 1)
      width = nextWidth
      height = nextHeight
      canvas.width = Math.round(nextWidth * dpr)
      canvas.height = Math.round(nextHeight * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const paint = () => {
      ctx.clearRect(0, 0, width, height)
      // A slow shared breeze: a long, soft oscillation so flakes lean together without pulsing.
      const breeze = Math.sin(time * 0.27) * 0.55 + Math.sin(time * 0.11 + 1.3) * 0.45
      for (const flake of flakes) {
        const x = flake.x * width + Math.sin(time * 0.8 + flake.phase) * flake.sway * width + breeze * width * 0.012
        const y = flake.y * height
        const wrappedX = ((x % width) + width) % width
        ctx.beginPath()
        // Theme-aware flake colour: light flakes vanish on a light canvas, so use a soft dark
        // slate in Light mode and keep the icy white in the dark themes.
        const isLight = document.documentElement.style.colorScheme === 'light'
        const flakeR = isLight ? 70 : 226
        const flakeG = isLight ? 74 : 240
        const flakeB = isLight ? 90 : 255
        ctx.fillStyle = `rgba(${flakeR}, ${flakeG}, ${flakeB}, ${flake.alpha.toFixed(3)})`
        ctx.arc(wrappedX, y, flake.r, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    const step = () => {
      // Advance the flake positions only; paint then draws the whole frame.
      const dt = last === 0 ? 0.033 : Math.min(0.1, (performance.now() - last) / 1000)
      last = performance.now()
      time += dt
      const breeze = Math.sin(time * 0.27) * 0.55 + Math.sin(time * 0.11 + 1.3) * 0.45
      for (const flake of flakes) {
        flake.y += flake.speed * dt * (0.7 + flake.r * 0.25)
        flake.x += breeze * 0.004 * dt + Math.sin(time * 0.8 + flake.phase) * flake.sway * dt * 0.6
        if (flake.y > 1.02) flake.y = -0.02
        if (flake.x > 1.02) flake.x -= 1.04
        else if (flake.x < -0.02) flake.x += 1.04
      }
      paint()
    }

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      if (now - last < (compact ? 45 : 33)) return // ~30 fps desktop, ~22 fps on phones
      step()
    }

    const stop = () => {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      last = 0
    }

    const start = () => {
      if (raf || motion.matches || !visible) return
      last = 0
      raf = requestAnimationFrame(frame)
    }

    const sync = () => {
      stop()
      // Reduced motion: freeze on a clean static frame instead of animating.
      if (motion.matches) paint()
      else start()
    }

    const onVisibility = () => {
      visible = document.visibilityState !== 'hidden'
      if (visible) start()
      else stop()
    }

    resize()
    paint()
    sync()

    const onResize = () => {
      resize()
      paint()
    }
    window.addEventListener('resize', onResize)
    document.addEventListener('visibilitychange', onVisibility)
    motion.addEventListener('change', sync)
    return () => {
      stop()
      window.removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibility)
      motion.removeEventListener('change', sync)
    }
  }, [active])

  if (!active) return null

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-seasonal-snow
      className="pointer-events-none fixed inset-0 z-[55] h-full w-full"
    />
  )
}
