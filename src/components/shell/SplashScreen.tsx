import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react'
import { useT } from '@/lib/i18n'
import { getEffectSelection, type SeasonalMotif } from '@/lib/seasonal'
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
type SplashMode = 'story' | 'mini'

/** Every beat in order with its full duration (ms). Edit here to change the pacing. */
const STORY: readonly (readonly [Beat, number])[] = [
  ['walk', 2000],
  ['check', 700],
  ['sad', 1800],
  ['friend', 1400],
  ['show', 2200],
  ['focus', 600],
  ['zoom', 1300], // 950ms camera push, then a short hold on the brand
]
const REDUCED_HOLD_MS = 320
/** Short reload splash hold before its snappy fade into the app. */
const MINI_HOLD_MS = 420
const MINI_REDUCED_HOLD_MS = 220
/** Keep in step with the `duration-[350ms]` class on the overlay. */
const FADE_MS = 350
/** How long a finished splash waits for `hold` to clear before closing anyway. */
const HOLD_LIMIT_MS = 8000
const BRAND = 'NAKSOSNW'
/** Marks that this tab already loaded once, so a reload can show the compact splash. */
const SESSION_ENTRY_KEY = 'monolith:session-entered'

/** Read the browser navigation type safely. `null` means the API is unavailable. */
function navigationType(): string | null {
  try {
    if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return null
    const entry = performance.getEntriesByType('navigation')[0] as { type?: string } | undefined
    return entry && typeof entry.type === 'string' ? entry.type : null
  } catch {
    return null
  }
}

function hasSessionEntry(): boolean {
  try {
    return typeof window !== 'undefined' && window.sessionStorage.getItem(SESSION_ENTRY_KEY) === '1'
  } catch {
    return false
  }
}

function markSessionEntry(): void {
  try {
    if (typeof window !== 'undefined') window.sessionStorage.setItem(SESSION_ENTRY_KEY, '1')
  } catch {
    // Storage unavailable: navigation type still decides, and nothing breaks.
  }
}

/**
 * Link / initial entry and in-tab navigations play the full story. A refresh (`reload`) shows the
 * compact splash. When the Navigation Timing API is missing, a per-tab session marker tells a
 * first load apart from a reload. Never throws, and runs once before the first paint.
 */
function resolveSplashMode(): SplashMode {
  const type = navigationType()
  if (type) return type === 'reload' ? 'mini' : 'story'
  return hasSessionEntry() ? 'mini' : 'story'
}

/** Soft seasonal particles on the splash, matching the active calendar season. */
function SplashSeasonLayer({ motif }: { motif: SeasonalMotif }) {
  return (
    <div aria-hidden="true" className="splash-season" data-motif={motif}>
      {[0, 1, 2, 3, 4, 5, 6, 7].map((item) => (
        <span key={item} className="splash-season-item" style={{ '--i': item } as CSSProperties} />
      ))}
    </div>
  )
}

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

const mix = (base: string, other: string, pct: number) => `color-mix(in srgb, ${base}, ${other} ${pct}%)`

/** Soft key light top-left, core tone, cool shadow at the far edge. */
function Grad({ id, base }: { id: string; base: string }) {
  return (
    <radialGradient id={`spg-${id}`} cx="0.34" cy="0.24" r="0.9">
      <stop offset="0" style={{ stopColor: mix(base, '#fff', 30) }} />
      <stop offset="0.55" style={{ stopColor: base }} />
      <stop offset="1" style={{ stopColor: mix(base, '#24123a', 36) }} />
    </radialGradient>
  )
}

/** Relaxed hand pointing along `turn`; 90 is up, -90 is down. */
function Hand({ x, y, turn }: { x: number; y: number; turn: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${-turn})`}>
      <path d="M-5-5C2-8 10-7 14-3C17 1 14 6 9 7C3 8-2 7-5 5Z" className="sp-skin" />
      <path d="M0-5C3-10 10-10 10-6Q9-3 4-3Z" className="sp-skin" />
      <path d="M9-1q3 1 5-1M8 3q3 1 4-1" className="sp-finger" />
    </g>
  )
}

/** Wraps a phone's right edge: palm outside, three fingers across the frame, thumb up the side. */
function Grip({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d="M-4-9C3-13 10-8 10 0C10 8 5 13-2 11L-7 7Z" className="sp-skin" />
      <path d="M-3-6C-9-9-8-18-3-19C2-19 4-12 3-7Z" className="sp-skin" />
      {[-6, -0.5, 5].map((dy, i) => (
        <rect key={dy} x={-12 + i} y={dy} width={15 - i} height="5.4" rx="2.7" className="sp-skin sp-digit" />
      ))}
    </g>
  )
}

type Point = readonly [number, number]

/** Curved upper arm, then an elbow group carrying a slimmer forearm, cuff and whatever it holds. */
function Arm({ from, elbow, to, tone, children }: { from: Point; elbow: Point; to: Point; tone: 'sp-limb' | 'sp-limb2'; children?: ReactNode }) {
  const at = (k: number) => `${elbow[0] + (to[0] - elbow[0]) * k} ${elbow[1] + (to[1] - elbow[1]) * k}`
  const out = elbow[0] < from[0] ? -3 : 3
  return (
    <>
      <path d={`M${from.join(' ')}Q${(from[0] + elbow[0]) / 2 + out} ${(from[1] + elbow[1]) / 2} ${elbow.join(' ')}`} className={tone} strokeLinecap="round" />
      <g className="sp-elbow" style={{ transformOrigin: `${elbow[0]}px ${elbow[1]}px` }}>
        <path d={`M${elbow.join(' ')}Q${(elbow[0] + to[0]) / 2} ${(elbow[1] + to[1]) / 2 + 2} ${at(0.9)}`} className={`${tone} sp-forearm`} strokeLinecap="round" />
        <path d={`M${at(0.84)}L${at(0.98)}`} className="sp-cuff" />
        {children}
      </g>
    </>
  )
}

/** Thigh, then a knee group carrying the shin and sneaker. */
function Leg({ x, out, flip = false, className }: { x: number; out: number; flip?: boolean; className: string }) {
  const knee = x + out * 2
  const foot = x + out * 4
  return (
    <g className={`sp-leg ${className}`}>
      <path d={`M${x} 176L${knee} 196`} className="sp-pants-line" strokeLinecap="round" />
      <g className="sp-knee" style={{ transformOrigin: `${knee}px 196px` }}>
        <path d={`M${knee} 196L${foot} 215`} className="sp-pants-line sp-shin" strokeLinecap="round" />
        <g transform={`translate(${foot} 220) scale(${flip ? -1 : 1} 1)`}>
          <g className="sp-shoe">
            <path d="M-10 4Q-11-6-6-8Q0-4 5-7Q8-1 14 0Q18 2 17 5H-10Z" />
            <path d="M-11 4H17Q18 9 12 9H-7Q-12 9-11 4Z" className="sp-sole" />
            <path d="M9 1q5 0 6 3M-1-3l5 3M2-5l5 3" className="sp-lace" />
            <path d="M-8-5Q-4-1-5 3" className="sp-seam" />
          </g>
        </g>
      </g>
    </g>
  )
}

function Eye({ x, y, dy = 0, r = 5 }: { x: number; y: number; dy?: number; r?: number }) {
  return (
    <>
      <ellipse cx={x} cy={y} rx={r + 1.6} ry={r + 2.4} fill="#fff" />
      <circle cx={x} cy={y + dy} r={r} fill="#6b4130" />
      <circle cx={x} cy={y + dy} r={r * 0.55} className="sp-ink" />
      <circle cx={x + r * 0.4} cy={y + dy - r * 0.45} r={r * 0.3} fill="#fff" />
      <path d={`M${x - r - 2} ${y - r}Q${x} ${y - r - 5} ${x + r + 2} ${y - r}`} className="sp-line" strokeWidth="2.4" />
    </>
  )
}

const HEAD = 'M48 66c0-25 16-39 37-39s37 14 37 39c0 14-6 25-15 33q-10 10-22 10t-22-10C54 91 48 80 48 66Z'
const NOSE = 'M84 80q-3 6 3 6'

/** First boy: hoodie, padded headphones and five expressions. */
function ListenerFigure() {
  return (
    <svg viewBox="0 0 170 230" className="h-full w-full overflow-visible" fill="none" aria-hidden="true">
      <defs>
        <Grad id="skin" base="var(--sp-skin)" />
        <Grad id="hair" base="var(--sp-hair)" />
        <Grad id="shirt" base="var(--sp-shirt)" />
        <Grad id="shirt2" base="var(--sp-shirt-2)" />
        <Grad id="shoe" base="var(--sp-shoe)" />
        <Grad id="bag" base="var(--sp-bag)" />
      </defs>
      <Leg x={66} out={-1} className="sp-leg-l sp-listener-leg-l" />
      <Leg x={104} out={1} className="sp-leg-r sp-listener-leg-r" />
      <path d="M59 164H111L110 184Q98 188 85 180Q72 188 60 184Z" className="sp-pelvis" />

      <g className="sp-upper">
        <g className="sp-arm-l">
          <Arm from={[50, 132]} elbow={[39, 158]} to={[38, 183]} tone="sp-limb">
            <Hand x={38} y={185} turn={-90} />
          </Arm>
        </g>
        <path d="M70 108Q48 111 42 132L49 150L52 172Q85 180 118 172L121 150L128 132Q122 111 100 108Q85 120 70 108Z" className="sp-shirt" />
        <path d="M66 110q19 27 38 0q-4 17-19 18t-19-18Z" className="sp-fold" />
        <path d="M62 163l8-17h30l8 17M53 167q32 7 64 0M79 126l-3 22M91 126l3 22M53 147q7 5 6 14" className="sp-seam" />
        <path d="M119 134q2 18-2 34" className="sp-rim" />
        <g className="sp-arm-r">
          <Arm from={[120, 132]} elbow={[131, 158]} to={[132, 183]} tone="sp-limb">
            <rect x="125" y="183" width="14" height="24" rx="4" className="sp-mini-phone" />
            <rect x="127" y="186" width="10" height="18" rx="2" className="sp-mini-screen" />
            <Hand x={132} y={185} turn={-90} />
          </Arm>
        </g>
        <path d="M76 98h18v18q-9 8-18 0Z" className="sp-skin-shade" />

        <g className="sp-listener-head">
          <path d={HEAD} className="sp-skin" />
          <ellipse cx="62" cy="86" rx="7" ry="4" className="sp-blush" />
          <ellipse cx="108" cy="86" rx="7" ry="4" className="sp-blush" />
          <path d={NOSE} className="sp-seam" />
          <path d="M46 72C38 38 58 18 88 20c28 0 46 22 35 54q-2-16-11-24q-12 6-26 3q10-5 12-11q-16 16-36 13q-10 5-16 17Z" className="sp-hair" />
          <path d="M98 42Q86 57 62 55Q78 52 84 41ZM112 50q6 8 11 24q4-22-8-37q3 9-3 13ZM46 72q-2-20 11-35q-5 13 5 18q-10 5-16 17Z" className="sp-lock" />
          <path d="M57 40Q68 25 88 26M62 49q20-3 32-19M100 29q15 8 19 26M75 51q15-5 22-17" className="sp-strand" />
          <path d="M99 22q-4 10-1 20M68 34q9-8 22-7M106 40q8 7 10 17" className="sp-part" />
          <path d="M66 37q2-15 22-15-12 5-9 13Z" className="sp-hair sp-tuft" />
          <path d="M46 60C44 10 126 10 124 60" className="sp-line" strokeWidth="8" />
          <path d="M51 44Q62 23 85 22T119 44" className="sp-hair-shine" />
          {[38, 116].map((x) => (
            <g key={x}>
              <rect x={x} y="54" width="16" height="32" rx="8" className="sp-shirt" />
              <rect x={x === 38 ? 50 : 114} y="58" width="6" height="24" rx="3" className="sp-mini-phone" />
              <circle cx={x === 38 ? 45 : 125} cy="70" r="4.5" className="sp-ring" />
            </g>
          ))}

          <g className="sp-face sp-face-neutral">
            <path d="M65 73q8 6 15 0M91 73q7 6 15 0M66 63q6-3 12-1M93 62q6-2 12 1M77 93q8 5 16 0" className="sp-line" strokeWidth="2.8" />
          </g>
          <g className="sp-face sp-face-look">
            <Eye x={73} y={75} dy={3} />
            <Eye x={98} y={75} dy={3} />
            <path d="M79 94q6 2 12 0" className="sp-line" strokeWidth="2.8" />
          </g>
          <g className="sp-face sp-face-sad">
            <Eye x={73} y={77} dy={2} />
            <Eye x={98} y={77} dy={2} />
            <path d="M64 68q9-1 15-8M107 68q-9-1-15-8M77 97q8-8 16 0" className="sp-line" strokeWidth="3" />
            <path d="M66 86c4 6 4 10 0 13-4-3-4-7 0-13Z" className="sp-tear" />
          </g>
          <g className="sp-face sp-face-curious">
            <Eye x={75} y={74} r={5.5} />
            <Eye x={100} y={74} r={5.5} />
            <path d="M66 59q8-7 16-2M93 63q7-4 14 0" className="sp-line" strokeWidth="3" />
            <ellipse cx="87" cy="95" rx="4" ry="5" className="sp-ink" />
          </g>
          <g className="sp-face sp-face-happy">
            <Eye x={73} y={73} r={5.5} />
            <Eye x={98} y={73} r={5.5} />
            <path d="M65 59q8-7 15-2M91 57q8-5 15 2" className="sp-line" strokeWidth="3" />
            <path d="M72 89q13 5 27 0q-3 16-13 16t-14-16Z" fill="#5a2338" />
            <path d="M75 91q11 3 21 0l-2 4H77Z" fill="#fff" />
            <path d="M79 101q7-6 14 0q-7 6-14 0Z" fill="#f07f8c" />
          </g>
        </g>

        <g className="sp-arm-hold">
          <circle cx="98" cy="159" r="27" className="sp-alert" />
          <Arm from={[120, 132]} elbow={[134, 164]} to={[111, 168]} tone="sp-limb">
            <rect x="88" y="143" width="20" height="33" rx="5" className="sp-mini-phone" />
            <rect x="91" y="147" width="14" height="24" rx="2" className="sp-mini-screen" />
            <Grip x={108} y={166} />
          </Arm>
        </g>
        <g className="sp-sigh">
          <circle cx="44" cy="100" r="7" className="sp-sigh-dot" />
          <circle cx="31" cy="92" r="4.8" className="sp-sigh-dot" />
          <circle cx="21" cy="84" r="3" className="sp-sigh-dot" />
        </g>
      </g>
    </svg>
  )
}

/** Second boy: jacket, tied bun, glasses, crossbody bag and a hand around the phone. */
function FriendFigure() {
  return (
    <svg viewBox="0 0 194 230" className="h-full w-full overflow-visible" fill="none" aria-hidden="true">
      <g transform="translate(-30 0)">
        <Leg x={134} out={-1} flip className="sp-friend-leg-l" />
        <Leg x={170} out={1} flip className="sp-friend-leg-r" />
        <path d="M126 164H178L177 184Q165 188 152 180Q139 188 127 184Z" className="sp-pelvis" />
        <g className="sp-upper">
          <g className="sp-friend-wave">
            <Arm from={[182, 132]} elbow={[204, 140]} to={[209, 113]} tone="sp-limb2">
              <Hand x={209} y={111} turn={90} />
            </Arm>
          </g>
          <path d="M137 108Q114 111 108 133L116 150L119 172Q152 180 185 172L188 150L196 133Q190 111 167 108Q152 120 137 108Z" className="sp-shirt2" />
          <path d="M137 108l15 24l15-24l8 6l-12 27l-11-9l-11 9l-12-27Z" className="sp-fold" />
          <path d="M152 134v40M125 156h17M162 156h17M120 167q32 8 64 0" className="sp-seam" />
          <path d="M186 134q2 18-2 34" className="sp-rim" />
          <path d="M129 112Q146 139 168 153M187 152Q188 130 177 111" className="sp-bag-strap" />
          <rect x="160" y="149" width="32" height="28" rx="9" className="sp-bag" />
          <path d="M161 159q15 8 30 0M176 163v6" className="sp-seam" />

          <path d="M143 98h18v18q-9 8-18 0Z" className="sp-skin-shade" />
          <g className="sp-bun">
            <circle cx="182" cy="28" r="14" className="sp-hair" />
            <path d="M174 24q8-8 17 0M177 33q7 4 12-3" className="sp-hair-shine" />
            <path d="M175 24q10-10 15 1q1 10-11 9q-6-4 0-9" className="sp-strand" />
            <path d="M171 34l10 8" className="sp-tie" />
          </g>
          <g transform="translate(67 0)">
            <path d={HEAD} className="sp-skin" />
            <ellipse cx="121" cy="76" rx="6" ry="9" className="sp-skin-shade" />
            <ellipse cx="62" cy="87" rx="7" ry="4" className="sp-blush" />
            <ellipse cx="108" cy="87" rx="7" ry="4" className="sp-blush" />
            <path d={NOSE} className="sp-seam" />
            <path d="M47 72C40 38 60 20 87 21c29 0 46 21 36 53q-4-19-13-28q-18 9-36 1q-16 6-27 25Z" className="sp-hair" />
            <path d="M74 47q18 5 36-1q-16-6-20-19q-4 13-16 20ZM48 66q-3 15 5 26q-1-15 6-31Z" className="sp-lock" />
            <path d="M55 53Q68 28 110 28M67 44q18-16 46-13M92 46q16-6 24-14M121 62q2-15-6-27" className="sp-strand" />
            <path d="M75 46q12-8 15-19M60 40q10-12 24-13" className="sp-part" />
            <g className="sp-blink">
              <Eye x={72} y={75} r={4.2} />
              <Eye x={98} y={75} r={4.2} />
            </g>
            <circle cx="72" cy="75" r="12" className="sp-glass" />
            <circle cx="98" cy="75" r="12" className="sp-glass" />
            <path d="M84 73h2M60 72l-10-3M110 72l11-3" className="sp-glass-line" />
            <path d="M64 70l7-5M90 70l7-5" className="sp-glint" />
            <g className="sp-mood-calm">
              <path d="M65 60q7-5 14-1M91 59q7-4 14 1" className="sp-line" strokeWidth="2.8" />
              <path d="M74 92q11 14 23 0q-11 5-23 0Z" className="sp-ink" />
            </g>
            <g className="sp-mood-joy">
              <path d="M64 58q8-8 16-2M90 56q8-6 16 2" className="sp-line" strokeWidth="3" />
              <path d="M72 89q13 5 27 0q-2 17-13 17t-14-17Z" fill="#5a2338" />
              <path d="M75 91q11 3 21 0l-2 4H77Z" fill="#fff" />
              <path d="M79 102q7-6 14 0q-7 5-14 0Z" fill="#f07f8c" />
              <path d="M52 56l2 5 5 2-5 2-2 5-2-5-5-2 5-2ZM121 88l2 4 4 2-4 2-2 4-2-4-4-2 4-2Z" className="sp-spark" />
            </g>
          </g>
          <g className="sp-friend-arm">
            <Arm from={[122, 133]} elbow={[96, 167]} to={[67, 152]} tone="sp-limb2">
              <Grip x={58} y={146} />
            </Arm>
          </g>
          <path d="M208 52l4 9.5 9.5 4-9.5 4-4 9.5-4-9.5-9.5-4 9.5-4Z" className="sp-spark sp-friend-spark" />
        </g>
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
  const seasonalEnabled = useSettings((s) => s.seasonalSnow)
  const holidayEnabled = useSettings((s) => s.holidayEffects)
  // Decide entry vs. reload once, before any story clock starts, so the first paint is final.
  const [mode] = useState<SplashMode>(resolveSplashMode)
  const [season] = useState(() =>
    getEffectSelection(new Date(), seasonalEnabled, holidayEnabled, 'en'),
  )
  const [reduced, setReduced] = useState(prefersReducedMotion)
  const [step, setStep] = useState(0)
  const [phase, setPhase] = useState<Phase>('shown')
  const [settled, setSettled] = useState(false)
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden')
  const [zoomVars, setZoomVars] = useState<CSSProperties>()
  /** Time left in the current beat, kept only while it is paused. */
  const leftRef = useRef<number | null>(null)
  /** Time left on the compact reload splash, kept while hold / hidden pauses it. */
  const miniLeftRef = useRef<number | null>(null)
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

  // Remember this load only after mount, so React's double render can never flip the mode.
  useEffect(() => {
    markSessionEntry()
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

  // The only full-story clock: one timeout for the beat on screen.
  useEffect(() => {
    if (mode !== 'story' || reduced || settled || hidden) return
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
      if (next[0] === 'focus') setZoomVars(measureZoom())
      setStep(step + 1)
    }, duration)
    return () => {
      window.clearTimeout(timer)
      leftRef.current = fired ? null : Math.max(0, duration - (performance.now() - from))
    }
  }, [mode, step, reduced, settled, hidden, measureZoom])

  // Reduced motion: a short static brand instead of the story.
  useEffect(() => {
    if (mode !== 'story' || !reduced) return
    const timer = window.setTimeout(() => setSettled(true), REDUCED_HOLD_MS)
    return () => window.clearTimeout(timer)
  }, [mode, reduced])

  // Compact reload splash clock: pauses while hidden or held, then resumes the time left.
  useEffect(() => {
    if (mode !== 'mini' || phase !== 'shown' || hold) return
    const duration = reduced ? MINI_REDUCED_HOLD_MS : MINI_HOLD_MS
    if (miniLeftRef.current === null) miniLeftRef.current = duration
    if (hidden) return
    const remaining = miniLeftRef.current
    const from = performance.now()
    let fired = false
    const timer = window.setTimeout(() => {
      fired = true
      miniLeftRef.current = null
      setPhase('closing')
    }, remaining)
    return () => {
      window.clearTimeout(timer)
      if (!fired) miniLeftRef.current = Math.max(0, remaining - (performance.now() - from))
    }
  }, [mode, phase, hold, reduced, hidden])

  // Close only after the story: at once if the app is ready, otherwise after a bounded wait.
  useEffect(() => {
    if (phase !== 'shown' || mode !== 'story' || !settled) return
    const timer = window.setTimeout(() => setPhase('closing'), hold ? HOLD_LIMIT_MS : 0)
    return () => window.clearTimeout(timer)
  }, [mode, phase, settled, hold])

  // The compact splash also waits for auth, but never longer than the same bounded limit.
  useEffect(() => {
    if (mode !== 'mini' || phase !== 'shown' || !hold) return
    const timer = window.setTimeout(() => {
      miniLeftRef.current = null
      setPhase('closing')
    }, HOLD_LIMIT_MS)
    return () => window.clearTimeout(timer)
  }, [mode, phase, hold])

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
      data-mode={mode}
      data-season={season?.id ?? 'none'}
      data-paused={hidden}
      style={{ ...zoomVars, '--color-accent': accent, '--season-accent': season?.accent ?? accent, backgroundColor: 'var(--color-canvas, #0E0E10)' } as CSSProperties}
      className={`splash-root pointer-events-none fixed inset-0 z-[100] overflow-hidden transition-opacity duration-[350ms] ease-out motion-reduce:transition-none ${
        phase === 'closing' ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {season && <SplashSeasonLayer motif={season.motif} />}
      {mode === 'mini' ? (
        <div className="splash-mini relative flex h-full w-full flex-col items-center justify-center overflow-hidden px-6">
          <div aria-hidden="true" className="splash-ambient">
            <span className="splash-glow splash-glow-mini" />
            <span className="splash-mini-orbit splash-mini-orbit-1" />
            <span className="splash-mini-orbit splash-mini-orbit-2" />
            <span className="splash-mini-wave" />
          </div>
          <div className="splash-mini-card relative z-10 flex min-w-0 flex-col items-center">
            <span aria-hidden="true" className="splash-mini-stage">
              <span aria-hidden="true" className="splash-mini-mark">
                <span className="splash-mini-bars">
                  {[0, 1, 2, 3].map((bar) => (
                    <span
                      key={bar}
                      className="splash-mini-bar"
                      style={{ animationDelay: `${-bar * 130}ms` }}
                    />
                  ))}
                </span>
              </span>
            </span>
            <span className="splash-mini-word">{BRAND}</span>
            <span aria-hidden="true" className="splash-mini-line" />
          </div>
        </div>
      ) : reduced ? (
        <div className="relative flex h-full flex-col items-center justify-center overflow-hidden px-6">
          <div aria-hidden="true" className="splash-ambient">
            <span className="splash-glow splash-glow-mini" />
          </div>
          <div className="splash-mini-card relative z-10 flex min-w-0 flex-col items-center">
            <span aria-hidden="true" className="splash-mini-mark">
              <span className="splash-mini-bars">
                {[0, 1, 2, 3].map((bar) => (
                  <span
                    key={bar}
                    className="splash-mini-bar"
                    style={{ animationDelay: `${-bar * 130}ms` }}
                  />
                ))}
              </span>
            </span>
            <p className="mt-4 font-mono text-sm font-semibold uppercase tracking-[0.42em] text-fg">{BRAND}</p>
            <span className="mt-4 block h-[2px] w-16 rounded-full bg-accent/80" />
          </div>
        </div>
      ) : (
        <>
          <div className="splash-world absolute inset-0 grid place-items-center">
            <span className="splash-sky">
              {[1, 2, 3, 4, 5].map((dot) => (
                <span key={dot} className="splash-mote" />
              ))}
            </span>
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
                <span className="splash-beam" />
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