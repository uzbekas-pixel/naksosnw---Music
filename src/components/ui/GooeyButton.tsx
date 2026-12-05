import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'

/** Fine-pointer query: hover-capable devices with a precise cursor (desktop). Touch is excluded. */
const FINE_POINTER = '(hover: hover) and (pointer: fine)'
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

/**
 * Alpha-threshold matrix for the gooey filter. RGB is passed through untouched; alpha is remapped so
 * anything past ~0.39 opacity becomes fully solid, fusing the blurred shapes into one liquid body.
 */
const GOO_MATRIX = '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7'

interface GooeyButtonProps {
  children: ReactNode
  /** Extra classes for the wrapper (e.g. `shrink-0` inside a flex row). */
  className?: string
}

/**
 * Wraps a primary action button in a desktop-only "liquid ink" magnetic effect. An SVG
 * `feGaussianBlur` + `feColorMatrix` goo filter fuses the button's own silhouette with a small
 * satellite blob that elastically trails the pointer as it crosses the button, then snaps back home
 * when the cursor leaves. The wrapped button paints unfiltered on top, so its icon and label stay
 * crisp, and the blob picks up the live accent colour straight from `--color-accent`.
 *
 * The whole layer is inert on touch (`display: none` under the media query) and when the user
 * prefers reduced motion, so mobile scrolling is never affected.
 */
export function GooeyButton({ children, className = '' }: GooeyButtonProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const satelliteRef = useRef<SVGCircleElement>(null)
  const filterId = `gooey-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  const [box, setBox] = useState({ w: 0, h: 0 })
  const [enabled, setEnabled] = useState(false)

  // Track the wrapped button's size so the core blob matches its silhouette exactly.
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const measure = () => setBox({ w: el.offsetWidth, h: el.offsetHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Engage only on fine pointers; a touch device — or reduced motion — keeps the layer dormant.
  useEffect(() => {
    const pointer = window.matchMedia(FINE_POINTER)
    const motion = window.matchMedia(REDUCED_MOTION)
    const sync = () => setEnabled(pointer.matches && !motion.matches)
    sync()
    pointer.addEventListener('change', sync)
    motion.addEventListener('change', sync)
    return () => {
      pointer.removeEventListener('change', sync)
      motion.removeEventListener('change', sync)
    }
  }, [])

  const { w, h } = box
  const baseR = Math.min(w, h) / 2
  const blur = Math.max(4, baseR * 0.32)
  const satR = Math.max(3, baseR * 0.44)

  useEffect(() => {
    const root = rootRef.current
    const satellite = satelliteRef.current
    if (!enabled || !root || !satellite || baseR <= 0) return

    const cx = w / 2
    const cy = h / 2
    const maxTravel = baseR * 2.05
    // Spring state: current offset, velocity, and the target the pointer pulls toward.
    const spring = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, engaged: false, raf: 0 }

    const paint = () => {
      satellite.setAttribute('cx', `${(cx + spring.x).toFixed(2)}`)
      satellite.setAttribute('cy', `${(cy + spring.y).toFixed(2)}`)
    }

    const tick = () => {
      spring.vx = (spring.vx + (spring.tx - spring.x) * 0.24) * 0.68
      spring.vy = (spring.vy + (spring.ty - spring.y) * 0.24) * 0.68
      spring.x += spring.vx
      spring.y += spring.vy
      paint()
      const settled =
        Math.abs(spring.tx - spring.x) < 0.2 &&
        Math.abs(spring.ty - spring.y) < 0.2 &&
        Math.abs(spring.vx) < 0.2 &&
        Math.abs(spring.vy) < 0.2
      if (settled) {
        spring.x = spring.tx
        spring.y = spring.ty
        spring.vx = 0
        spring.vy = 0
        paint()
        // Once the blob is home and the pointer has left, fade the layer back out.
        if (!spring.engaged) root.classList.remove('is-hot')
        spring.raf = 0
        return
      }
      spring.raf = requestAnimationFrame(tick)
    }

    const wake = () => {
      if (!spring.raf) spring.raf = requestAnimationFrame(tick)
    }

    const onEnter = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      spring.engaged = true
      spring.x = 0
      spring.y = 0
      spring.vx = 0
      spring.vy = 0
      spring.tx = 0
      spring.ty = 0
      paint()
      root.classList.add('is-hot')
    }

    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      const rect = root.getBoundingClientRect()
      let dx = event.clientX - (rect.left + cx)
      let dy = event.clientY - (rect.top + cy)
      const distance = Math.hypot(dx, dy)
      if (distance > maxTravel) {
        const k = maxTravel / distance
        dx *= k
        dy *= k
      }
      spring.tx = dx
      spring.ty = dy
      wake()
    }

    const onLeave = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      spring.engaged = false
      spring.tx = 0
      spring.ty = 0
      wake()
    }

    root.addEventListener('pointerenter', onEnter)
    root.addEventListener('pointermove', onMove)
    root.addEventListener('pointerleave', onLeave)
    return () => {
      root.removeEventListener('pointerenter', onEnter)
      root.removeEventListener('pointermove', onMove)
      root.removeEventListener('pointerleave', onLeave)
      if (spring.raf) cancelAnimationFrame(spring.raf)
      root.classList.remove('is-hot')
    }
  }, [enabled, w, h, baseR])

  return (
    <div ref={rootRef} className={`gooey-magnet ${className}`}>
      <div className="gooey-magnet__goo" aria-hidden="true">
        <svg className="gooey-magnet__canvas" width={w} height={h}>
          <defs>
            <filter
              id={filterId}
              x="-100%"
              y="-100%"
              width="300%"
              height="300%"
              colorInterpolationFilters="sRGB"
            >
              <feGaussianBlur in="SourceGraphic" stdDeviation={blur} result="blur" />
              <feColorMatrix in="blur" type="matrix" values={GOO_MATRIX} result="goo" />
            </filter>
          </defs>
          <g filter={`url(#${filterId})`}>
            <circle className="gooey-magnet__core" cx={w / 2} cy={h / 2} r={baseR} />
            <circle ref={satelliteRef} className="gooey-magnet__satellite" cx={w / 2} cy={h / 2} r={satR} />
          </g>
        </svg>
      </div>
      <div className="gooey-magnet__content">{children}</div>
    </div>
  )
}
