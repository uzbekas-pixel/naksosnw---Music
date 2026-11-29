import { useEffect, useRef, useState } from 'react'
import { readLevels } from '@/audio/graph'
import { extractPalette } from '@/lib/dominantColors'
import { useSettings } from '@/store/settings'

function radial(color: string): string {
  return `radial-gradient(circle at center, ${color} 0%, transparent 62%)`
}

/**
 * A slow-pulsing mesh gradient built from the active track's dominant cover colors, with the chosen
 * accent always present as the middle highlight. Sits behind the full-screen player and, where an
 * analyser is available, breathes gently with the audio level.
 */
export function MeshAura({ src, active }: { src?: string; active: boolean }) {
  const accent = useSettings((s) => s.accent)
  const [palette, setPalette] = useState<{ src: string; colors: string[] } | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  // Cover colors when they are known, always with the accent as the middle highlight; else accent-only.
  const colors =
    src && palette?.src === src
      ? [palette.colors[0] ?? accent, accent, palette.colors[2] ?? palette.colors[1] ?? accent]
      : [accent, accent, accent]

  useEffect(() => {
    if (!src) return
    let alive = true
    void extractPalette(src).then((extracted) => {
      if (alive && extracted.length > 0) setPalette({ src, colors: extracted })
    })
    return () => {
      alive = false
    }
  }, [src])

  // Gently react to the audio level; only a CSS variable changes, so nothing reflows.
  useEffect(() => {
    if (!active) return
    const node = ref.current
    if (!node) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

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
      <div className="aura-blob aura-blob-2" style={{ background: radial(colors[1] ?? colors[0]) }} />
      <div className="aura-blob aura-blob-3" style={{ background: radial(colors[2] ?? colors[0]) }} />
    </div>
  )
}
