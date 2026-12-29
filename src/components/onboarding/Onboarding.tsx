import { useState } from 'react'
import { Flag } from '@/components/ui/Flag'
import { BrandMark } from '@/components/ui/BrandMark'
import { LANGUAGES, useT } from '@/lib/i18n'
import { useSettings, type Language } from '@/store/settings'
import { useArtistOnboarding } from '@/store/artistOnboarding'
import { useLibrary } from '@/store/library'

/** Set once the language has been picked, so the welcome screen never returns. */
const LANG_KEY = 'monolith_lang_chosen'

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

const nativeName = (lang: Language) => LANGUAGES.find((item) => item.value === lang)?.label ?? lang

/**
 * First-run language picker. It is shown once until a language is chosen; the legacy "+" import
 * coachmark tour is retired, so first-time users are never pointed at the old bottom-right button.
 * The artist picker still follows the language choice for a new empty-library listener.
 */
export function Onboarding() {
  const t = useT()
  const [needed, setNeeded] = useState(() => !readFlag(LANG_KEY))

  if (!needed) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('onboarding.welcomeTitle')}
      className="animate-fade fixed inset-0 z-[80] grid place-items-center bg-base p-6"
    >
      <div className="w-full max-w-sm min-w-0 rounded-2xl border border-white/5 bg-raised/80 p-6 text-center shadow-[0_24px_60px_-28px_rgba(0,0,0,0.6)] backdrop-blur-sm sm:p-8">
        <BrandMark size={32} className="mx-auto mb-4 text-fg" />
        <p className="font-mono text-[11px] font-medium uppercase tracking-[0.24em] text-dim">naksosnw - Music</p>
        <h1 className="mt-3 text-xl font-semibold text-fg">{t('onboarding.welcomeTitle')}</h1>
        <p className="mt-2 text-sm leading-relaxed text-dim">{t('onboarding.welcomeBody')}</p>
        <div className="mt-6 flex flex-col gap-2.5">
          {OFFERED.map((lang) => (
            <button
              key={lang}
              type="button"
              onClick={() => {
                useSettings.getState().setLanguage(lang)
                writeFlag(LANG_KEY)
                // Artist onboarding comes before any import prompt: an empty library picks favorite
                // artists first. The old "+" coachmark is never shown.
                if (!useArtistOnboarding.getState().completed && useLibrary.getState().tracks.length === 0) {
                  useArtistOnboarding.getState().openOnboarding({ launch: false })
                }
                setNeeded(false)
              }}
              className="flex h-12 w-full min-w-0 items-center justify-center gap-2.5 rounded-xl border border-white/5 bg-base/60 text-sm font-medium text-fg transition-colors duration-150 hover:border-white/15 hover:bg-raised-2 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 active:scale-[0.99] motion-reduce:transition-none"
            >
              <Flag lang={lang} size={22} />
              <span className="truncate">{nativeName(lang)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
