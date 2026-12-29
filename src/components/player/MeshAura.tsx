import { useEffect, useRef } from 'react'
import { readLevels } from '@/audio/graph'
import { useArtworkPalette } from '@/hooks/useArtworkPalette'
import { useSettings } from '@/store/settings'

function radial(color: string): string {
  return `radial-gradient(circle at center, ${color} 0%, transparent 62%)`
}

/**
 * A slow-pulsing mesh gradient built from the active track's dominant cover colors. Sits behind
 * the full-screen player and the home page, and where an analyser is available, breathes gently
 * with the audio level. When the cover palette cannot be read, a deterministic palette seeded by
 * the track keeps the tint specific to the current track instead of a static accent.
 */
export function MeshAura({ src, seed = '', active }: { src?: string; seed?: string; active: boolean }) {
  const accent = useSettings((s) => s.accent)
  const palette = useArtworkPalette(src, seed, accent)
  const colors = [
    palette[0] ?? accent,
    palette[1] ?? accent,
    palette[2] ?? palette[1] ?? accent,
  ]
  const ref = useRef<HTMLDivElement>(null)

  // Gently react to the audio level; only a CSS variable changes, so nothing reflows.
  useEffect(() => {
    if (!active) return
    const node = ref.current
    if (!node) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // Phones keep the aura as a static gradient; the per-frame audio loop is skipped.
    if (window.matchMedia('(max-width: 767px)').matches) return

    const levels = [0, 0, 0, 0]
    let smoothed = 0
    let frame = 0
    let raf = 0

    const loop = () => {
      if (readLevels(levels)) {
        const avg = (levels[0] + levels[1] + levels[2] + levels[3]) / 4
        smoothed = smoothed * 0.88 + avg * 0.12
        if (frame % 5 === 0) node.style.setProperty('--aura-level', smoothed.toFixed(3))
      }
      frame++
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      node.style.removeProperty('--aura-level')
    }
  }, [active])

  return (
    <div ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="aura-blob aura-blob-1" style={{ background: radial(colors[0]) }} />
      <div className="aura-blob aura-blob-2" style={{ background: radial(colors[1]) }} />
      <div className="aura-blob aura-blob-3" style={{ background: radial(colors[2]) }} />
    </div>
  )
}
