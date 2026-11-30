import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { LANGUAGES, useT, type TKey } from '@/lib/i18n'
import { useSettings, type Language } from '@/store/settings'

/** Set once the language has been picked, so the welcome screen never returns. */
const LANG_KEY = 'monolith_lang_chosen'
/** Set once the tour has been finished. */
const ONBOARD_KEY = 'monolith_onboarded'

type Step = 'language' | 'guide' | 'done'

interface TourStep {
  /** `data-onboard` marker on the element to spotlight. */
  target: string
  title: TKey
  body: TKey
  /** Tooltip box, anchored to the spotlight. */
  panel: string
  /** Little arrow that points back at the target. */
  arrow: string
  /** Corner the spotlight parks in when the target isn't mounted on the current route. */
  fallback: { corner: 'bottom-right' | 'top-right'; size: number }
}

/**
 * The two-step tour, in order: the floating "+" button (bottom-right, so its tooltip opens
 * upward), then the header avatar (top-right, so its tooltip opens downward).
 */
const TOUR: TourStep[] = [
  {
    target: 'add-tracks',
    title: 'onboarding.addTitle',
    body: 'onboarding.addBody',
    panel: 'bottom-full mb-3',
    arrow: 'absolute -bottom-1 right-4 h-2 w-2 rotate-45 border-b border-r border-white/15 bg-raised',
    fallback: { corner: 'bottom-right', size: 56 },
  },
  {
    target: 'profile',
    title: 'onboarding.profileTitle',
    body: 'onboarding.profileBody',
    panel: 'top-full mt-3',
    arrow: 'absolute -top-1 right-4 h-2 w-2 rotate-45 border-l border-t border-white/15 bg-raised',
    fallback: { corner: 'top-right', size: 32 },
  },
]

/** Offered on first launch, in the order they are shown. */
const OFFERED: Language[] = ['uz', 'ru', 'en']

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === 'true'
  } catch {
    return true // storage unavailable (private mode): never nag
  }
}

function writeFlag(key: string): void {
  try {
    window.localStorage.setItem(key, 'true')
  } catch {
    // Storage unavailable — the choice still holds for this session.
  }
}

function initialStep(): Step {
  if (!readFlag(LANG_KEY)) return 'language'
  if (!readFlag(ONBOARD_KEY)) return 'guide'
  return 'done'
}

const nativeName = (lang: Language) => LANGUAGES.find((item) => item.value === lang)?.label ?? lang

/**
 * First-run flow: pick a language, then a two-step spotlight tour pointing at the "+" button that
 * imports music and the profile avatar. Both steps are persisted to localStorage and never
 * shown again.
 */
export function Onboarding() {
  const t = useT()
  const { pathname } = useLocation()
  const [step, setStep] = useState<Step>(initialStep)
  const [tourIndex, setTourIndex] = useState(0)
  const spotRef = useRef<HTMLDivElement>(null)
  const tour = TOUR[tourIndex]
  const last = tourIndex === TOUR.length - 1

  // Glue the spotlight to the current target, following resizes and any scrolling. Re-runs on
  // navigation, because the floating "+" is only mounted on the two primary tabs.
  useEffect(() => {
    if (step !== 'guide') return
    const spot = spotRef.current
    if (!spot) return

    const node = document.querySelector<HTMLElement>(`[data-onboard="${tour.target}"]`)

    // Lift the target above this dialog's z-[80] scrim, so it stays crisp and clickable. The "+"
    // is already fixed-positioned; the avatar sits in normal flow, so it needs `relative` first.
    if (node) {
      if (window.getComputedStyle(node).position === 'static') node.style.position = 'relative'
      node.style.zIndex = '90'
    }

    const measure = () => {
      if (node) {
        const box = node.getBoundingClientRect()
        const pad = 6
        return { top: box.top - pad, left: box.left - pad, width: box.width + pad * 2, height: box.height + pad * 2 }
      }
      // The target isn't mounted on this route: park the spotlight in a step-appropriate corner so
      // the tooltip and its button stay reachable. The tour must never vanish before "Готово".
      const { corner, size } = tour.fallback
      const width = window.innerWidth
      const height = window.innerHeight
      return corner === 'bottom-right'
        ? { top: height - size - 40, left: width - size - 24, width: size, height: size }
        : { top: 20, left: width - size - 20, width: size, height: size }
    }

    const place = () => {
      const box = measure()
      spot.style.top = `${box.top}px`
      spot.style.left = `${box.left}px`
      spot.style.width = `${box.width}px`
      spot.style.height = `${box.height}px`
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      if (node) {
        node.style.position = ''
        node.style.zIndex = ''
      }
    }
  }, [step, tour, pathname])

  if (step === 'done') return null

  if (step === 'language') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('onboarding.welcomeTitle')}
        className="animate-fade fixed inset-0 z-[80] grid place-items-center bg-base p-6"
      >
        <div className="w-full max-w-xs text-center">
          <span aria-hidden="true" className="mx-auto mb-5 block h-2 w-2 bg-accent" />
          <p className="font-mono text-xs font-medium uppercase tracking-[0.22em] text-fg">naksosnw - Music</p>
          <h1 className="mt-4 text-lg font-medium text-fg">{t('onboarding.welcomeTitle')}</h1>
          <p className="mt-2 text-sm text-dim">{t('onboarding.welcomeBody')}</p>
          <div className="mt-6 flex flex-col gap-2">
            {OFFERED.map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => {
                  useSettings.getState().setLanguage(lang)
                  writeFlag(LANG_KEY)
                  setStep(readFlag(ONBOARD_KEY) ? 'done' : 'guide')
                }}
                className="hairline h-11 w-full rounded-sm bg-raised text-sm text-fg transition-colors hover:bg-raised-2 hover:text-accent"
              >
                {nativeName(lang)}
              </button>
            ))}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t(tour.title)}
      className="animate-fade fixed inset-0 z-[80] bg-black/75 backdrop-blur-md"
    >
      {/* Positioned over the target by the effect above. */}
      <div
        ref={spotRef}
        className="pointer-events-none absolute rounded-full transition-[top,left,width,height] duration-300 ease-out motion-reduce:transition-none"
      >
        {/* Bright, pulsing halo that pulls the eye to the target. */}
        <span
          aria-hidden="true"
          className="absolute inset-0 animate-pulse rounded-full ring-2 ring-[#3B82F6] shadow-[0_0_0_6px_rgba(59,130,246,0.35),0_0_28px_8px_rgba(59,130,246,0.55)] motion-reduce:animate-none"
        />
        <div
          className={`pointer-events-auto absolute right-0 w-64 max-w-[calc(100vw-2rem)] rounded-md border border-white/15 bg-raised p-4 shadow-[0_8px_32px_rgba(0,0,0,0.6),0_0_28px_-4px_rgba(59,130,246,0.5)] ${tour.panel}`}
        >
          <span aria-hidden="true" className={tour.arrow} />
          <p className="text-sm font-medium text-fg">{t(tour.title)}</p>
          <p className="mt-1.5 text-xs leading-relaxed text-dim">{t(tour.body)}</p>
          <button
            type="button"
            onClick={() => {
              if (!last) {
                setTourIndex(tourIndex + 1)
                return
              }
              writeFlag(ONBOARD_KEY)
              setStep('done')
            }}
            className="mt-4 h-9 w-full rounded-sm bg-accent px-4 text-sm font-medium text-on-accent transition-opacity hover:opacity-90"
          >
            {last ? t('onboarding.done') : t('onboarding.next')}
          </button>
        </div>
      </div>
    </div>
  )
}
