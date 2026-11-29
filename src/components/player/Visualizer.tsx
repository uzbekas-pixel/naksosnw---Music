import { useEffect, useMemo, useRef, useState } from 'react'
import { ensureGraph, hasAnalyser, readLevels } from '@/audio/graph'
import { useT } from '@/lib/i18n'
import { useLibrary } from '@/store/library'

const BAR_W = 2
const GAP = 2
const HEIGHT = 14
const ACCENT = '#FFB020'

interface Props {
  bars?: number
  active?: boolean
}

/** Thin amber bars. Real FFT data where safe, a CSS animation everywhere else. */
export function Visualizer({ bars = 5, active = true }: Props) {
  const t = useT()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const tracks = useLibrary((s) => s.tracks)
  const allSameOrigin = useMemo(
    () => tracks.every((track) => new URL(track.src, location.href).origin === location.origin),
    [tracks],
  )
  const [real, setReal] = useState(false)
  const width = bars * BAR_W + (bars - 1) * GAP

  useEffect(() => {
    if (!active) return
    let cancelled = false
    void ensureGraph(allSameOrigin).then(() => {
      if (!cancelled) setReal(hasAnalyser())
    })
    return () => {
      cancelled = true
    }
  }, [active, allSameOrigin])

  useEffect(() => {
    if (!real || !active) return
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(HEIGHT * dpr)
    ctx.scale(dpr, dpr)

    const levels = new Array<number>(bars).fill(0)
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0

    const draw = () => {
      readLevels(levels)
      ctx.clearRect(0, 0, width, HEIGHT)
      ctx.fillStyle = ACCENT
      for (let i = 0; i < bars; i++) {
        const h = Math.max(2, Math.round(levels[i] * HEIGHT))
        ctx.fillRect(i * (BAR_W + GAP), HEIGHT - h, BAR_W, h)
      }
      if (!reduceMotion) raf = requestAnimationFrame(draw) // the browser pauses rAF in hidden tabs
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [real, active, bars, width])

  if (real) {
    return <canvas ref={canvasRef} aria-label={t('nowPlaying.playing')} style={{ width, height: HEIGHT }} />
  }

  // Fallback (mobile, cross-origin audio, or analyser unavailable): decorative CSS bars.
  return (
    <span aria-label={t('nowPlaying.playing')} className="flex items-end" style={{ height: HEIGHT, gap: GAP }}>
      {Array.from({ length: bars }, (_, i) => (
        <span
          key={i}
          className="h-full origin-bottom animate-eq bg-accent motion-reduce:animate-none"
          style={{ width: BAR_W, animationDelay: `${i * 0.18}s` }}
        />
      ))}
    </span>
  )
}