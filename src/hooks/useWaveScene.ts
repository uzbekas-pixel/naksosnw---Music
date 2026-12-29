import { useEffect, useRef } from 'react'
import { audioGraphAllowed, readLevels } from '@/audio/graph'

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value)
const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value)

/**
 * Drives the Smart Wave hero light scene.
 *
 * When the Web Audio graph is available and a wave is playing, the hook reads live bass / mid /
 * treble levels every frame. On mobile, cross-origin or YouTube streams (where no analyser exists)
 * it falls back to a smooth synthesized rhythm, and while idle or paused it settles into a slow
 * breath. All values are damped, then written as CSS custom properties on the hero node, so the
 * plumes and light rays react without any React re-render. With `prefers-reduced-motion` the loop
 * stops and the scene holds a calm static frame.
 */
export function useWaveScene(active: boolean, baseHue?: number | null) {
  const ref = useRef<HTMLElement>(null)
  const activeRef = useRef(active)
  const baseHueRef = useRef(typeof baseHue === 'number' ? baseHue : 196)

  useEffect(() => {
    activeRef.current = active
  }, [active])

  useEffect(() => {
    baseHueRef.current = typeof baseHue === 'number' ? baseHue : 196
  }, [baseHue])

  useEffect(() => {
    const node = ref.current
    if (!node) return
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    // Phones render the hero as a calm static light frame: no per-frame CSS variable writes that
    // would re-composite large blurred gradients while scrolling the Home view.
    const compactQuery = window.matchMedia('(max-width: 767px)')
    // Library access rules do not change while the hero is mounted; check once.
    const graphAllowed = audioGraphAllowed()
    const levels = [0, 0, 0, 0]

    let raf = 0
    let lastTime = 0
    let phase = 0
    let huePhase = 0
    let bass = 0.12
    let mid = 0.1
    let treble = 0.08
    let energy = 0.16
    let hue = baseHueRef.current
    let stretch = 1.02

    const write = () => {
      node.style.setProperty('--wave-bass', bass.toFixed(3))
      node.style.setProperty('--wave-mid', mid.toFixed(3))
      node.style.setProperty('--wave-treble', treble.toFixed(3))
      node.style.setProperty('--wave-energy', energy.toFixed(3))
      node.style.setProperty('--wave-hue', hue.toFixed(1))
      node.style.setProperty('--wave-stretch', stretch.toFixed(3))
    }

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      if (lastTime === 0) lastTime = now
      const elapsed = now - lastTime
      if (elapsed < 33) return // ~30 fps keeps the scene smooth and cheap
      const dt = Math.min(0.1, elapsed / 1000)
      lastTime = now
      phase += dt

      const isActive = activeRef.current
      const live = isActive && graphAllowed && readLevels(levels)
      let targetBass: number
      let targetMid: number
      let targetTreble: number
      let targetEnergy: number

      if (live) {
        targetBass = clamp01((levels[0] * 0.65 + levels[1] * 0.35) * 1.2)
        targetMid = clamp01(levels[2] * 1.1)
        targetTreble = clamp01(levels[3] * 1.2)
        targetEnergy = clamp01(targetBass * 0.5 + targetMid * 0.32 + targetTreble * 0.18)
      } else if (isActive) {
        // No analyser (mobile, cross-origin or YouTube stream): a smooth synthesized pulse.
        const beat = Math.pow(0.5 + 0.5 * Math.sin(phase * 2.2), 2)
        const swell = 0.5 + 0.5 * Math.sin(phase * 0.7 + 1.1)
        targetBass = 0.34 + beat * 0.4
        targetMid = 0.3 + swell * 0.34
        targetTreble = 0.2 + Math.abs(Math.sin(phase * 3.1)) * 0.28
        targetEnergy = 0.36 + beat * 0.3 + swell * 0.14
      } else {
        // Idle or paused: a slow breath, no beat.
        const breath = 0.5 + 0.5 * Math.sin(phase * 0.55)
        targetBass = 0.1 + breath * 0.08
        targetMid = 0.09 + breath * 0.07
        targetTreble = 0.07 + breath * 0.05
        targetEnergy = 0.12 + breath * 0.1
      }

      // Damping: fast enough to follow beats, slow enough to never jitter or flash.
      const levelRate = live ? 9 : 3.2
      const levelEase = 1 - Math.exp(-dt * levelRate)
      bass += (targetBass - bass) * levelEase
      mid += (targetMid - mid) * levelEase
      treble += (targetTreble - treble) * levelEase
      energy += (targetEnergy - energy) * (1 - Math.exp(-dt * (live ? 7 : 2.4)))

      // Hue drifts around the current cover's dominant hue, so the light scene matches the artwork
      // instead of a fixed teal band; energy speeds the drift up a little.
      huePhase += dt * (0.16 + energy * 0.24)
      const base = baseHueRef.current
      hue = base - 26 + 38 * Math.sin(huePhase) + 16 * Math.sin(huePhase * 0.47 + 0.8) + bass * 10

      // Rays stretch with bass and mid energy; treble adds gentle shimmer to the plumes.
      const targetStretch = isActive ? 0.86 + bass * 0.55 + mid * 0.35 + energy * 0.22 : 0.88 + energy * 0.3
      stretch += (clamp(targetStretch, 0.85, 1.7) - stretch) * (1 - Math.exp(-dt * 5))

      write()
    }

    const stop = () => {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      lastTime = 0
    }

    const start = () => {
      if (!raf) raf = requestAnimationFrame(frame)
    }

    const applyMotionPreference = () => {
      if (motionQuery.matches || compactQuery.matches) {
        stop()
        // Hold a calm, clean frame; CSS also turns every continuous animation off on phones.
        bass = 0.12
        mid = 0.1
        treble = 0.08
        energy = 0.16
        hue = baseHueRef.current
        stretch = 1.02
        write()
      } else {
        start()
      }
    }

    applyMotionPreference()
    motionQuery.addEventListener('change', applyMotionPreference)
    compactQuery.addEventListener('change', applyMotionPreference)
    return () => {
      stop()
      motionQuery.removeEventListener('change', applyMotionPreference)
      compactQuery.removeEventListener('change', applyMotionPreference)
    }
  }, [baseHue])

  return ref
}
