import { useCallback, useEffect, useRef, useState, type CSSProperties, type Ref } from 'react'
import { useT } from '@/lib/i18n'
import { useSettings } from '@/store/settings'

/**
 * 3D cartoon story splash. One opaque overlay plays the story while app and auth state get ready:
 *   walk   - a boy with headphones walks in, listening;
 *   check  - the song stops and he looks down at his phone;
 *   sad    - the subscription has ended: he shrinks, slumps and sighs;
 *   friend - his friend walks in beside him holding out a phone; sadness turns to curiosity;
 *   show   - the friend tilts the phone to him, the new app wakes up, the boy cheers;
 *   focus  - the phone turns flat to the camera;
 *   zoom   - the phone screen grows into the whole viewport, then the splash fades into the app.
 *
 * The phone is a child of the friend, so it can never drift away from his hand. The stage is drawn
 * in one unit (--u), so phone and desktop share the same proportions. For the zoom, the camera
 * pushes the scene towards the phone while a full-resolution screen copy grows from the same spot.
 *
 * Playback is one sequential state machine with one timer: a beat starts its clock only after it
 * has rendered, so a busy start-up can delay the story but never skip a beat. A hidden tab pauses
 * it. Render this component once, in a stable place, and pass `hold`: unmounting it ends the story.
 */

type Beat = 'walk' | 'check' | 'sad' | 'friend' | 'show' | 'focus' | 'zoom'
type Phase = 'shown' | 'closing' | 'gone'

/** Every beat in order with its full duration (ms). Edit here to change the pacing. */
const STORY: readonly (readonly [Beat, number])[] = [
  ['walk', 1700],
  ['check', 700],
  ['sad', 1500],
  ['friend', 1400],
  ['show', 2200],
  ['focus', 600],
  ['zoom', 1300], // 950ms camera push, then a short hold on the brand
]
const REDUCED_HOLD_MS = 320
/** Keep in step with the `duration-[350ms]` class on the overlay. */
const FADE_MS = 350
/** How long a finished story waits for `hold` to clear before closing anyway. */
const HOLD_LIMIT_MS = 8000
const BRAND = 'NAKSOSNW'

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/** Logo and wordmark, sized in `em` so the phone and full-screen copies match exactly. */
function BrandMark({ brandRef, className }: { brandRef: Ref<HTMLSpanElement>; className: string }) {
  return (
    <span ref={brandRef} className={`sp-brand ${className}`}>
      <span className="sp-brand-logo">
        <span className="sp-brand-bar" />
        <span className="sp-brand-bar" />
        <span className="sp-brand-bar" />
        <span className="sp-brand-bar" />
      </span>
      <span className="sp-brand-name">{BRAND}</span>
    </span>
  )
}

/** First boy: headphones, his own phone, and four expressions. */
function ListenerFigure() {
  return (
    <svg viewBox="0 0 170 230" className="h-full w-full overflow-visible" fill="none" aria-hidden="true">
      <g className="sp-leg sp-leg-l sp-listener-leg-l">
        <path d="M64 186l-5 32" className="sp-pants-line" strokeLinecap="round" />
        <ellipse cx="56" cy="222" rx="12" ry="6" className="sp-shoe" />
      </g>
      <g className="sp-leg sp-leg-r sp-listener-leg-r">
        <path d="M106 186l5 32" className="sp-pants-line" strokeLinecap="round" />
        <ellipse cx="114" cy="222" rx="12" ry="6" className="sp-shoe" />
      </g>

      <g className="sp-arm-l">
        <path d="M44 148c-9 12-12 28-7 46" className="sp-limb" strokeLinecap="round" />
        <circle cx="37" cy="194" r="8" className="sp-skin" />
      </g>

      <path d="M28 196v-50c0-26 24-44 57-44s57 18 57 44v50Z" className="sp-shirt" />
      <path d="M48 136c10-13 25-20 41-21" className="sp-shirt-shine" strokeLinecap="round" />
      <path d="M85 108v88" className="sp-seam" />

      {/* right arm hanging while walking and cheering */}
      <g className="sp-arm-r">
        <path d="M126 148c9 12 12 28 7 46" className="sp-limb" strokeLinecap="round" />
        <rect x="126" y="184" width="16" height="27" rx="4" className="sp-mini-phone" />
        <rect x="128.5" y="187" width="11" height="20" rx="2" className="sp-mini-screen" />
        <circle cx="133" cy="194" r="8" className="sp-skin" />
      </g>

      <rect x="75" y="98" width="20" height="24" rx="9" className="sp-skin-shade" />

      <g className="sp-listener-head">
        <circle cx="85" cy="70" r="37" className="sp-skin" />
        <ellipse cx="62" cy="84" rx="6.5" ry="4" className="sp-blush" />
        <ellipse cx="108" cy="84" rx="6.5" ry="4" className="sp-blush" />
        <path
          d="M48 66c1-23 17-39 37-39 21 0 37 16 38 39-8-12-19-18-32-19-6 5-14 8-24 9-8 1-14 4-19 10Z"
          className="sp-hair"
        />
        <path d="M72 40c10-6 22-7 33-3" className="sp-hair-shine" strokeLinecap="round" />
        <path d="M42 66c0-27 19-47 43-47s43 20 43 47" className="sp-line" strokeWidth="7" strokeLinecap="round" />
        <rect x="31" y="55" width="19" height="33" rx="9.5" className="sp-shirt" />
        <rect x="120" y="55" width="19" height="33" rx="9.5" className="sp-shirt" />
        <rect x="37" y="62" width="7" height="18" rx="3.5" className="sp-shirt2" />
        <rect x="126" y="62" width="7" height="18" rx="3.5" className="sp-shirt2" />

        <g className="sp-face sp-face-neutral">
          <path d="M66 72q6 5 12 0M92 72q6 5 12 0" className="sp-line" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M77 88q8 5 16 0" className="sp-line" strokeWidth="3.2" strokeLinecap="round" />
        </g>
        <g className="sp-face sp-face-look">
          <circle cx="74" cy="80" r="3.8" className="sp-ink" />
          <circle cx="96" cy="80" r="3.8" className="sp-ink" />
          <path d="M79 93h12" className="sp-line" strokeWidth="3.2" strokeLinecap="round" />
        </g>
        <g className="sp-face sp-face-sad">
          <path d="M64 68l13-6M106 68l-13-6" className="sp-line" strokeWidth="3.2" strokeLinecap="round" />
          <circle cx="74" cy="78" r="3.8" className="sp-ink" />
          <circle cx="96" cy="78" r="3.8" className="sp-ink" />
          <path d="M77 95q8-8 16 0" className="sp-line" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M65 84c3.6 5.6 3.6 10 0 14.6-3.6-4.6-3.6-9 0-14.6Z" className="sp-tear" />
        </g>
        <g className="sp-face sp-face-curious">
          <path d="M66 61q7-6 13-1M92 64q6-3 13 0" className="sp-line" strokeWidth="3.2" strokeLinecap="round" />
          <circle cx="76" cy="74" r="4.4" className="sp-ink" />
          <circle cx="98" cy="74" r="4.4" className="sp-ink" />
          <ellipse cx="86" cy="91" rx="4.5" ry="5.5" className="sp-ink" />
        </g>
        <g className="sp-face sp-face-happy">
          <path d="M66 62q7-6 13-1M92 61q6-5 13 1" className="sp-line" strokeWidth="3.2" strokeLinecap="round" />
          <circle cx="74" cy="74" r="5" className="sp-ink" />
          <circle cx="96" cy="74" r="5" className="sp-ink" />
          <circle cx="75.8" cy="72" r="1.7" className="sp-spark" />
          <circle cx="97.8" cy="72" r="1.7" className="sp-spark" />
          <path d="M73 86q12 18 24 0Z" className="sp-ink" />
        </g>
      </g>

      {/* right arm holding the phone up while he looks down at it */}
      <g className="sp-arm-hold">
        <path d="M126 148c15 15 8 34-20 28" className="sp-limb" strokeLinecap="round" />
        <rect x="88" y="149" width="20" height="33" rx="5" className="sp-mini-phone" />
        <rect x="91" y="153" width="14" height="24" rx="2" className="sp-mini-screen" />
        <circle cx="106" cy="176" r="8" className="sp-skin" />
      </g>

      <g className="sp-sigh">
        <circle cx="44" cy="100" r="7" className="sp-sigh-dot" />
        <circle cx="31" cy="92" r="4.8" className="sp-sigh-dot" />
        <circle cx="21" cy="84" r="3" className="sp-sigh-dot" />
      </g>
    </svg>
  )
}

/** Second boy: bun hair, glasses, bag, an arm reaching to the phone. */
function FriendFigure() {
  return (
    <svg viewBox="0 0 194 230" className="h-full w-full overflow-visible" fill="none" aria-hidden="true">
      <g transform="translate(-30 0)">
      <g className="sp-leg sp-friend-leg-l">
        <path d="M126 188l-5 30" className="sp-pants-line" strokeLinecap="round" />
        <ellipse cx="118" cy="222" rx="12" ry="6" className="sp-shoe" />
      </g>
      <g className="sp-leg sp-friend-leg-r">
        <path d="M168 188l5 30" className="sp-pants-line" strokeLinecap="round" />
        <ellipse cx="176" cy="222" rx="12" ry="6" className="sp-shoe" />
      </g>

      <g className="sp-friend-wave">
        <path d="M180 148c15-14 26-31 30-48" className="sp-limb2" strokeLinecap="round" />
        <circle cx="212" cy="93" r="10" className="sp-skin" />
      </g>

      <path d="M96 196v-50c0-26 23-44 55-44 31 0 54 18 54 44v50Z" className="sp-shirt2" />
      <path d="M114 136c10-12 24-18 39-19" className="sp-shirt2-shine" strokeLinecap="round" />
      <path d="M146 108l26 64" className="sp-bag-strap" strokeLinecap="round" />
      <rect x="160" y="160" width="34" height="26" rx="8" className="sp-bag" />
      <rect x="170" y="168" width="14" height="4" rx="2" className="sp-shirt2" />

      <rect x="142" y="98" width="20" height="24" rx="9" className="sp-skin-shade" />
      <circle cx="152" cy="70" r="37" className="sp-skin" />
      <ellipse cx="129" cy="84" rx="6.5" ry="4" className="sp-blush" />
      <ellipse cx="175" cy="84" rx="6.5" ry="4" className="sp-blush" />
      <path
        d="M115 66c1-23 17-39 37-39 21 0 37 16 38 39-8-13-21-19-36-19-14 0-28 5-39 19Z"
        className="sp-hair"
      />
      <circle cx="182" cy="28" r="13" className="sp-hair" />
      <path d="M176 24c4-3 9-3 12 0" className="sp-hair-shine" strokeLinecap="round" />
      <circle cx="139" cy="74" r="12" className="sp-glass" />
      <circle cx="165" cy="74" r="12" className="sp-glass" />
      <path d="M151 73h3M127 71l-8-4M177 71l7-4" className="sp-glass-line" strokeLinecap="round" />
      <circle cx="139" cy="75" r="4.2" className="sp-ink" />
      <circle cx="165" cy="75" r="4.2" className="sp-ink" />
      <path d="M140 90q12 11 24 0" className="sp-line" strokeWidth="3.2" strokeLinecap="round" />

      <g className="sp-friend-arm">
        <path d="M116 148 56 118" className="sp-limb2" strokeLinecap="round" />
        <circle cx="46" cy="113" r="11" className="sp-skin" />
      </g>
      <path d="M208 52l4 9.5 9.5 4-9.5 4-4 9.5-4-9.5-9.5-4 9.5-4Z" className="sp-spark sp-friend-spark" />
      </g>
    </svg>
  )
}

/**
 * @param hold While true the overlay stays on the full-screen brand mark and waits for auth.
 * The wait is capped after the story ends, so a slow network cannot trap the user here.
 */
export function SplashScreen({ hold = false }: { hold?: boolean }) {
  const t = useT()
  const accent = useSettings((s) => s.accent)
  const [reduced, setReduced] = useState(prefersReducedMotion)
  const [step, setStep] = useState(0)
  const [phase, setPhase] = useState<Phase>('shown')
  const [settled, setSettled] = useState(false)
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden')
  const [zoomVars, setZoomVars] = useState<CSSProperties>()
  /** Time left in the current beat, kept only while it is paused. */
  const leftRef = useRef<number | null>(null)
  const beat = STORY[step][0]
  const rootRef = useRef<HTMLDivElement>(null)
  const screenRef = useRef<HTMLDivElement>(null)
  const phoneBrandRef = useRef<HTMLSpanElement>(null)
  const fullBrandRef = useRef<HTMLSpanElement>(null)

  /** Layout boxes ignore transforms, so a throttled tab that skips beats still measures correctly. */
  const measureZoom = useCallback((): CSSProperties | undefined => {
    const root = rootRef.current
    const screen = screenRef.current
    const from = phoneBrandRef.current
    const to = fullBrandRef.current
    if (!root?.offsetWidth || !screen?.offsetWidth || !from?.offsetWidth || !to?.offsetWidth) return undefined
    const centre = (element: HTMLElement) => {
      let x = element.offsetWidth / 2
      let y = element.offsetHeight / 2
      for (let node: Element | null = element; node instanceof HTMLElement && node !== root; node = node.offsetParent) {
        x += node.offsetLeft
        y += node.offsetTop
      }
      return { x, y }
    }
    const phone = centre(screen)
    const small = centre(from)
    const full = centre(to)
    const x = phone.x - root.offsetWidth / 2
    const y = phone.y - root.offsetHeight / 2
    const sx = screen.offsetWidth / root.offsetWidth
    const sy = screen.offsetHeight / root.offsetHeight
    const k = Math.min(1 / sx, 1 / sy)
    const radius = parseFloat(getComputedStyle(screen).borderTopLeftRadius) || 0
    return {
      '--surface-x': `${x}px`,
      '--surface-y': `${y}px`,
      '--surface-sx': sx,
      '--surface-sy': sy,
      '--surface-radius': `${radius / sx}px / ${radius / sy}px`,
      '--brand-x': `${small.x - full.x}px`,
      '--brand-y': `${small.y - full.y}px`,
      '--brand-scale': from.offsetWidth / to.offsetWidth,
      '--cam-x': `${-x * k}px`,
      '--cam-y': `${-y * k}px`,
      '--cam-k': k,
    } as CSSProperties
  }, [])

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => {
      if (media.matches) setReduced(true)
    }
    media.addEventListener?.('change', onChange)
    return () => media.removeEventListener?.('change', onChange)
  }, [])

  useEffect(() => {
    const onChange = () => setHidden(document.visibilityState === 'hidden')
    onChange()
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])

  // The only story clock: one timeout for the beat on screen.
  useEffect(() => {
    if (reduced || settled || hidden) return
    const duration = leftRef.current ?? STORY[step][1]
    const from = performance.now()
    let fired = false
    const timer = window.setTimeout(() => {
      fired = true
      const next = STORY[step + 1]
      if (!next) {
        setSettled(true)
        return
      }
      if (next[0] === 'zoom') setZoomVars(measureZoom())
      setStep(step + 1)
    }, duration)
    return () => {
      window.clearTimeout(timer)
      leftRef.current = fired ? null : Math.max(0, duration - (performance.now() - from))
    }
  }, [step, reduced, settled, hidden, measureZoom])

  // Reduced motion: a short static brand instead of the story.
  useEffect(() => {
    if (!reduced) return
    const timer = window.setTimeout(() => setSettled(true), REDUCED_HOLD_MS)
    return () => window.clearTimeout(timer)
  }, [reduced])

  // Close only after the story: at once if the app is ready, otherwise after a bounded wait.
  useEffect(() => {
    if (phase !== 'shown' || !settled) return
    const timer = window.setTimeout(() => setPhase('closing'), hold ? HOLD_LIMIT_MS : 0)
    return () => window.clearTimeout(timer)
  }, [phase, settled, hold])

  useEffect(() => {
    if (phase !== 'closing') return
    const timer = window.setTimeout(() => setPhase('gone'), FADE_MS)
    return () => window.clearTimeout(timer)
  }, [phase])

  if (phase === 'gone') return null

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      data-beat={beat}
      data-paused={hidden}
      style={{ ...zoomVars, '--color-accent': accent, backgroundColor: 'var(--color-canvas, #0E0E10)' } as CSSProperties}
      className={`splash-root pointer-events-none fixed inset-0 z-[100] overflow-hidden transition-opacity duration-[350ms] ease-out motion-reduce:transition-none ${
        phase === 'closing' ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {reduced ? (
        <div className="relative flex h-full flex-col items-center justify-center px-6">
          <p className="font-mono text-sm font-semibold uppercase tracking-[0.42em] text-fg">{BRAND}</p>
          <span className="mt-4 block h-[2px] w-16 rounded-full bg-accent/80" />
        </div>
      ) : (
        <>
          <div className="splash-world absolute inset-0 grid place-items-center">
            <div className="splash-stage">
            {/* Subscription-ended bubble. */}
            <div className="splash-cue splash-cue-end absolute inset-x-0 z-20 flex justify-center">
              <div className="splash-bubble flex max-w-[min(21rem,100%)] items-center gap-2.5 rounded-3xl border border-red-500/40 px-3.5 py-2.5 text-left">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-red-500/15">
                  <span className="h-[3px] w-3.5 rounded-full bg-red-500" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-semibold leading-snug text-fg">
                    {t('splash.subscriptionEnded')}
                  </span>
                  <span className="mt-1.5 block h-1.5 w-32 max-w-full overflow-hidden rounded-full bg-fg/10">
                    <span className="splash-cue-drain block h-full rounded-full bg-red-500" />
                  </span>
                </span>
              </div>
            </div>

              <span className="splash-floor" />
              <div className="splash-listener">
                <div className="splash-listener-figure">
                  <ListenerFigure />
                </div>
                  <span className="splash-note splash-note-1">♪</span>
                  <span className="splash-note splash-note-2">♫</span>
                  <span className="splash-note splash-note-3">♪</span>
                  <span className="splash-drop-note">♪</span>
                  <span className="splash-listener-pop">✦</span>
                </div>

              <div className="splash-friend">
                <div className="splash-phone">
                  <div ref={screenRef} className="splash-screen">
                    <div className="splash-app">
                      <div className="absolute inset-x-3 top-2 flex items-center justify-between font-mono sp-clock text-dim">
                        <span>9:41</span>
                        <span className="h-1.5 w-7 rounded-full bg-fg/15" />
                      </div>
                      <div className="absolute inset-x-3 bottom-10 flex flex-col gap-1.5">
                        {[0, 1].map((row) => (
                          <div key={row} className="splash-app-row flex items-center gap-2">
                            <span className="h-3.5 w-3.5 shrink-0 rounded bg-accent/30" />
                            <span className="h-1.5 rounded-full bg-fg/20" style={{ width: `${62 - row * 16}%` }} />
                          </div>
                        ))}
                      </div>
                      <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 border-t border-line px-3 py-2">
                        <span className="h-4 w-4 shrink-0 rounded bg-accent/40" />
                        <span className="h-1.5 w-10 rounded-full bg-fg/25" />
                        <span className="ml-auto h-4 w-4 shrink-0 rounded-full bg-accent" />
                      </div>
                    </div>
                    <div className="absolute inset-0 grid place-items-center">
                      <BrandMark brandRef={phoneBrandRef} className="sp-phone-brand" />
                    </div>
                    <span className="splash-screen-sheen" />
                  </div>
                </div>
                <div className="splash-friend-figure">
                  <FriendFigure />
                </div>
              </div>
            </div>
          </div>

          {/* Full-resolution copy of the screen: this is what "zooms". */}
          <div className="splash-portal">
            <span className="splash-portal-surface" />
            <div className="absolute inset-0 grid place-items-center">
              <BrandMark brandRef={fullBrandRef} className="text-[18px]" />
            </div>
          </div>
        </>
      )}
    </div>
  )
}