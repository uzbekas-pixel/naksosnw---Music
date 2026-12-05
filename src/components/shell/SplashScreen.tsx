import { useEffect, useState } from 'react'

/**
 * Branded launch overlay. It shows for a beat while the stores rehydrate and the library loads,
 * then fades out with a subtle scale — kept short enough that launch never feels blocked. The
 * equalizer pulses in the live accent colour (the `--color-accent` token, set before first paint),
 * `prefers-reduced-motion` drops the motion, and the surface is a fixed deep dark so it is seamless
 * regardless of the active theme.
 */

/** Fully visible before the fade begins. HOLD + FADE stay within ~800ms so launch never stalls. */
const HOLD_MS = 480
/** The opacity + scale fade-out; the overlay unmounts immediately afterwards. */
const FADE_MS = 300

/** Bar heights (px) — an asymmetric waveform, not a flat row. */
const BARS = [12, 26, 38, 20, 30, 14]

type Phase = 'shown' | 'closing' | 'gone'

export function SplashScreen() {
  const [phase, setPhase] = useState<Phase>('shown')

  useEffect(() => {
    const hold = window.setTimeout(() => setPhase('closing'), HOLD_MS)
    return () => window.clearTimeout(hold)
  }, [])

  useEffect(() => {
    if (phase !== 'closing') return
    const done = window.setTimeout(() => setPhase('gone'), FADE_MS)
    return () => window.clearTimeout(done)
  }, [phase])

  if (phase === 'gone') return null

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 z-[100] grid place-items-center bg-[#09090b] transition-[opacity,transform] duration-300 ease-out motion-reduce:transition-none ${
        phase === 'closing' ? 'scale-[1.04] opacity-0' : 'scale-100 opacity-100'
      }`}
    >
      <div className="flex flex-col items-center">
        {/* Minimal equalizer: bars stretch from the centre in the active accent colour. */}
        <div className="flex h-10 items-center gap-1.5">
          {BARS.map((height, i) => (
            <span
              key={i}
              className="w-1 animate-eq rounded-full bg-[var(--color-accent)] motion-reduce:animate-none"
              style={{ height, animationDelay: `${i * 110}ms` }}
            />
          ))}
        </div>
        <p className="mt-5 font-mono text-xs font-medium uppercase tracking-[0.34em] text-white/85">NAKSOSNW</p>
      </div>
    </div>
  )
}
