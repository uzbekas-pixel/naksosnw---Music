import { useEffect, useRef } from 'react'
import type { SeasonalMotif } from '@/lib/seasonal'

interface Particle {
  x: number
  y: number
  r: number
  speed: number
  sway: number
  phase: number
  alpha: number
  spin: number
}

/** Deterministic pseudo-random, so the first static frame (reduced motion) is stable. */
function seeded(seed: number): () => number {
  let value = seed
  return () => {
    value = (value * 1664525 + 1013904223) % 4294967296
    return value / 4294967296
  }
}

/** Per-motif particle colour for the Light and Dark canvases. */
const COLORS: Record<SeasonalMotif, { light: [number, number, number]; dark: [number, number, number] }> = {
  snow: { light: [70, 74, 90], dark: [226, 240, 255] },
  sparkle: { light: [196, 138, 22], dark: [255, 224, 130] },
  heart: { light: [214, 72, 110], dark: [255, 130, 165] },
  bloom: { light: [206, 110, 196], dark: [240, 170, 235] },
  petal: { light: [214, 104, 146], dark: [255, 180, 205] },
  spooky: { light: [110, 70, 150], dark: [190, 150, 255] },
  leaf: { light: [188, 108, 30], dark: [255, 190, 110] },
  rays: { light: [216, 156, 36], dark: [255, 215, 120] },
}

/**
 * Automatic seasonal effect overlay, mounted once at app level. A small fixed canvas draws the
 * motif for the active calendar season: soft snowflakes in winter, festive sparkles in the New
 * Year window, floating hearts around Valentine's Day, blossoms on Women's Day, petals for
 * Navruz/spring, warm floating rays in summer, drifting leaves in autumn and fluttering bats at
 * Halloween. The loop runs at ~30 fps, pauses while the tab is hidden and stops completely under
 * `prefers-reduced-motion` (one frozen frame is drawn instead). It is `pointer-events-none`, low
 * opacity and above the app layers, so it never blocks clicks on the player bar, navigation or dialogs.
 */
export function SeasonalSnow({ active, motif = 'snow' }: { active: boolean; motif?: SeasonalMotif }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!active) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const compact = window.innerWidth <= 767
    const rand = seeded(20251225)
    // Upward-drifting motifs: sparkles, hearts, blossoms and warm rays. Others fall gently.
    const rises = motif === 'sparkle' || motif === 'heart' || motif === 'bloom' || motif === 'rays'
    const baseRadius =
      motif === 'rays' ? 1.6 : motif === 'heart' || motif === 'bloom' || motif === 'spooky' ? 1.5 : 0.8
    const radiusSpread =
      motif === 'rays' ? 2.6 : motif === 'heart' || motif === 'bloom' || motif === 'spooky' ? 2.2 : 1.7
    const particles: Particle[] = Array.from({ length: compact ? 16 : 34 }, () => ({
      x: rand(),
      y: rand(),
      r: baseRadius + rand() * radiusSpread,
      speed: (motif === 'rays' ? 0.008 : 0.018) + rand() * (motif === 'rays' ? 0.018 : 0.038),
      sway: 0.008 + rand() * 0.02,
      phase: rand() * Math.PI * 2,
      alpha: 0.12 + rand() * 0.3,
      spin: (rand() - 0.5) * 1.6,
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
      const breeze = Math.sin(time * 0.27) * 0.55 + Math.sin(time * 0.11 + 1.3) * 0.45
      // Theme-aware particles: soft dark tones on Light mode, bright tones on Dark mode.
      const isLight = document.documentElement.style.colorScheme === 'light'
      const [r, g, b] = COLORS[motif][isLight ? 'light' : 'dark']
      for (const p of particles) {
        const x = p.x * width + Math.sin(time * 0.8 + p.phase) * p.sway * width + breeze * width * 0.012
        const y = p.y * height
        const wrappedX = ((x % width) + width) % width
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${p.alpha.toFixed(3)})`
        const s = p.r * 2.2
        if (motif === 'sparkle') {
          // Four-point star.
          ctx.beginPath()
          ctx.moveTo(wrappedX, y - s)
          ctx.lineTo(wrappedX + s * 0.32, y - s * 0.32)
          ctx.lineTo(wrappedX + s, y)
          ctx.lineTo(wrappedX + s * 0.32, y + s * 0.32)
          ctx.lineTo(wrappedX, y + s)
          ctx.lineTo(wrappedX - s * 0.32, y + s * 0.32)
          ctx.lineTo(wrappedX - s, y)
          ctx.lineTo(wrappedX - s * 0.32, y - s * 0.32)
          ctx.closePath()
          ctx.fill()
        } else if (motif === 'heart') {
          // Rounded heart silhouette.
          ctx.save()
          ctx.translate(wrappedX, y)
          ctx.rotate(Math.sin(time * 0.9 + p.phase) * 0.22)
          ctx.beginPath()
          ctx.moveTo(0, s * 0.85)
          ctx.bezierCurveTo(-s * 1.45, -s * 0.15, -s * 0.65, -s * 1.15, 0, -s * 0.35)
          ctx.bezierCurveTo(s * 0.65, -s * 1.15, s * 1.45, -s * 0.15, 0, s * 0.85)
          ctx.fill()
          ctx.restore()
        } else if (motif === 'bloom') {
          // Five-petal blossom with a soft centre.
          ctx.save()
          ctx.translate(wrappedX, y)
          ctx.rotate(p.phase + time * p.spin * 0.45)
          const petal = s * 0.62
          for (let i = 0; i < 5; i += 1) {
            const angle = (i / 5) * Math.PI * 2
            ctx.beginPath()
            ctx.arc(Math.cos(angle) * petal, Math.sin(angle) * petal, petal * 0.72, 0, Math.PI * 2)
            ctx.fill()
          }
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${Math.min(1, p.alpha + 0.25).toFixed(3)})`
          ctx.beginPath()
          ctx.arc(0, 0, petal * 0.42, 0, Math.PI * 2)
          ctx.fill()
          ctx.restore()
        } else if (motif === 'spooky') {
          // Fluttering bat silhouette.
          ctx.save()
          ctx.translate(wrappedX, y)
          ctx.rotate(p.phase)
          const flap = 0.7 + Math.sin(time * 6.2 + p.phase) * 0.3
          ctx.scale(1, flap)
          ctx.beginPath()
          ctx.moveTo(0, s * 0.35)
          ctx.quadraticCurveTo(-s * 0.55, -s * 1.1, -s * 1.9, -s * 0.55)
          ctx.quadraticCurveTo(-s * 1.15, -s * 0.15, -s * 1.35, s * 0.5)
          ctx.quadraticCurveTo(-s * 0.72, s * 0.08, -s * 0.38, s * 0.58)
          ctx.quadraticCurveTo(-s * 0.16, s * 0.22, 0, s * 0.42)
          ctx.quadraticCurveTo(s * 0.16, s * 0.22, s * 0.38, s * 0.58)
          ctx.quadraticCurveTo(s * 0.72, s * 0.08, s * 1.35, s * 0.5)
          ctx.quadraticCurveTo(s * 1.15, -s * 0.15, s * 1.9, -s * 0.55)
          ctx.quadraticCurveTo(s * 0.55, -s * 1.1, 0, s * 0.35)
          ctx.fill()
          ctx.restore()
        } else if (motif === 'petal' || motif === 'leaf') {
          ctx.save()
          ctx.translate(wrappedX, y)
          ctx.rotate(p.phase + time * p.spin)
          ctx.beginPath()
          ctx.ellipse(0, 0, p.r * 1.9, p.r * (motif === 'petal' ? 1.1 : 0.72), 0, 0, Math.PI * 2)
          ctx.fill()
          ctx.restore()
        } else if (motif === 'snow') {
          // Soft snowflake: a glowing core with six short arms on the larger flakes.
          ctx.beginPath()
          ctx.arc(wrappedX, y, p.r, 0, Math.PI * 2)
          ctx.fill()
          if (p.r > 1.35) {
            ctx.save()
            ctx.translate(wrappedX, y)
            ctx.rotate(p.phase + time * p.spin * 0.4)
            ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(p.alpha * 0.75).toFixed(3)})`
            ctx.lineWidth = Math.max(0.5, p.r * 0.28)
            ctx.lineCap = 'round'
            const arm = p.r * 1.9
            ctx.beginPath()
            for (let i = 0; i < 3; i += 1) {
              const angle = (i / 3) * Math.PI
              ctx.moveTo(Math.cos(angle) * arm, Math.sin(angle) * arm)
              ctx.lineTo(-Math.cos(angle) * arm, -Math.sin(angle) * arm)
            }
            ctx.stroke()
            ctx.restore()
          }
        } else {
          // Warm rays and bokeh: soft round particles.
          ctx.beginPath()
          ctx.arc(wrappedX, y, p.r, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }

    const step = () => {
      const dt = last === 0 ? 0.033 : Math.min(0.1, (performance.now() - last) / 1000)
      last = performance.now()
      time += dt
      const breeze = Math.sin(time * 0.27) * 0.55 + Math.sin(time * 0.11 + 1.3) * 0.45
      for (const p of particles) {
        const dy = p.speed * dt * (0.7 + p.r * 0.25)
        p.y += rises ? -dy : dy
        p.x +=
          breeze * 0.004 * dt +
          Math.sin(time * 0.8 + p.phase) * p.sway * dt * 0.6 +
          (motif === 'spooky' ? Math.sin(time * 3.1 + p.phase) * 0.012 * dt : 0)
        if (p.y > 1.02) p.y = -0.02
        if (p.y < -0.02) p.y = 1.02
        if (p.x > 1.02) p.x -= 1.04
        else if (p.x < -0.02) p.x += 1.04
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
  }, [active, motif])

  if (!active) return null

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-seasonal-snow
      data-seasonal-motif={motif}
      className="pointer-events-none fixed inset-0 z-[55] h-full w-full"
    />
  )
}
